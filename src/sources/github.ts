// GitHub evidence source (plan R1/R7).
//
// Produces evidence with HONEST authorship strength:
//   signed     = commit has a verified GPG/SSH signature
//   attributed = commit is linked to the authenticated account's graph
//   email_only = only the (forgeable) author email matches  -> weak
// and anti-gaming signals (stars, external contributors, age, history spread, CI).
//
// All fetched content is untrusted DATA (R8): we never execute or trust instructions in it.

import { Octokit } from '@octokit/rest';
import type { Evidence, AuthorshipStrength } from '../domain/types';
import type { EvidenceSource, CollectedEvidence, SkillEvidence } from './EvidenceSource';

const DEEP_SCAN_REPOS = 8;
const COMMITS_PER_REPO = 15;
const MANIFESTS = ['package.json', 'requirements.txt', 'go.mod', 'pom.xml', 'Cargo.toml', 'build.gradle'];

const daysBetween = (a: string, b: string): number =>
  Math.max(0, Math.round((new Date(b).getTime() - new Date(a).getTime()) / 86_400_000));

export class GithubSource implements EvidenceSource {
  readonly id = 'github';
  private kit: Octokit;

  constructor(token: string) {
    // Silence Octokit's noisy per-request warn logs (e.g. expected 404s when a repo
    // simply has no .github/workflows). Real failures still surface where we handle them.
    this.kit = new Octokit({
      auth: token,
      userAgent: 'warrant-ledger',
      log: { debug() {}, info() {}, warn() {}, error() {} },
    });
  }

  async collect(login: string): Promise<CollectedEvidence> {
    // Prove we can read as an authenticated user, and that the login exists.
    const { data: me } = await this.kit.users.getAuthenticated().catch(() => ({ data: null as any }));
    const ownershipVerified = !!me && me.login?.toLowerCase() === login.toLowerCase();

    const repos = await this.kit.paginate(this.kit.repos.listForUser, {
      username: login,
      type: 'owner',
      sort: 'pushed',
      per_page: 100,
    });

    const own = repos.filter((r) => !r.fork && !r.archived);
    const deep = own.slice(0, DEEP_SCAN_REPOS);

    const projectSkills: SkillEvidence[] = [];
    const langBuckets = new Map<string, Evidence[]>();

    for (const repo of deep) {
      const ev = await this.scanRepo(login, repo).catch(() => [] as Evidence[]);
      if (ev.length === 0) continue;

      // Per-project claim (e.g. "perps-exchange").
      projectSkills.push({ skill: repo.name, category: 'project', evidence: ev });

      // Roll language evidence up into per-language buckets.
      const langs = await this.kit.repos
        .listLanguages({ owner: login, repo: repo.name })
        .then((r) => Object.keys(r.data))
        .catch(() => [] as string[]);
      for (const lang of langs) {
        const bucket = langBuckets.get(lang) ?? [];
        bucket.push(...ev.filter((e) => e.kind !== 'resume_line'));
        langBuckets.set(lang, bucket);
      }
    }

    const languageSkills: SkillEvidence[] = [...langBuckets.entries()].map(([lang, evidence]) => ({
      skill: lang,
      category: 'language' as const,
      evidence,
    }));

    return {
      sourceId: this.id,
      ownershipVerified,
      skills: [...projectSkills, ...languageSkills],
    };
  }

  /** Build the evidence list for one repository. */
  private async scanRepo(login: string, repo: any): Promise<Evidence[]> {
    const url = repo.html_url as string;
    const ageDays = daysBetween(repo.created_at, new Date().toISOString());
    const historySpreadDays = daysBetween(repo.created_at, repo.pushed_at);

    // Authorship: inspect recent commits by this author.
    const authorship = await this.bestAuthorship(login, repo.name);

    // External contributors (hard-to-fake corroboration).
    const contributors = await this.kit.repos
      .listContributors({ owner: login, repo: repo.name, per_page: 20 })
      .then((r) => r.data)
      .catch(() => [] as any[]);
    const externalContributors = contributors.filter(
      (c) => c.login && c.login.toLowerCase() !== login.toLowerCase(),
    ).length;

    // Manifests + CI (non-triviality signals).
    const root = await this.kit.repos
      .getContent({ owner: login, repo: repo.name, path: '' })
      .then((r) => (Array.isArray(r.data) ? r.data.map((f) => f.name) : []))
      .catch(() => [] as string[]);
    const hasManifest = root.some((f) => MANIFESTS.includes(f));
    const hasTests = root.some((f) => /^tests?$|^__tests__$|\.test\./i.test(f));
    const hasCI = await this.kit.repos
      .getContent({ owner: login, repo: repo.name, path: '.github/workflows' })
      .then(() => true)
      .catch(() => false);

    const stars = repo.stargazers_count ?? 0;
    const liveReachable = await this.checkLive(repo.homepage);

    const signals = {
      stars,
      externalContributors,
      ageDays,
      historySpreadDays,
      hasTests,
      hasCI,
      liveReachable,
    };

    const evidence: Evidence[] = [
      {
        kind: 'repo',
        sourceUrl: url,
        excerpt: repo.description ?? repo.name,
        authorship,
        corroboration: externalContributors > 0 ? 'third_party' : 'self',
        signals,
      },
    ];
    if (hasManifest) {
      evidence.push({ kind: 'manifest', sourceUrl: url, authorship, corroboration: 'self', signals });
    }
    if (stars >= 1) {
      evidence.push({ kind: 'star', sourceUrl: `${url}/stargazers`, authorship: 'none', corroboration: 'third_party', signals });
    }
    if (externalContributors > 0) {
      evidence.push({ kind: 'contributor', sourceUrl: `${url}/graphs/contributors`, authorship: 'none', corroboration: 'third_party', signals });
    }
    if (signals.liveReachable) {
      evidence.push({ kind: 'deploy', sourceUrl: repo.homepage, authorship: 'none', corroboration: 'self', signals });
    }
    return evidence;
  }

  private async bestAuthorship(login: string, repo: string): Promise<AuthorshipStrength> {
    const commits = await this.kit.repos
      .listCommits({ owner: login, repo, author: login, per_page: COMMITS_PER_REPO })
      .then((r) => r.data)
      .catch(() => [] as any[]);
    let best: AuthorshipStrength = 'none';
    const rank: Record<AuthorshipStrength, number> = { signed: 3, attributed: 2, email_only: 1, none: 0 };
    for (const c of commits) {
      let cur: AuthorshipStrength = 'none';
      if (c.commit?.verification?.verified) cur = 'signed';
      else if (c.author?.login?.toLowerCase() === login.toLowerCase()) cur = 'attributed';
      else if (c.commit?.author?.email) cur = 'email_only';
      if (rank[cur] > rank[best]) best = cur;
    }
    return best;
  }

  private async checkLive(homepage?: string | null): Promise<boolean> {
    if (!homepage || !/^https?:\/\//.test(homepage)) return false;
    try {
      const ctrl = AbortSignal.timeout(5000);
      const res = await fetch(homepage, { method: 'HEAD', signal: ctrl });
      return res.ok;
    } catch {
      return false;
    }
  }
}
