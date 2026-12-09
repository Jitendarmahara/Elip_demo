// LIVE web backend. Serves web/ and exposes the REAL pipeline over HTTP so the page is a
// genuine test surface, not a replay: every value it shows comes from a live call here.
//
//   GET  /                -> web/index.html
//   GET  /api/config      -> which creds are present (booleans only) + default login + role
//   POST /api/run         -> streams NDJSON events from a real run:
//                            collect (GitHub) -> score (deterministic) -> match (relevance)
//                            -> per question: draft -> gate -> judge -> outcome
//
// Reuses the exact same modules the CLI scripts use. No duplicated logic, no baked data.

import { createServer } from 'node:http';
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { resolve, extname, normalize } from 'node:path';
import { createHash } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import type { ScoredClaim } from '../src/domain/types';
import type { CollectedEvidence } from '../src/sources/EvidenceSource';
import type { AnswerOutcome } from '../src/orchestrator/Orchestrator';
import type { FitCoverage } from '../src/fit/coverage';
import { renderProofPage } from '../src/proof/render';

import { GithubSource } from '../src/sources/github';
import { claimsFromCollected } from '../src/ledger/claims';
import { buildLedger } from '../src/domain/scoring';
import { DeepSeekClient } from '../src/llm/client';
import { DrafterAgent } from '../src/agents/DrafterAgent';
import { RelevanceAgent } from '../src/agents/RelevanceAgent';
import { Orchestrator } from '../src/orchestrator/Orchestrator';
import { buildCoverage, orderByRelevance } from '../src/fit/coverage';
import { runGateEval, runGamingEval } from '../src/eval/harness';
import { makeJudge, makeRepair, configSummary } from './agentConfig';
import { loadEnv } from './env';

loadEnv();

const WEB_DIR = resolve('web');
const JOBS_DIR = resolve('data/jobs');
const PROOF_DIR = resolve('proof');
const PORT = Number(process.env.PORT ?? 5173);
const DEFAULT_JOB = 'elip-intern';

const ROLE = {
  title: 'Software Engineer Intern (6 months, PPO opportunity) — Elip AI',
  sourceUrl:
    'https://www.ycombinator.com/companies/elip-ai/jobs/Z3IDeCh-software-engineer-intern-6-months-ppo-opportunity',
};

// ---- job registry: every .md in data/jobs is a selectable role ----------------------------

