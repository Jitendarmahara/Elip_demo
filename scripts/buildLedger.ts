// Live end-to-end: real GitHub account -> real evidence -> scored ledger.
// No static data. Requires GITHUB_TOKEN + GITHUB_LOGIN in .env.

import { readFileSync } from 'node:fs';
import { GithubSource } from '../src/sources/github';
import { claimsFromCollected } from '../src/ledger/claims';
import { buildLedger } from '../src/domain/scoring';
import type { ScoredClaim } from '../src/domain/types';

function loadEnv(path = '.env'): void {
  try {
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && m[1] && !(m[1] in process.env)) process.env[m[1]] = m[2];
    }
  } catch {
    /* no .env — rely on real environment */
  }
}

const STATUS_BADGE: Record<ScoredClaim['displayStatus'], string> = {
  proven: '🟢 PROVEN',
  supported: '🟡 SUPPORTED',
  claimed_only: '⚪ CLAIMED-ONLY',
  unverifiable: '⚫ UNVERIFIABLE',
};

async function main() {
  loadEnv();
  const token = process.env.GITHUB_TOKEN;
  const login = process.env.GITHUB_LOGIN;
  if (!token || !login) {
    console.error('Missing GITHUB_TOKEN or GITHUB_LOGIN in .env');
    process.exit(1);
  }

  console.log(`\n⏳ Collecting live evidence for @${login} …\n`);
  const source = new GithubSource(token);
  const collected = await source.collect(login);
  const ledger = buildLedger(claimsFromCollected(collected));

  // Summary
  const counts = ledger.reduce<Record<string, number>>((acc, c) => {
    acc[c.displayStatus] = (acc[c.displayStatus] ?? 0) + 1;
    return acc;
  }, {});

  console.log('─'.repeat(72));
  console.log(`VERIFIED LEDGER — @${login}`);
  console.log(`account ownership proven via token: ${collected.ownershipVerified ? 'YES' : 'NO (token belongs to a different account)'}`);
  console.log(`claims: ${ledger.length}   ${Object.entries(counts).map(([k, v]) => `${k}:${v}`).join('  ')}`);
  console.log('─'.repeat(72));

  for (const c of ledger.sort((a, b) => b.competenceScore - a.competenceScore)) {
    console.log(`\n${STATUS_BADGE[c.displayStatus]}  [${c.category}]  ${c.text}`);
    console.log(
      `   competence=${c.competenceScore.toFixed(2)}  authorship=${c.authorshipScore.toFixed(2)}  corroboration=${c.corroborationScore.toFixed(2)}`,
    );
    // Honest receipt: when a claim is corroborated, point to the evidence that actually
    // corroborated it, not just the first repo we happened to see.
    const driver =
      c.corroborationScore > 0
        ? c.evidence.find((e) => e.corroboration === 'third_party' && e.sourceUrl)
        : undefined;
    const receipt = (driver ?? c.evidence.find((e) => e.sourceUrl))?.sourceUrl;
    if (receipt) console.log(`   receipt: ${receipt}`);
    for (const r of c.reasons) console.log(`   • ${r}`);
  }
  console.log('\n' + '─'.repeat(72));
}

main().catch((err) => {
  console.error('FAILED:', err?.message ?? err);
  process.exit(1);
});
