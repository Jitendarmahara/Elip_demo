// Pure, deterministic renderer for the proof page: ProofInput -> self-contained HTML. Every
// value printed comes from the input; it never fabricates evidence or links.

import type { ProofInput } from './types';
import type { ScoredClaim, DisplayStatus, Evidence } from '../domain/types';
import type { AnswerOutcome } from '../orchestrator/Orchestrator';
import type { FitCoverage } from '../fit/coverage';
import { buildClaimIndex } from '../grounding/gate';

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const STATUS_META: Record<DisplayStatus, { label: string; blurb: string }> = {
  proven: { label: 'Proven', blurb: 'Verified authorship + independent corroboration' },
  supported: { label: 'Supported', blurb: 'Real evidence found; not independently corroborated' },
  claimed_only: { label: 'Claimed only', blurb: 'Self-reported; no verifiable evidence found' },
  unverifiable: { label: 'Unverifiable', blurb: 'Not the kind of claim code can prove' },
};

function badge(status: DisplayStatus): string {
  return `<span class="badge badge-${status}">${escapeHtml(STATUS_META[status].label)}</span>`;
}

const pct = (n: number): string => `${(n * 100).toFixed(1)}%`;

function evidenceRow(e: Evidence): string {
  const excerpt = e.excerpt ? `<span class="excerpt">“${escapeHtml(e.excerpt)}”</span>` : '';
  const link = e.sourceUrl
    ? `<a class="recheck" href="${escapeHtml(e.sourceUrl)}" target="_blank" rel="noopener noreferrer">re-check ↗</a>`
    : `<span class="nolink">no public link</span>`;
  const auth =
    e.authorship === 'signed'
      ? '<span class="auth signed">signed commit</span>'
      : e.authorship === 'attributed'
        ? '<span class="auth">attributed</span>'
        : e.authorship === 'email_only'
          ? '<span class="auth weak">email-only (forgeable)</span>'
          : '';
  return `<li class="ev"><span class="kind">${escapeHtml(e.kind)}</span>${excerpt}${auth}${link}</li>`;
}

function claimCard(claim: ScoredClaim): string {
  const ev = claim.evidence.length
    ? `<ul class="evlist">${claim.evidence.map(evidenceRow).join('')}</ul>`
    : '';
  const reasons = claim.reasons.length
    ? `<ul class="reasons">${claim.reasons.map((r) => `<li>${escapeHtml(r)}</li>`).join('')}</ul>`
    : '';
  return `
    <div class="claim" id="claim-${escapeHtml(claim.skill.toLowerCase())}">
      <div class="claim-head">
        <span class="claim-skill">${escapeHtml(claim.skill)}</span>
        ${badge(claim.displayStatus)}
      </div>
      <div class="claim-text">${escapeHtml(claim.text)}</div>
      ${ev}
      ${reasons}
    </div>`;
}

function answerBlock(a: AnswerOutcome, ledger: ScoredClaim[]): string {
  const index = buildClaimIndex(ledger);

  if (a.status === 'abstained') {
    return `
      <div class="qa abstained">
        <div class="q">${escapeHtml(a.question)}</div>
        <div class="verdict abstain">Abstained — refused to answer beyond the evidence</div>
        ${a.ask ? `<div class="ask">Asked the candidate instead: “${escapeHtml(a.ask)}”</div>` : ''}
        <div class="trace">${escapeHtml(a.events.join('  →  '))}</div>
      </div>`;
  }

  const sentences = a.answer?.sentences ?? [];
  const sentenceHtml = sentences
    .map((s) => {
      const cites = s.citations.length
        ? `<span class="cites">grounded in: ${s.citations
            .map((c) => `<a href="#claim-${escapeHtml(c.toLowerCase())}">${escapeHtml(c)}</a>`)
            .join(', ')}</span>`
        : '';
      return `<li>${escapeHtml(s.text)} ${cites}</li>`;
    })
    .join('');

  const citedKeys = [...new Set(sentences.flatMap((s) => s.citations.map((c) => c.toLowerCase())))];
  const citedClaims = citedKeys
    .map((k) => index.get(k))
    .filter((c): c is ScoredClaim => Boolean(c));
  const evidence = citedClaims.length
    ? `<div class="evidence-chain"><div class="eh">Evidence behind this answer</div>${citedClaims
        .map(claimCard)
        .join('')}</div>`
    : '';

  return `
    <div class="qa answered">
      <div class="q">${escapeHtml(a.question)}</div>
      <div class="verdict ok">Answered — every specific claim traced to evidence</div>
      <ul class="sentences">${sentenceHtml}</ul>
      ${evidence}
      <div class="trace">${escapeHtml(a.events.join('  →  '))}</div>
    </div>`;
}