async function listJobs(): Promise<Array<{ id: string; title: string }>> {
  try {
    const files = (await readdir(JOBS_DIR)).filter((f) => f.endsWith('.md'));
    const jobs = await Promise.all(
      files.map(async (f) => {
        const id = f.replace(/\.md$/, '');
        const text = await readFile(resolve(JOBS_DIR, f), 'utf8').catch(() => '');
        const title = (text.match(/^#\s+(.+)$/m)?.[1] ?? id).trim();
        return { id, title };
      }),
    );
    // Default role first, then alphabetical.
    return jobs.sort((a, b) => (a.id === DEFAULT_JOB ? -1 : b.id === DEFAULT_JOB ? 1 : a.id.localeCompare(b.id)));
  } catch {
    return [];
  }
}

async function readJob(id: string): Promise<string> {
  if (!/^[a-z0-9_-]+$/i.test(id)) return ''; // slug only — no path traversal
  return readFile(resolve(JOBS_DIR, `${id}.md`), 'utf8').catch(() => '');
}

// ---- ledger cache: the GitHub scan is the slow part; cache it per login so switching the
// role or the questions re-runs only the LLM steps, not 250 API calls. --------------------

interface CachedLedger {
  ledger: ScoredClaim[];
  collected: CollectedEvidence;
  at: number;
}
const LEDGER_TTL_MS = 10 * 60 * 1000;
const ledgerCache = new Map<string, CachedLedger>();

const DEFAULT_QUESTIONS = [
  'Describe your experience building real-time or distributed backend systems.',
  'What have you built with TypeScript, and how production-ready was it?',
  'Tell us about a time you achieved 99.99% uptime at massive scale.',
];

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
};

// ---- a single live run, streamed as newline-delimited JSON --------------------------------

function send(res: ServerResponse, obj: unknown): void {
  res.write(JSON.stringify(obj) + '\n');
}

async function streamRun(
  res: ServerResponse,
  login: string,
  questions: string[],
  jobText: string,
  roleTitle: string,
  roleSourceUrl: string,
  token: string,
  tokenFromUser: boolean,
): Promise<void> {
  res.writeHead(200, {
    'content-type': 'application/x-ndjson; charset=utf-8',
    'cache-control': 'no-cache',
    'x-accel-buffering': 'no',
  });

  const { DEEPSEEK_API_KEY } = process.env;
  if (!token || !DEEPSEEK_API_KEY) {
    send(res, {
      t: 'error',
      message: token
        ? 'Server is missing DEEPSEEK_API_KEY in .env.'
        : 'No GitHub token available — paste a read-only token to connect, or set GITHUB_TOKEN in .env.',
    });
    res.end();
    return;
  }

  try {
    // 1+2. COLLECT + SCORE — live GitHub, then deterministic scoring. Cached per (login, token):
    // a pasted token and the demo token verify ownership differently, so they must not share a
    // cache entry. The key holds only a short fingerprint of the token, never the token itself.
    send(res, { t: 'stage', id: 'collect', state: 'on' });
    const fp = createHash('sha256').update(token).digest('hex').slice(0, 8);
    const cacheKey = `${login.toLowerCase()}::${fp}`;
    if (tokenFromUser) send(res, { t: 'log', cls: 'dim', text: 'using your connected GitHub token for this run' });
    const cached = ledgerCache.get(cacheKey);
    let collected: CollectedEvidence;
    let ledger: ScoredClaim[];
    if (cached && Date.now() - cached.at < LEDGER_TTL_MS) {
      collected = cached.collected;
      ledger = cached.ledger;
      const ageS = Math.round((Date.now() - cached.at) / 1000);
      send(res, { t: 'log', cls: 'dim', text: `ledger cached for @${login} (${ageS}s ago) — reusing` });
    } else {
      send(res, { t: 'log', cls: 'q', text: `collect github @${login}  (${configSummary()})` });
      collected = await new GithubSource(token).collect(login);
      ledger = buildLedger(claimsFromCollected(collected));
      ledgerCache.set(cacheKey, { collected, ledger, at: Date.now() });
    }
    send(res, {
      t: 'log',
      cls: collected.ownershipVerified ? 'ok' : 'am',
      text: collected.ownershipVerified
        ? 'ownership verified — token owner matches login'
        : 'ownership NOT proven — reading public profile only',
    });
    for (const w of collected.warnings) send(res, { t: 'log', cls: 'am', text: w });

    send(res, { t: 'stage', id: 'collect', state: 'done' });
    send(res, { t: 'stage', id: 'score', state: 'on' });
    const proven = ledger.filter((c) => c.displayStatus === 'proven').length;
    const supported = ledger.filter((c) => c.displayStatus === 'supported').length;
    send(res, {
      t: 'ledger',
      count: ledger.length,
      proven,
      supported,
      ownershipVerified: collected.ownershipVerified,
      skills: ledger.map((c) => c.skill),
    });
    send(res, {
      t: 'log',
      cls: 'dim',
      text: `${ledger.length} skill-claims scored · ${proven} proven · ${supported} supported`,
    });
    send(res, { t: 'stage', id: 'score', state: 'done' });

    const llm = new DeepSeekClient({
      apiKey: DEEPSEEK_API_KEY,
      baseUrl: process.env.LLM_BASE_URL,
      model: process.env.LLM_MODEL,
    });

    // 3. MATCH — relevance against the selected posting; degrade gracefully.
    send(res, { t: 'stage', id: 'match', state: 'on' });
    send(res, { t: 'log', cls: 'q', text: `match role: ${roleTitle}` });
    let draftingLedger = ledger;
    let fitCoverage: FitCoverage | undefined;
    const relevanceWarnings: string[] = [];
    const jd = jobText.trim();
    if (!jd) {
      send(res, { t: 'log', cls: 'am', text: 'no job description provided — skipping fit map' });
    }
    if (jd) {
      try {
        const relevance = await new RelevanceAgent(llm).run({ jobDescription: jd, ledger });
        const fit = buildCoverage(relevance, ledger);
        fitCoverage = fit;
        draftingLedger = orderByRelevance(ledger, relevance);
        send(res, {
          t: 'fit',
          coveredCount: fit.coveredCount,
          totalCount: fit.totalCount,
          requirements: fit.requirements.map((r) => ({
            text: r.text,
            covered: r.supportingClaims.length > 0,
            support: r.supportingClaims[0]?.skill ?? null,
          })),
        });
        send(res, {
          t: 'log',
          cls: 'am',
          text: `relevance: ${fit.totalCount} requirements · ${fit.coveredCount} backed by verified evidence, ${fit.gaps.length} honest gaps`,
        });
      } catch (e) {
        relevanceWarnings.push(`Role fit map unavailable (relevance step failed): ${(e as Error).message}`);
        send(res, { t: 'log', cls: 'am', text: `relevance step failed: ${(e as Error).message}` });
      }
    }
    send(res, { t: 'stage', id: 'match', state: 'done' });

    // 4. Per-question: draft -> gate -> judge -> outcome, driven by the REAL agent trace.
    const orch = new Orchestrator({
      drafter: new DrafterAgent(llm),
      judge: makeJudge(llm),
      repair: makeRepair(llm),
    });

    let answered = 0;
    const answers: AnswerOutcome[] = [];
    for (let i = 0; i < questions.length; i++) {
      const q = questions[i]!;
      send(res, { t: 'qstart', index: i, question: q });
      send(res, { t: 'log', cls: 'q', text: `question ${String(i + 1).padStart(2, '0')}: ${q}` });

      send(res, { t: 'stage', id: 'draft', state: 'on' });
      const r = await orch.answerQuestion(q, draftingLedger);
      answers.push(r);

      // Replay the real event trace onto the beads + log.
      send(res, { t: 'stage', id: 'draft', state: 'done' });
      const blocked = r.events.some((e) => e.startsWith('gate: block'));
      const gateVerdict = r.events.find((e) => e.startsWith('gate:')) ?? 'gate: ?';
      const drafterLine = r.events.find((e) => e.startsWith('drafter:')) ?? 'draft produced';
      send(res, { t: 'log', cls: 'dim', text: drafterLine });
      send(res, { t: 'log', cls: blocked ? 'no' : 'dim', text: gateVerdict });
      send(res, { t: 'stage', id: 'gate', state: 'done', verdict: blocked ? 'block' : undefined });

      send(res, { t: 'stage', id: 'judge', state: 'on' });
      const judgeLines = r.events.filter((e) => e.startsWith('judge('));
      if (blocked) {
        send(res, { t: 'log', cls: 'dim', text: 'judge: skipped (blocked upstream)' });
      } else {
        for (const jl of judgeLines) {
          send(res, { t: 'log', cls: /REJECTED|unsupported|ERROR/.test(jl) ? 'no' : 'ok', text: jl });
        }
        if (!judgeLines.length) send(res, { t: 'log', cls: 'ok', text: 'gate passed — no entailment needed' });
      }
      send(res, { t: 'stage', id: 'judge', state: 'done' });

      send(res, { t: 'stage', id: 'out', state: 'on' });
      if (r.status === 'answered' && r.answer) {
        answered++;
        send(res, { t: 'log', cls: 'ok', text: 'ANSWERED — every specific traced to evidence' });
        send(res, {
          t: 'answer',
          question: q,
          status: 'answered',
          sentences: r.answer.sentences.map((s) => ({ text: s.text, citations: s.citations })),
        });
        send(res, { t: 'stage', id: 'out', state: 'done', verdict: 'pass' });
      } else {
        send(res, { t: 'log', cls: 'am', text: 'repair: abstain — question returned to candidate' });
        send(res, { t: 'answer', question: q, status: 'abstained', ask: r.ask ?? '' });
        send(res, { t: 'stage', id: 'out', state: 'done', verdict: 'abstain' });
      }
    }

    // 5. Trust numbers — deterministic evals, free, for the Proof section.
    const gate = runGateEval();
    const gaming = runGamingEval();
    const trust = {
      gateCases: gate.metrics.total,
      fabricationPassRate: gate.metrics.fabricationPassRate,
      falseBlockRate: gate.metrics.falseBlockRate,
      gamedProvenLeaks: gaming.metrics.gamedProvenLeaks,
    };
    send(res, { t: 'trust', ...trust });

    // 6. Save THIS candidate's own employer proof page from the data we just produced (no extra
    // API calls) — so anyone who connects their GitHub gets a shareable report of their own.
    try {
      const html = renderProofPage({
        candidate: { login, profileUrl: `https://github.com/${login}` },
        generatedAt: new Date().toISOString().slice(0, 10),
        ownershipVerified: collected.ownershipVerified,
        warnings: [...collected.warnings, ...relevanceWarnings],
        ledger,
        answers,
        trust,
        role: { title: roleTitle, sourceUrl: roleSourceUrl },
        fit: fitCoverage,
      });
      const slug = login.toLowerCase().replace(/[^a-z0-9_-]/g, '-') || 'candidate';
      await mkdir(PROOF_DIR, { recursive: true });
      await writeFile(resolve(PROOF_DIR, `${slug}.html`), html, 'utf8');
      send(res, { t: 'proof', url: `/proof/${slug}.html`, login });
    } catch (e) {
      send(res, { t: 'log', cls: 'am', text: `could not write proof page: ${(e as Error).message}` });
    }

    const abstained = questions.length - answered;
    send(res, { t: 'log', cls: 'ok', text: `done — ${answered} answered, ${abstained} abstained. nothing fabricated.` });
    send(res, { t: 'done', answered, abstained });
  } catch (e) {
    send(res, { t: 'error', message: (e as Error).message });
  }
  res.end();
}

// ---- static files -------------------------------------------------------------------------

async function serveFromDir(res: ServerResponse, baseDir: string, rel: string): Promise<void> {
  const full = normalize(resolve(baseDir, rel));
  if (full !== baseDir && !full.startsWith(baseDir + '/')) {
    res.writeHead(403).end('forbidden');
    return;
  }
  try {
    const body = await readFile(full);
    res.writeHead(200, { 'content-type': MIME[extname(full)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
  }
}

function serveStatic(res: ServerResponse, urlPath: string): Promise<void> {
  return serveFromDir(res, WEB_DIR, urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, ''));
}

function readBody(req: import('node:http').IncomingMessage): Promise<string> {
  return new Promise((ok, no) => {
    let s = '';
    req.on('data', (c) => {
      s += c;
      if (s.length > 1_000_000) no(new Error('body too large'));
    });
    req.on('end', () => ok(s));
    req.on('error', no);
  });
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${PORT}`);

  if (url.pathname === '/api/config') {
    const jobs = await listJobs();
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(
      JSON.stringify({
        login: process.env.GITHUB_LOGIN ?? '',
        role: ROLE,
        jobs,
        defaultJob: DEFAULT_JOB,
        questions: DEFAULT_QUESTIONS,
        github: Boolean(process.env.GITHUB_TOKEN),
        llm: Boolean(process.env.DEEPSEEK_API_KEY),
        model: process.env.LLM_MODEL ?? 'deepseek-chat',
      }),
    );
  }

  if (url.pathname === '/api/run' && req.method === 'POST') {
    let payload: { login?: string; questions?: string[]; jobId?: string; jobText?: string; token?: string } = {};
    try {
      payload = JSON.parse((await readBody(req)) || '{}');
    } catch {
      res.writeHead(400, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: 'invalid JSON body' }));
    }
    const login = (payload.login || process.env.GITHUB_LOGIN || '').trim();
    const questions = (payload.questions && payload.questions.length ? payload.questions : DEFAULT_QUESTIONS)
      .map((q) => q.trim())
      .filter(Boolean)
      .slice(0, 6);
    if (!login) {
      res.writeHead(400, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: 'a GitHub login is required' }));
    }

    // Role: a pasted custom posting wins; otherwise the selected (or default) preset file.
    let jobText = (payload.jobText || '').trim();
    let roleTitle = 'Custom posting';
    let roleSourceUrl = '';
    if (!jobText) {
      const id = (payload.jobId || DEFAULT_JOB).trim();
      jobText = await readJob(id);
      roleTitle = (jobText.match(/^#\s+(.+)$/m)?.[1] ?? id).trim();
      // Preserve the posting's source link for the proof page (from the file's SOURCE comment,
      // or the known Elip URL for the default role).
      roleSourceUrl = jobText.match(/SOURCE:\s*(\S+)/)?.[1] ?? (id === DEFAULT_JOB ? ROLE.sourceUrl : '');
    }

    // A pasted read-only token (to connect the tester's own GitHub) wins; otherwise the demo
    // token from .env. The token is used for this request only — never stored or logged.
    const userToken = (payload.token || '').trim();
    const token = userToken || (process.env.GITHUB_TOKEN || '').trim();
    return streamRun(res, login, questions, jobText, roleTitle, roleSourceUrl, token, Boolean(userToken));
  }

  if (url.pathname.startsWith('/proof/') && req.method === 'GET') {
    return serveFromDir(res, PROOF_DIR, url.pathname.replace(/^\/proof\/+/, ''));
  }

  if (req.method === 'GET') return serveStatic(res, url.pathname);
  res.writeHead(405).end('method not allowed');
});

server.listen(PORT, () => {
  const creds = `${process.env.GITHUB_TOKEN ? 'github✓' : 'github✗'} ${process.env.DEEPSEEK_API_KEY ? 'deepseek✓' : 'deepseek✗'}`;
  console.log(`\n  Warrant live console → http://localhost:${PORT}\n  creds: ${creds} · default login: @${process.env.GITHUB_LOGIN ?? '(unset)'}\n`);
});
