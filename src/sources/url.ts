// SSRF guard for the one place we fetch a user-controlled URL (a repo's homepage, in the
// liveness check). Residual risk: this validates the literal host only — it does NOT defend
// against DNS rebinding (a public domain resolving to a private IP). A hosted deployment must
// add IP pinning before enabling the liveness check.

const PRIVATE_HOST =
  /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.0\.0\.0|172\.(1[6-9]|2\d|3[01])\.)/i;

// Only http(s) to a public host. Rejects localhost, RFC-1918/link-local ranges, all IPv6
// literals (incl. ::1 and IPv4-mapped ::ffff:127.0.0.1), internal TLDs, and non-http schemes.
export function isPublicHttpUrl(raw?: string | null): boolean {
  if (!raw) return false;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  const host = u.hostname.toLowerCase();
  if (host.includes(':')) return false; // any IPv6 literal
  if (PRIVATE_HOST.test(host)) return false;
  if (host.endsWith('.internal') || host.endsWith('.local') || !host.includes('.')) return false;
  return true;
}
