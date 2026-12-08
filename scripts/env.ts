// Minimal .env loader shared by the scripts. Strips surrounding quotes and trailing inline
// `# comments` so they don't leak into an API header. Never overrides a var already set.

import { readFileSync } from 'node:fs';

function parseValue(raw: string): string {
  let v = raw.trim();
  // Quoted value: take the quoted span verbatim (don't strip a '#' inside quotes).
  const quoted = v.match(/^(['"])([\s\S]*?)\1/);
  if (quoted) return quoted[2]!;
  // Unquoted: drop an inline comment and surrounding whitespace.
  const hash = v.indexOf(' #');
  if (hash >= 0) v = v.slice(0, hash);
  return v.trim();
}

export function loadEnv(path = '.env'): void {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return; // no .env — rely on the real environment
  }
  for (const line of text.split('\n')) {
    if (/^\s*#/.test(line) || !line.trim()) continue;
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=(.*)$/);
    if (m && m[1] && !(m[1] in process.env)) process.env[m[1]] = parseValue(m[2] ?? '');
  }
}
