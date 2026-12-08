// Repair / abstain agent (deterministic, conservative policy).
//
// When the gate blocks or the judge rejects, the SAFE behaviour is to abstain and hand the
// candidate ONE targeted question that would create the missing evidence — never to invent.
// A future version can attempt an LLM-driven *revision* using only grounded material; this
// deterministic version guarantees we never ship something ungrounded.

import type { RepairAgent, RepairRequest, RepairOutcome } from './contracts';

export class AbstainRepairAgent implements RepairAgent {
  readonly name = 'repair-abstain';

  async run(input: RepairRequest): Promise<RepairOutcome> {
    const ungrounded = [...new Set(input.blocked.flatMap((s) => s.ungroundedSpecifics))];
    const detail = ungrounded.length
      ? `I could not verify these specifics against your evidence: ${ungrounded.join(', ')}.`
      : 'I could not fully verify this answer against your evidence.';
    return {
      action: 'abstain',
      ask: `${detail} Point me to evidence that backs it (a repo, commit, or live link), or tell me what you'd like to claim and I'll ground it.`,
    };
  }
}
