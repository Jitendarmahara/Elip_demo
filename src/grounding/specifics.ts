// Deterministic extraction of "specifics" — the tokens where fabrication hides and
// where we can catch it with ~100% precision and no LLM:
//   number : anything containing a digit (metrics, counts, percentages, durations)
//   tech   : ALL-CAPS acronyms (AWS, API, SQL) and CamelCase tech (WebSocket, PostgreSQL)
//
// We deliberately do NOT treat bare Capitalized words (Kafka, Redis, Elip, Monday) as
// specifics: they're structurally indistinguishable from company names / sentence words,
// so flagging them causes false blocks. Semantic/entity grounding for those is the LLM
// entailment judge's job (tier 3). This keeps the deterministic tier high-precision.

export interface Specific {
  raw: string; // cleaned surface form, for honest display in a reason
  norm: string; // normalized key, for matching answer <-> evidence
  kind: 'number' | 'tech';
}

/** Strip contraction suffixes and surrounding punctuation, keep % and . for numbers. */
function clean(rawToken: string): string {
  const beforeApostrophe = rawToken.split("'")[0] ?? rawToken;
  return beforeApostrophe
    .replace(/^[^A-Za-z0-9]+/, '')
    // Strip trailing punctuation INCLUDING '.', so "AWS." classifies as ALL-CAPS.
    // Internal dots (decimals like "99.9") and trailing '%' are preserved.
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
    const allCaps = /^[A-Z]{2,}$/.test(c); // AWS, API, SQL (length >= 2 excludes "I", "A")
    const camel = /[a-z][A-Z]/.test(c); // WebSocket, PostgreSQL, TypeScript, gRPC

    if (!(hasDigit || allCaps || camel)) continue;

    const norm = normalize(c);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    out.push({ raw: c, norm, kind: hasDigit ? 'number' : 'tech' });
  }
  return out;
}

/** The set of normalized specifics present in a block of (evidence) text. */
export function groundedTokenSet(...texts: string[]): Set<string> {
  const set = new Set<string>();
  for (const t of texts) for (const s of extractSpecifics(t)) set.add(s.norm);
  return set;
}
