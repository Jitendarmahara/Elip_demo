// Live end-to-end: real GitHub account -> real evidence -> scored ledger.
// No static data. Requires GITHUB_TOKEN + GITHUB_LOGIN in .env.

import { GithubSource } from '../src/sources/github';
import { claimsFromCollected } from '../src/ledger/claims';
import { buildLedger } from '../src/domain/scoring';
import type { ScoredClaim } from '../src/domain/types';
import { loadEnv } from './env';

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
  if (collected.warnings.length) {
    console.log('─'.repeat(72));
    for (const w of collected.warnings) console.log(`⚠️  ${w}`);
  }
  console.log('─'.repeat(72));

  for (const c of ledger.sort((a, b) => b.competenceScore - a.competenceScore)) {
    console.log(`\n${STATUS_BADGE[c.displayStatus]}  [${c.category}]  ${c.text}`);
    console.log(
      `   competence=${c.competenceScore.toFixed(2)}  authorship=${c.authorshipScore.toFixed(2)}  corroboration=${c.corroborationScore.toFixed(2)}`,
    );
    // When corroborated, point to the evidence that actually corroborated it.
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
