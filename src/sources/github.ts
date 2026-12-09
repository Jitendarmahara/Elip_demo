// GitHub evidence source. Produces evidence with honest authorship strength (signed >
// attributed > email_only) and anti-gaming signals (stars, external contributors, age,
// history spread, CI). All fetched content is treated as untrusted data.
//
// Two-pass scan, so coverage is broad without paying full depth on every repo:
//   • BREADTH — every repo (up to WARRANT_SCAN_REPOS): primary language + a dependency-manifest
//     parse. This is what surfaces PostgreSQL / SQL / ML that GitHub's language detector misses,
//     because those live in a `pg` / `psycopg2` dependency, not in a .sql file. Authorship is
//     left at the forgeable floor here (commits are not read), so breadth work tops out at
//     `supported`, never `proven`.
//   • DEEP — the top WARRANT_DEEP_REPOS (by stars, then recency): commit authorship,
//     contributors, CI, tests, live URL. Only these can clear the bar for `proven`.

import { Octokit } from '@octokit/rest';
import type { Evidence, AuthorshipStrength } from '../domain/types';
import type { EvidenceSource, CollectedEvidence, SkillEvidence } from './EvidenceSource';
import { decideAuthorship, isBotLogin, type CommitAuthorSignal } from './authorship';
import { isPublicHttpUrl } from './url';
import { toLanguageEvidence } from './signals';
import { detectSkillSignals, isManifestName, type ManifestFile } from './manifests';

const DEEP_SCAN_REPOS = Number(process.env.WARRANT_DEEP_REPOS ?? 10);
const SCAN_REPOS = Number(process.env.WARRANT_SCAN_REPOS ?? Infinity); // default: all repos
const CONCURRENCY = Number(process.env.WARRANT_CONCURRENCY ?? 8);
const COMMITS_PER_REPO = 15;
const MAX_MANIFESTS_PER_REPO = 6;
const MANIFESTS = ['package.json', 'requirements.txt', 'go.mod', 'pom.xml', 'Cargo.toml', 'build.gradle'];

const daysBetween = (a: string, b: string): number =>
  Math.max(0, Math.round((new Date(b).getTime() - new Date(a).getTime()) / 86_400_000));

async function mapPool<T, R>(items: T[], n: number, fn: (item: T, idx: number) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(n, items.length)) }, async () => {
    for (;;) {
      const idx = cursor++;
      if (idx >= items.length) return;
      results[idx] = await fn(items[idx]!, idx);
    }
  });
  await Promise.all(workers);
  return results;
}

interface RepoScan {
  name: string;
  projectEvidence: Evidence[];
  languages: string[];
  /** manifest-derived skills (PostgreSQL, SQL, ML …), each with a re-checkable file citation */
  signalEvidence: Array<{ skill: string; evidence: Evidence }>;
}

export class GithubSource implements EvidenceSource {
  readonly id = 'github';
  private kit: Octokit;

  constructor(token: string, kit?: Octokit) {
    // `kit` is injectable so the adapter can be unit-tested with a fake Octokit (no network).
    this.kit =
      kit ??
      new Octokit({
        auth: token,
        userAgent: 'warrant-ledger',
        log: { debug() {}, info() {}, warn() {}, error() {} },
      });
  }

