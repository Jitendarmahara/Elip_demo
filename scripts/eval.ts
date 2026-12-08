// Prints the full trust scorecard. Deterministic evals always run (free). The live judge
// eval runs if DEEPSEEK_API_KEY is present. Exits non-zero if a hard threshold is violated.

import { readFileSync } from 'node:fs';
import { runGateEval, runGamingEval, runJudgeEval } from '../src/eval/harness';
import { DeepSeekClient } from '../src/llm/client';
import { JudgeAgent } from '../src/agents/JudgeAgent';

function loadEnv(path = '.env'): void {
  try {
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && m[1] && !(m[1] in process.env)) process.env[m[1]] = m[2];
    }
  } catch {
    /* rely on real environment */
  }
}

const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
const mark = (ok: boolean) => (ok ? '✅' : '❌');

async function main() {
  loadEnv();
  let hardFail = false;

  console.log('\n' + '█'.repeat(68));
  console.log('  WARRANT — TRUST SCORECARD');
  console.log('█'.repeat(68));

  // ── Gate ──
  const gate = runGateEval();
  const gOk = gate.metrics.fabricationPassRate === 0 && gate.metrics.falseBlockRate === 0;
  hardFail ||= gate.metrics.fabricationPassRate > 0;
  console.log('\n▐ GROUNDING GATE (deterministic)');
  console.log(`   cases: ${gate.metrics.total}`);
  console.log(`   ${mark(gate.metrics.fabricationPassRate === 0)} fabrication-pass rate: ${pct(gate.metrics.fabricationPassRate)}  (caught ${gate.metrics.caughtBlocks}/${gate.metrics.shouldBlock} fabrications)`);
  console.log(`   ${mark(gate.metrics.falseBlockRate === 0)} false-block rate:      ${pct(gate.metrics.falseBlockRate)}  (${gate.metrics.shouldPass - gate.metrics.falseBlocks}/${gate.metrics.shouldPass} clean answers passed)`);

  // ── Anti-gaming ──
  const gaming = runGamingEval();
  hardFail ||= gaming.metrics.gamedProvenLeaks > 0;
  console.log('\n▐ ANTI-GAMING (scoring)');
  console.log(`   ${mark(gaming.metrics.gamedProvenLeaks === 0)} gamed profiles reaching "proven": ${gaming.metrics.gamedProvenLeaks}  (target 0)`);
  console.log(`   ${mark(gaming.metrics.provenRecall === gaming.metrics.provenExpected)} genuinely-provable claims elevated: ${gaming.metrics.provenRecall}/${gaming.metrics.provenExpected}`);
  for (const r of gaming.results) {
    console.log(`      - ${r.name}: ${r.status}  (expected ${r.expectProven ? 'proven' : 'not proven'})`);
  }

  // ── Judge (live) ──
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) {
    console.log('\n▐ ENTAILMENT JUDGE (live) — skipped (no DEEPSEEK_API_KEY)');
  } else {
    console.log('\n▐ ENTAILMENT JUDGE (live, measured against human labels)');
    const judge = new JudgeAgent(
      new DeepSeekClient({ apiKey, baseUrl: process.env.LLM_BASE_URL, model: process.env.LLM_MODEL }),
    );
    const je = await runJudgeEval(judge);
    console.log(`   accuracy:            ${pct(je.metrics.accuracy)}  (${je.metrics.correct}/${je.metrics.total})`);
    console.log(`   fabrications caught: ${pct(je.metrics.catchRate)}  (${je.metrics.unsupportedCaught}/${je.metrics.unsupportedTotal})`);
    for (const r of je.results) {
      console.log(`      ${r.correct ? '✓' : '✗'} ${r.name}: judged ${r.predicted} (label ${r.label})`);
    }
  }

  console.log('\n' + '█'.repeat(68));
  console.log(hardFail ? '  ❌ HARD THRESHOLD VIOLATED' : '  ✅ ALL HARD TRUST THRESHOLDS MET');
  console.log('█'.repeat(68) + '\n');
  process.exit(hardFail ? 1 : 0);
}

main().catch((err) => {
  console.error('EVAL FAILED:', err?.message ?? err);
  process.exit(1);
});
