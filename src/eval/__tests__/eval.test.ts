import { describe, it, expect } from 'vitest';
import { runGateEval, runGamingEval } from '../harness';

// These are the CI gates. If any of these thresholds regress, the build fails — that is
// what turns "we think it doesn't fabricate" into "it provably doesn't, measured".

describe('eval: deterministic trust gates (CI)', () => {
  it('gate lets ZERO fabrications/unresolved citations through (fabrication-pass = 0)', () => {
    const { metrics } = runGateEval();
    expect(metrics.fabricationPassRate).toBe(0);
    expect(metrics.caughtBlocks).toBe(metrics.shouldBlock);
  });

  it('gate does not over-abstain on clean answers (false-block = 0)', () => {
    const { metrics } = runGateEval();
    expect(metrics.falseBlockRate).toBe(0);
  });

  it('anti-gaming: ZERO gamed profiles reach `proven`', () => {
    const { metrics } = runGamingEval();
    expect(metrics.gamedProvenLeaks).toBe(0);
  });

  it('anti-gaming: genuinely corroborated work still reaches `proven`', () => {
    const { metrics } = runGamingEval();
    expect(metrics.provenRecall).toBe(metrics.provenExpected);
  });
});