// Ownership status + any collection warnings. Renders nothing when ownership is proven and
// there were no warnings, so a trust page never pretends completeness it lacks.
function integrityBanner(input: ProofInput): string {
  const warnings = input.warnings ?? [];
  if (input.ownershipVerified && warnings.length === 0) return '';

  const ownershipLine = !input.ownershipVerified
    ? `<li><strong>Account ownership not proven</strong> — the API token does not belong to @${escapeHtml(
        input.candidate.login,
      )}, so authorship is capped at "email-only" and no claim can reach “Proven”.</li>`
    : '';
  const warnLines = warnings
    .map((w) => `<li>${escapeHtml(w)}</li>`)
    .join('');

  return `
    <section class="integrity">
      <h2>Collection integrity</h2>
      <p class="section-sub">Shown so you don't mistake a partial read for a complete one.</p>
      <ul class="warnlist">${ownershipLine}${warnLines}</ul>
    </section>`;
}

function trustBanner(input: ProofInput): string {
  const t = input.trust;
  if (!t) return '';
  const row = (ok: boolean, label: string, value: string) =>
    `<div class="metric ${ok ? 'good' : 'bad'}"><span class="mv">${escapeHtml(value)}</span><span class="ml">${escapeHtml(label)}</span></div>`;
  return `
    <section class="trust">
      <h2>Why you can trust this page</h2>
      <p class="trust-sub">Measured on an adversarial eval set — not claimed, tested. (${t.gateCases} gate cases.)</p>
      <div class="metrics">
        ${row(t.fabricationPassRate === 0, 'fabrications let through', pct(t.fabricationPassRate))}
        ${row(t.falseBlockRate === 0, 'true answers wrongly blocked', pct(t.falseBlockRate))}
        ${row(t.gamedProvenLeaks === 0, 'gamed profiles reaching “Proven”', String(t.gamedProvenLeaks))}
      </div>
    </section>`;
}

function fitSection(fit: FitCoverage, role?: ProofInput['role']): string {
  const source = role
    ? ` for <a href="${escapeHtml(role.sourceUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(role.title)}</a>`
    : '';
  const reqRow = (r: FitCoverage['requirements'][number]): string => {
    if (r.supportingClaims.length === 0) {
      return `<li class="req gap">
        <div class="req-text">${escapeHtml(r.text)}</div>
        <div class="req-gap">No verified evidence yet — shown as an honest gap, not papered over.</div>
      </li>`;
    }
    const chips = r.supportingClaims
      .map(
        (c) =>
          `<a class="reqclaim" href="#claim-${escapeHtml(c.skill.toLowerCase())}">${badge(c.displayStatus)} ${escapeHtml(c.skill)}</a>`,
      )
      .join('');
    return `<li class="req covered">
      <div class="req-text">${escapeHtml(r.text)}</div>
      <div class="req-claims">${chips}</div>
    </li>`;
  };
  return `
    <section class="fit">
      <h2>Fit${source}</h2>
      <p class="section-sub">Requirements extracted from the real posting, each mapped to the candidate's
      verified evidence. <strong>${fit.coveredCount} of ${fit.totalCount}</strong> requirements are backed by
      verified evidence; the rest are shown as honest gaps.</p>
      <ul class="reqs">${fit.requirements.map(reqRow).join('')}</ul>
    </section>`;
}