  async collect(login: string): Promise<CollectedEvidence> {
    const { data: me } = await this.kit.users.getAuthenticated().catch(() => ({ data: null as any }));
    const ownershipVerified = !!me && me.login?.toLowerCase() === login.toLowerCase();

    // A failure here (rate-limit, invalid token, network) must degrade to an empty ledger
    // with a warning, not crash the run.
    const warnings: string[] = [];
    let repos: any[] = [];
    try {
      repos = await this.kit.paginate(this.kit.repos.listForUser, {
        username: login,
        type: 'owner',
        sort: 'pushed',
        per_page: 100,
      });
    } catch (e) {
      warnings.push(`Could not list repositories for @${login} (empty ledger): ${(e as Error).message}`);
    }

    if (!ownershipVerified) {
      warnings.push(
        `Account ownership NOT proven for @${login} (the token does not belong to this login): ` +
          `authorship is capped at forgeable "email-only" and nothing can reach "proven".`,
      );
    }

    // Skip forks/archived/empty repos, then rank the most-corroborated first (stars desc):
    // a candidate's strongest, independently-vouched work is what can reach `proven`, and it
    // may not be their latest push. Recency breaks ties.
    const own = repos
      .filter((r) => !r.fork && !r.archived && (r.size ?? 0) > 0)
      .sort(
        (a, b) =>
          (b.stargazers_count ?? 0) - (a.stargazers_count ?? 0) ||
          new Date(b.pushed_at ?? 0).getTime() - new Date(a.pushed_at ?? 0).getTime(),
      );

    const scanSet = Number.isFinite(SCAN_REPOS) ? own.slice(0, SCAN_REPOS) : own;
    if (own.length > scanSet.length) {
      warnings.push(`Scanned ${scanSet.length} of ${own.length} eligible repos (WARRANT_SCAN_REPOS=${SCAN_REPOS}).`);
    }

    const warn = (m: string): void => void warnings.push(m);

    const scans = await mapPool(scanSet, CONCURRENCY, (repo, idx) =>
      this.scanRepo(login, repo, idx < DEEP_SCAN_REPOS, warn).catch((e) => {
        warnings.push(`Could not fully scan "${repo.name}": ${(e as Error).message}`);
        return null;
      }),
    );

    const projectSkills: SkillEvidence[] = [];
    const langBuckets = new Map<string, Evidence[]>();
    const signalBuckets = new Map<string, Evidence[]>();

    for (const scan of scans) {
      if (!scan || scan.projectEvidence.length === 0) continue;
      projectSkills.push({ skill: scan.name, category: 'project', evidence: scan.projectEvidence });

      // Language evidence rolled up per-language, with project-level corroboration stripped so a
      // language can't inherit a repo's vouching as if it vouched for the language skill.
      const langEvidence = toLanguageEvidence(scan.projectEvidence);
      for (const lang of scan.languages) {
        langBuckets.set(lang, [...(langBuckets.get(lang) ?? []), ...langEvidence]);
      }
      // Manifest-derived skills, bucketed by skill across repos.
      for (const sig of scan.signalEvidence) {
        signalBuckets.set(sig.skill, [...(signalBuckets.get(sig.skill) ?? []), sig.evidence]);
      }
    }

    const languageSkills: SkillEvidence[] = [...langBuckets.entries()].map(([lang, evidence]) => ({
      skill: lang,
      category: 'language' as const,
      evidence,
    }));
    const manifestSkills: SkillEvidence[] = [...signalBuckets.entries()].map(([skill, evidence]) => ({
      skill,
      category: 'skill' as const,
      evidence,
    }));

    return {
      sourceId: this.id,
      ownershipVerified,
      skills: [...projectSkills, ...languageSkills, ...manifestSkills],
      warnings,
    };
  }

