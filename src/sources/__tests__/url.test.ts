import { describe, it, expect } from 'vitest';
import { isPublicHttpUrl } from '../url';

describe('isPublicHttpUrl (SSRF guard)', () => {
  it.each([
    'https://example.com',
    'http://my-app.vercel.app',
    'https://sub.domain.co.uk/path?q=1',
  ])('allows public http(s): %s', (u) => expect(isPublicHttpUrl(u)).toBe(true));

  it.each([
    'http://localhost:8080',
    'http://127.0.0.1',
    'http://10.0.0.5',
    'http://192.168.1.1',
    'http://169.254.169.254/latest/meta-data/', // cloud metadata
    'http://172.16.0.1',
    'http://[::1]', // IPv6 loopback
    'http://[::ffff:127.0.0.1]', // IPv4-mapped IPv6 loopback
    'http://[fd00::1]', // IPv6 ULA
    'http://intranet', // no dot -> internal name
    'http://service.internal',
    'https://box.local',
    'javascript:alert(1)',
    'file:///etc/passwd',
    'data:text/html,hi',
    'ftp://example.com',
    '',
    null,
    undefined,
    'not a url',
  ])('blocks non-public / non-http: %s', (u) => expect(isPublicHttpUrl(u as any)).toBe(false));
});
