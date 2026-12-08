// Relevance agent (R2). ONE job: read a job description, extract its concrete
// requirements, and rank which of the candidate's verified ledger claims genuinely
// support each requirement. This is what turns a generic profile into a *fit argument*
// for THIS specific role — the orchestrator uses the mapping to decide what evidence to
// lead with, and an unsupported requirement is a visible gap, not something to paper over.
//
// It MUST NOT force matches: a claim that does not relate to any requirement maps to the
// empty list. Honest "no evidence for this" is the product.

import { LlmAgent } from './Agent';
import type { RelevanceRequest, RelevanceResult, JobRequirement } from './contracts';

export class RelevanceAgent extends LlmAgent<RelevanceRequest, RelevanceResult> {
  readonly name = 'relevance';

  protected readonly systemPrompt = [
    'You are the Relevance agent for a verified job-application tool. You match a candidate',
    "against ONE specific role. You never invent requirements and never force a match.",
    '',
    'Do exactly this:',
    '1. Read the job description and extract its CONCRETE requirements as a flat list —',
    '   the actual skills, technologies, responsibilities and qualifications the role asks',
    '   for. Split compound requirements apart. Skip fluff and boilerplate. Give each',
    '   requirement a short stable id: "r1", "r2", "r3", ... in order.',
    '2. For EACH candidate claim (identified by its `skill`), list the ids of the',
    '   requirements it GENUINELY supports. A claim supports a requirement only when its',
    "   skill, text or evidence actually relates to that requirement. If a claim relates to",
    '   nothing in the role, return an empty list for it — do NOT force a match. Honesty',
    '   about gaps is required.',
    '',
    'Output ONLY a single JSON object, no prose, in exactly this shape:',
    '{',
    '  "requirements": [{ "id": "r1", "text": "..." }],',
    '  "rankedClaims": [{ "skill": "<the claim\'s skill>", "requirementIds": ["r1", "r3"] }]',
    '}',
    'Include one rankedClaims entry per candidate claim, using its exact skill string.',
    'requirementIds must reference ids you defined in requirements. Return valid JSON.',
  ].join('\n');

  protected buildUserMessage(input: RelevanceRequest): string {
    const claims = input.ledger
      .map((c) => `- skill="${c.skill}" | status=${c.displayStatus} | ${c.text}`)
      .join('\n');
    return [
      'JOB DESCRIPTION:',
      input.jobDescription.trim(),
      '',
      'CANDIDATE CLAIMS (verified ledger):',
      claims || '(none)',
      '',
      'Extract the requirements and map each claim to the requirement ids it supports.',
    ].join('\n');
  }

  protected parse(raw: string, input: RelevanceRequest): RelevanceResult {
    const data = this.json<unknown>(raw);
    if (typeof data !== 'object' || data === null) {
      throw new Error('relevance: expected a JSON object');
    }
    const obj = data as Record<string, unknown>;

    if (!Array.isArray(obj.requirements)) {
      throw new Error('relevance: `requirements` must be an array');
    }
    const requirements: JobRequirement[] = obj.requirements.map((r, i) => {
      if (typeof r !== 'object' || r === null) {
        throw new Error(`relevance: requirement ${i} is not an object`);
      }
      const rec = r as Record<string, unknown>;
      if (typeof rec.id !== 'string' || typeof rec.text !== 'string') {
        throw new Error(`relevance: requirement ${i} must have string {id, text}`);
      }
      return { id: rec.id, text: rec.text };
    });
    const requirementIds = new Set(requirements.map((r) => r.id));

    if (!Array.isArray(obj.rankedClaims)) {
      throw new Error('relevance: `rankedClaims` must be an array');
    }
    const knownSkills = new Set(input.ledger.map((c) => c.skill));
    const rankedClaims = obj.rankedClaims
      .map((entry, i) => {
        if (typeof entry !== 'object' || entry === null) {
          throw new Error(`relevance: rankedClaims ${i} is not an object`);
        }
        const rec = entry as Record<string, unknown>;
        if (typeof rec.skill !== 'string') {
          throw new Error(`relevance: rankedClaims ${i} must have a string skill`);
        }
        if (
          !Array.isArray(rec.requirementIds) ||
          !rec.requirementIds.every((id) => typeof id === 'string')
        ) {
          throw new Error(`relevance: rankedClaims ${i}.requirementIds must be string[]`);
        }
        // Drop ids the model invented that don't correspond to a real requirement.
        const ids = (rec.requirementIds as string[]).filter((id) => requirementIds.has(id));
        return { skill: rec.skill, requirementIds: ids };
      })
      // Drop entries for skills not actually in the input ledger.
      .filter((entry) => knownSkills.has(entry.skill));

    return { requirements, rankedClaims };
  }
}