  private async scanRepo(login: string, repo: any, deep: boolean, warn: (m: string) => void): Promise<RepoScan> {
    const url = repo.html_url as string;
    const ageDays = daysBetween(repo.created_at, new Date().toISOString());
    const historySpreadDays = daysBetween(repo.created_at, repo.pushed_at);
    const stars = repo.stargazers_count ?? 0;

    // BREADTH: read the repo root once (file list), then parse any dependency manifests.
    let root: Array<{ name: string; type: string; path: string }> = [];
    try {
      const res = await this.kit.repos.getContent({ owner: login, repo: repo.name, path: '' });
      root = Array.isArray(res.data) ? (res.data as any[]).map((f) => ({ name: f.name, type: f.type, path: f.path })) : [];
    } catch (e) {
      warn(`competence signals unread for "${repo.name}" (root listing): ${(e as Error).message}`);
    }
    const hasManifest = root.some((f) => MANIFESTS.includes(f.name));
    const hasTests = root.some((f) => /^(tests?|specs?|__tests__|e2e)$|\.(test|spec)\./i.test(f.name));

    const manifestFiles: ManifestFile[] = [];
    const toRead = root.filter((f) => f.type === 'file' && isManifestName(f.name)).slice(0, MAX_MANIFESTS_PER_REPO);
    for (const f of toRead) {
      const content = await this.readFile(login, repo.name, f.path).catch(() => '');
      if (content) manifestFiles.push({ path: f.path, content });
    }
    const signals = detectSkillSignals(manifestFiles);

    // DEEP (top repos only): the costly, high-trust signals that can reach `proven`.
    let authorship: AuthorshipStrength = 'email_only'; // breadth floor: commits not read
    let externalContributors = 0;
    let hasCI = false;
    let liveReachable = false;
    let languages: string[] = [repo.language].filter(Boolean) as string[];

    if (deep) {
      authorship = await this.bestAuthorship(login, repo.name, warn);
      externalContributors = await this.externalContributors(login, repo.name, warn);
      hasCI = await this.kit.repos
        .getContent({ owner: login, repo: repo.name, path: '.github/workflows' })
        .then(() => true)
        .catch(() => false);
      liveReachable = await this.checkLive(repo.homepage);
      languages = await this.kit.repos
        .listLanguages({ owner: login, repo: repo.name })
        .then((r) => Object.keys(r.data))
        .catch(() => languages);
    }

    const sig = { stars, externalContributors, ageDays, historySpreadDays, hasTests, hasCI, liveReachable };

    const projectEvidence: Evidence[] = [
      {
        kind: 'repo',
        sourceUrl: url,
        excerpt: repo.description ?? repo.name,
        authorship,
        corroboration: externalContributors > 0 ? 'third_party' : 'self',
        signals: sig,
      },
    ];
    if (hasManifest) projectEvidence.push({ kind: 'manifest', sourceUrl: url, authorship, corroboration: 'self', signals: sig });
    if (stars >= 1) projectEvidence.push({ kind: 'star', sourceUrl: `${url}/stargazers`, authorship: 'none', corroboration: 'third_party', signals: sig });
    if (externalContributors > 0) projectEvidence.push({ kind: 'contributor', sourceUrl: `${url}/graphs/contributors`, authorship: 'none', corroboration: 'third_party', signals: sig });
    if (liveReachable) projectEvidence.push({ kind: 'deploy', sourceUrl: repo.homepage, authorship: 'none', corroboration: 'self', signals: sig });

    // Manifest-derived skill evidence: existence + manifest competence, but NO project
    // corroboration (a repo's stars vouch for the project, not that you know PostgreSQL), so
    // these top out at `supported`.
    const signalEvidence = signals.map((s) => ({
      skill: s.skill,
      evidence: {
        kind: 'manifest' as const,
        sourceUrl: `${url}/blob/HEAD/${s.path}`,
        excerpt: `${repo.name}: ${s.path} → ${s.token}`,
        authorship,
        corroboration: 'self' as const,
      },
    }));

    return { name: repo.name, projectEvidence, languages, signalEvidence };
  }

  private async readFile(owner: string, repo: string, path: string): Promise<string> {
    const res = await this.kit.repos.getContent({ owner, repo, path });
    const data = res.data as any;
    if (!Array.isArray(data) && data.type === 'file' && typeof data.content === 'string') {
      return Buffer.from(data.content, 'base64').toString('utf8');
    }
    return '';
  }

  private async externalContributors(login: string, repo: string, warn: (m: string) => void): Promise<number> {
    try {
      // Empty repos return 204 (data is not an array) — guard so it degrades gracefully.
      const data = (await this.kit.repos.listContributors({ owner: login, repo, per_page: 20 })).data;
      const list = Array.isArray(data) ? data : [];
      // Corroboration must come from real humans — bots are filtered out.
      return list.filter((c) => c.login && c.login.toLowerCase() !== login.toLowerCase() && !isBotLogin(c.login)).length;
    } catch (e) {
      warn(`corroboration signal unread for "${repo}" (contributors): ${(e as Error).message}`);
      return 0;
    }
  }

  private async bestAuthorship(login: string, repo: string, warn: (m: string) => void): Promise<AuthorshipStrength> {
    let commits: any[] = [];
    try {
      commits = (await this.kit.repos.listCommits({ owner: login, repo, author: login, per_page: COMMITS_PER_REPO })).data;
    } catch (e) {
      warn(`authorship signal unread for "${repo}" (commits): ${(e as Error).message}`);
    }
    // Majority-signed decision lives in a pure, unit-tested function (anti-gaming).
    const samples: CommitAuthorSignal[] = commits.map((c) => ({
      verified: !!c.commit?.verification?.verified,
      attributed: c.author?.login?.toLowerCase() === login.toLowerCase(),
      emailOnly: !!c.commit?.author?.email,
    }));
    return decideAuthorship(samples);
  }

  private async checkLive(homepage?: string | null): Promise<boolean> {
    // SSRF guard: only public http(s) URLs, never follow redirects (a public URL could 30x
    // into an internal one). `homepage` is attacker-controlled repo metadata.
    if (!isPublicHttpUrl(homepage)) return false;
    try {
      const res = await fetch(homepage!, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(5000) });
      return res.ok || (res.status >= 300 && res.status < 400);
    } catch {
      return false;
    }
  }
}
