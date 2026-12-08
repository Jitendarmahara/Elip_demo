import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Octokit } from '@octokit/rest';
import { GithubSource } from '../github';
import type { Evidence } from '../../domain/types';

// A hand-rolled fake Octokit covering exactly the surface GithubSource uses. No network.
function fakeKit(opts: { authLogin: string }) {
  const repos = [
    { name: 'good', fork: false, archived: false, size: 100, stargazers_count: 20,
      created_at: '2023-01-01T00:00:00Z', pushed_at: '2024-06-01T00:00:00Z',
      html_url: 'https://github.com/octocat/good', description: 'A real project', homepage: null },
    { name: 'weird', fork: false, archived: false, size: 50, stargazers_count: 0,
      created_at: '2023-01-01T00:00:00Z', pushed_at: '2024-05-01T00:00:00Z',
      html_url: 'https://github.com/octocat/weird', description: 'edge', homepage: null },
    { name: 'empty', fork: false, archived: false, size: 0, stargazers_count: 0,
      created_at: '2024-01-01T00:00:00Z', pushed_at: '2024-01-01T00:00:00Z',
      html_url: 'https://github.com/octocat/empty', description: null, homepage: null },
    { name: 'aFork', fork: true, archived: false, size: 999, stargazers_count: 5,
      created_at: '2023-01-01T00:00:00Z', pushed_at: '2024-01-01T00:00:00Z',
      html_url: 'https://github.com/octocat/aFork', description: null, homepage: null },
  ];

  const kit = {
    users: { getAuthenticated: async () => ({ data: { login: opts.authLogin } }) },
    paginate: async () => repos,
    repos: {
      listForUser: () => {},
      listLanguages: async ({ repo }: any) => ({ data: repo === 'good' ? { TypeScript: 1 } : { Python: 1 } }),
      listContributors: async ({ repo }: any) => {
        if (repo === 'weird') return { data: '' }; // empty-repo 204: non-array
        return { data: [{ login: 'octocat' }, { login: 'dependabot[bot]' }, { login: 'realhuman' }] };
      },
      getContent: async ({ repo, path }: any) => {
        if (repo === 'weird') throw new Error('This repository is empty.');
        if (path === '') return { data: [{ name: 'package.json' }, { name: 'src' }] };
        return { data: [] }; // .github/workflows exists -> hasCI true
      },
      listCommits: async ({ repo }: any) => {
        if (repo === 'weird') throw new Error('Git Repository is empty.');
        return {
          data: Array.from({ length: 4 }, () => ({
            commit: { verification: { verified: true }, author: { email: 'a@b.c' } },
            author: { login: 'octocat' },
          })),
        };
      },
    },
  };
  return kit as unknown as Octokit;
}

beforeEach(() => vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('no network in tests'))));
afterEach(() => vi.restoreAllMocks());

describe('GithubSource (mocked Octokit)', () => {
  it('collects owned non-empty repos, verifies ownership, and surfaces warnings', async () => {
    const collected = await new GithubSource('t', fakeKit({ authLogin: 'octocat' })).collect('octocat');

    expect(collected.ownershipVerified).toBe(true);

    const projects = collected.skills.filter((s) => s.category === 'project').map((s) => s.skill);
    expect(projects).toContain('good');
    expect(projects).toContain('weird');
    expect(projects).not.toContain('empty'); // size 0 -> skipped
    expect(projects).not.toContain('aFork'); // fork -> skipped

    // the empty/weird repo's unread signals are surfaced, not silently dropped
    expect(collected.warnings.join(' ')).toMatch(/weird/);
  });

  it('excludes bots from external-contributor corroboration', async () => {
    const collected = await new GithubSource('t', fakeKit({ authLogin: 'octocat' })).collect('octocat');
    const good = collected.skills.find((s) => s.skill === 'good')!;
    const repoEv = good.evidence.find((e: Evidence) => e.kind === 'repo')!;
    // owner + dependabot[bot] excluded -> only "realhuman" counts
    expect(repoEv.signals?.externalContributors).toBe(1);
    expect(repoEv.authorship).toBe('signed'); // majority-signed commits
  });

  it('strips project corroboration from language evidence', async () => {
    const collected = await new GithubSource('t', fakeKit({ authLogin: 'octocat' })).collect('octocat');
    const ts = collected.skills.find((s) => s.skill === 'TypeScript')!;
    expect(ts.category).toBe('language');
    for (const e of ts.evidence) expect(e.signals?.stars ?? 0).toBe(0);
  });

  it('flags ownership NOT proven when the token belongs to a different account', async () => {
    const collected = await new GithubSource('t', fakeKit({ authLogin: 'someoneelse' })).collect('octocat');
    expect(collected.ownershipVerified).toBe(false);
    expect(collected.warnings.join(' ')).toMatch(/ownership NOT proven/i);
  });

  it('counts a redirecting homepage (3xx) as live, not dead', async () => {
    // homepage that 301s (http->https); redirect:'manual' yields a 3xx that must count live.
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 301 }));
    const kit = fakeKit({ authLogin: 'octocat' });
    (kit as any).paginate = async () => [
      { name: 'live', fork: false, archived: false, size: 100, stargazers_count: 1,
        created_at: '2023-01-01T00:00:00Z', pushed_at: '2024-06-01T00:00:00Z',
        html_url: 'https://github.com/octocat/live', description: 'x', homepage: 'https://example.com' },
    ];
    const collected = await new GithubSource('t', kit).collect('octocat');
    const live = collected.skills.find((s) => s.skill === 'live')!;
    expect(live.evidence.some((e: Evidence) => e.kind === 'deploy')).toBe(true);
  });

  it('degrades to an empty ledger with a warning when the repo listing fails (rate limit)', async () => {
    const kit = fakeKit({ authLogin: 'octocat' });
    (kit as any).paginate = async () => { throw new Error('API rate limit exceeded'); };
    const collected = await new GithubSource('t', kit).collect('octocat');
    expect(collected.skills).toHaveLength(0); // no crash
    expect(collected.warnings.join(' ')).toMatch(/Could not list repositories/);
  });
});
