// Deterministic extraction of "specifics" — the tokens where fabrication hides and can be
// caught with no LLM: numbers (metrics, counts, durations) and named tech (ALL-CAPS acronyms,
// CamelCase). Bare Capitalized words (Kafka, Redis) are deliberately NOT treated as specifics
// — they're indistinguishable from ordinary words, so semantic grounding for those is the
// entailment judge's job (tier 3). This keeps the deterministic tier high-precision.

export interface Specific {
  raw: string;
  norm: string;
  kind: 'number' | 'tech';
}

function clean(rawToken: string): string {
  const beforeApostrophe = rawToken.split("'")[0] ?? rawToken;
  return beforeApostrophe
    .replace(/^[^A-Za-z0-9]+/, '')
    // Strip trailing punctuation incl. '.', so "AWS." classifies as ALL-CAPS; internal dots
    // (decimals) and trailing '%' are preserved.
    .replace(/[^A-Za-z0-9%]+$/, '');
}

function normalize(cleaned: string): string {
  return cleaned
    .toLowerCase()
    .replace(/,/g, '')
    .replace(/[^a-z0-9.]/g, '')
    .replace(/\.+$/, '');
}

export function extractSpecifics(text: string): Specific[] {
  const out: Specific[] = [];
  const seen = new Set<string>();
  for (const token of text.split(/\s+/)) {
    const c = clean(token);
    if (!c) continue;

    const hasDigit = /\d/.test(c);
    const allCaps = /^[A-Z]{2,}$/.test(c);
    const camel = /[a-z][A-Z]/.test(c);
    if (!(hasDigit || allCaps || camel)) continue;

    const norm = normalize(c);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    out.push({ raw: c, norm, kind: hasDigit ? 'number' : 'tech' });
  }
  return out;
}

export function groundedTokenSet(...texts: string[]): Set<string> {
  const set = new Set<string>();
  for (const t of texts) for (const s of extractSpecifics(t)) set.add(s.norm);
  return set;
}

// A sentence can carry a fabrication with no number/tech token and no citation — a bare
// qualitative brag ("I have deep experience building distributed systems"). These patterns
// detect first-person claims of past work or expertise, while letting courtesy prose ("I'd be
// glad to join") pass. Ambiguous verbs (ran/run/used/own) are omitted to avoid false blocks.
const ACTION_CLAIM =
  /\bi(?:'ve|'d| have| had| was| am)?\s+(?:also\s+|personally\s+|independently\s+)?(built|build|created|create|made|designed?|develop(?:ed)?|ship(?:ped)?|architect(?:ed)?|engineer(?:ed)?|manag(?:ed|e)?|implement(?:ed)?|wrote|written|scal(?:ed|e)?|deliver(?:ed)?|found(?:ed)?|launch(?:ed)?|maintain(?:ed)?|optimi[sz]ed|deploy(?:ed)?|contribut(?:ed)?|led|lead)\b/i;
const EXPERTISE_CLAIM =
  /\b(experience\s+(?:with|in|building|developing|designing)|expert(?:ise)?\s+in|proficient\s+(?:in|with)|speciali[sz]e|skilled\s+(?:in|with)|years?\s+of|hands-?on|deep\s+knowledge|background\s+in|worked\s+(?:with|on|at))\b/i;

export function assertsExperience(text: string): boolean {
  return ACTION_CLAIM.test(text) || EXPERTISE_CLAIM.test(text);
}