export function renderProofPage(input: ProofInput): string {
  const counts: Record<DisplayStatus, number> = {
    proven: 0,
    supported: 0,
    claimed_only: 0,
    unverifiable: 0,
  };
  for (const c of input.ledger) counts[c.displayStatus]++;

  const summaryChips = (Object.keys(counts) as DisplayStatus[])
    .filter((k) => counts[k] > 0)
    .map((k) => `<span class="chip chip-${k}">${counts[k]} ${escapeHtml(STATUS_META[k].label)}</span>`)
    .join('');

  const legend = (Object.keys(STATUS_META) as DisplayStatus[])
    .map((k) => `<li>${badge(k)} <span class="leg">${escapeHtml(STATUS_META[k].blurb)}</span></li>`)
    .join('');

  const answersHtml = input.answers.map((a) => answerBlock(a, input.ledger)).join('');
  const ledgerHtml = input.ledger.map(claimCard).join('');
  const fitHtml = input.fit ? fitSection(input.fit, input.role) : '';
  const roleLine = input.role
    ? `<div class="role">Applying for <a href="${escapeHtml(input.role.sourceUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(input.role.title)}</a></div>`
    : '';

  const date = escapeHtml(input.generatedAt);
  const login = escapeHtml(input.candidate.login);
  const profileUrl = escapeHtml(input.candidate.profileUrl);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Warrant — Verified Application · ${login}</title>
<style>
  :root {
    --ink: #0f1419; --muted: #5b6b7a; --line: #e4e8ec; --bg: #f7f8fa;
    --proven: #0a7d3f; --proven-bg: #e6f4ec;
    --supported: #1557b0; --supported-bg: #e8f0fb;
    --claimed: #8a6d00; --claimed-bg: #fbf3d9;
    --unver: #6b6b6b; --unver-bg: #eeeeee;
    --bad: #b00020; --bad-bg: #fdeaec;
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--ink);
    font: 16px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }
  .wrap { max-width: 860px; margin: 0 auto; padding: 40px 24px 80px; }
  header.top { border-bottom: 1px solid var(--line); padding-bottom: 20px; margin-bottom: 28px; }
  .brand { font-weight: 700; letter-spacing: -0.01em; font-size: 14px; color: var(--muted); text-transform: uppercase; }
  h1 { font-size: 30px; margin: 8px 0 4px; letter-spacing: -0.02em; }
  h1 a { color: var(--ink); text-decoration: none; border-bottom: 2px solid var(--line); }
  .meta { color: var(--muted); font-size: 14px; }
  .chips { margin: 16px 0 0; display: flex; flex-wrap: wrap; gap: 8px; }
  .chip { font-size: 13px; font-weight: 600; padding: 3px 10px; border-radius: 999px; }
  .chip-proven { background: var(--proven-bg); color: var(--proven); }
  .chip-supported { background: var(--supported-bg); color: var(--supported); }
  .chip-claimed_only { background: var(--claimed-bg); color: var(--claimed); }
  .chip-unverifiable { background: var(--unver-bg); color: var(--unver); }
  h2 { font-size: 20px; margin: 40px 0 6px; letter-spacing: -0.01em; }
  .section-sub { color: var(--muted); font-size: 14px; margin: 0 0 16px; }
  .badge { font-size: 11px; font-weight: 700; padding: 2px 8px; border-radius: 4px; text-transform: uppercase; letter-spacing: 0.03em; }
  .badge-proven { background: var(--proven-bg); color: var(--proven); }
  .badge-supported { background: var(--supported-bg); color: var(--supported); }
  .badge-claimed_only { background: var(--claimed-bg); color: var(--claimed); }
  .badge-unverifiable { background: var(--unver-bg); color: var(--unver); }
  .legend { list-style: none; padding: 0; margin: 0 0 8px; display: grid; gap: 6px; }
  .legend .leg { color: var(--muted); font-size: 13px; margin-left: 6px; }
  .qa { background: #fff; border: 1px solid var(--line); border-radius: 12px; padding: 20px 22px; margin: 16px 0; }
  .qa .q { font-weight: 650; font-size: 17px; margin-bottom: 8px; }
  .verdict { font-size: 13px; font-weight: 600; margin-bottom: 10px; }
  .verdict.ok { color: var(--proven); }
  .verdict.abstain { color: var(--claimed); }
  .sentences { margin: 0 0 6px; padding-left: 20px; }
  .sentences li { margin: 4px 0; }
  .cites { display: inline-block; font-size: 12px; color: var(--muted); margin-left: 4px; }
  .cites a { color: var(--supported); text-decoration: none; }
  .ask { background: var(--claimed-bg); color: var(--claimed); padding: 10px 14px; border-radius: 8px; font-size: 14px; }
  .evidence-chain { border-top: 1px dashed var(--line); margin-top: 14px; padding-top: 12px; }
  .eh { font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); margin-bottom: 8px; }
  .claim { border: 1px solid var(--line); border-radius: 10px; padding: 14px 16px; margin: 10px 0; background: #fcfcfd; }
  .claim-head { display: flex; align-items: center; gap: 10px; margin-bottom: 4px; }
  .claim-skill { font-weight: 700; font-size: 14px; }
  .claim-text { font-size: 14px; color: var(--ink); margin-bottom: 8px; }
  .evlist, .reasons { list-style: none; padding: 0; margin: 0; }
  .ev { font-size: 13px; padding: 5px 0; border-top: 1px solid var(--line); display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .kind { font-size: 11px; font-weight: 700; color: var(--muted); text-transform: uppercase; background: #eef1f4; padding: 1px 6px; border-radius: 4px; }
  .excerpt { color: var(--ink); }
  .auth { font-size: 11px; color: var(--muted); border: 1px solid var(--line); padding: 1px 6px; border-radius: 4px; }
  .auth.signed { color: var(--proven); border-color: var(--proven-bg); }
  .auth.weak { color: var(--bad); border-color: var(--bad-bg); }
  .recheck { margin-left: auto; font-size: 13px; font-weight: 600; color: var(--supported); text-decoration: none; }
  .nolink { margin-left: auto; font-size: 12px; color: var(--muted); }
  .reasons { margin-top: 8px; }
  .reasons li { font-size: 12.5px; color: var(--muted); padding: 2px 0 2px 16px; position: relative; }
  .reasons li::before { content: "·"; position: absolute; left: 4px; }
  .trace { margin-top: 12px; font-size: 11.5px; color: var(--muted); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; word-break: break-word; }
  .role { font-size: 14px; color: var(--muted); margin-top: 2px; }
  .role a { color: var(--supported); text-decoration: none; font-weight: 600; }
  .fit { margin-top: 8px; }
  .reqs { list-style: none; padding: 0; margin: 0; display: grid; gap: 10px; }
  .req { background: #fff; border: 1px solid var(--line); border-radius: 10px; padding: 14px 16px; }
  .req.gap { border-left: 3px solid var(--claimed); background: #fffdf6; }
  .req.covered { border-left: 3px solid var(--proven); }
  .req-text { font-weight: 600; font-size: 15px; margin-bottom: 8px; }
  .req-claims { display: flex; flex-wrap: wrap; gap: 8px; }
  .reqclaim { display: inline-flex; align-items: center; gap: 6px; text-decoration: none; color: var(--ink);
    font-size: 13px; border: 1px solid var(--line); border-radius: 999px; padding: 3px 10px 3px 6px; }
  .reqclaim:hover { border-color: var(--supported); }
  .req-gap { font-size: 13px; color: var(--claimed); }
  .integrity { background: var(--claimed-bg); border: 1px solid #efe2b0; border-radius: 12px; padding: 16px 22px; margin: 8px 0 16px; }
  .integrity h2 { margin: 0 0 2px; font-size: 16px; color: var(--claimed); }
  .warnlist { margin: 6px 0 0; padding-left: 20px; }
  .warnlist li { font-size: 13.5px; color: #6a5600; margin: 4px 0; }
  .trust { background: #fff; border: 1px solid var(--line); border-radius: 12px; padding: 20px 22px; margin: 8px 0 8px; }
  .trust h2 { margin-top: 0; }
  .trust-sub { color: var(--muted); font-size: 14px; margin: 0 0 14px; }
  .metrics { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; }
  .metric { border: 1px solid var(--line); border-radius: 10px; padding: 14px; text-align: center; }
  .metric .mv { display: block; font-size: 24px; font-weight: 750; }
  .metric .ml { display: block; font-size: 12.5px; color: var(--muted); margin-top: 2px; }
  .metric.good .mv { color: var(--proven); }
  .metric.bad .mv { color: var(--bad); }
  footer { margin-top: 48px; padding-top: 20px; border-top: 1px solid var(--line); color: var(--muted); font-size: 13px; }
</style>
</head>
<body>
  <div class="wrap">
    <header class="top">
      <div class="brand">Warrant · Verified Application</div>
      <h1><a href="${profileUrl}" target="_blank" rel="noopener noreferrer">@${login}</a></h1>
      ${roleLine}
      <div class="meta">Generated from live GitHub evidence on ${date}. Every claim below links to its source — re-check any of them yourself.</div>
      <div class="chips">${summaryChips}</div>
    </header>

    ${integrityBanner(input)}

    ${trustBanner(input)}

    ${fitHtml}

    <section>
      <h2>Application answers</h2>
      <p class="section-sub">Grounded only in verified evidence. Where the evidence did not support a specific claim, the system abstained rather than fabricate.</p>
      ${answersHtml || '<p class="section-sub">No answers in this run.</p>'}
    </section>

    <section>
      <h2>Full evidence ledger</h2>
      <p class="section-sub">Every skill claim, its verdict, and the exact evidence it rests on.</p>
      <ul class="legend">${legend}</ul>
      ${ledgerHtml || '<p class="section-sub">Ledger is empty.</p>'}
    </section>

    <footer>
      Warrant builds a verified evidence ledger from a candidate's real work and answers application
      questions grounded only in that evidence — structurally unable to fabricate. Status verdicts are
      assigned by deterministic code, never by the language model. This page is re-checkable: follow any
      “re-check ↗” link to the original source.
    </footer>
  </div>
</body>
</html>`;
}
