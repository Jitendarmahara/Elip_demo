// GitHub evidence source. Produces evidence with honest authorship strength (signed >
// attributed > email_only) and anti-gaming signals (stars, external contributors, age,
// history spread, CI). All fetched content is treated as untrusted data.

import { Octokit } from '@octokit/rest';
import type { Evidence, AuthorshipStrength } from '../domain/types';
import type { EvidenceSource, CollectedEvidence, SkillEvidence } from './EvidenceSource';
import { decideAuthorship, isBotLogin, type CommitAuthorSignal } from './authorship';
import { isPublicHttpUrl } from './url';
import { toLanguageEvidence } from './signals';

const DEEP_SCAN_REPOS = 8;
const COMMITS_PER_REPO = 15;
const MANIFESTS = ['package.json', 'requirements.txt', 'go.mod', 'pom.xml', 'Cargo.toml', 'build.gradle'];

const daysBetween = (a: string, b: string): number =>
  Math.max(0, Math.round((new Date(b).getTime() - new Date(a).getTime()) / 86_400_000));

export class GithubSource implements EvidenceSource {
  readonly id = 'github';
  private kit: Octokit;

  constructor(token: string, kit?: Octokit) {
    // `kit` is injectable so the adapter can be unit-tested with a fake Octokit (no network).
    this.kit =
      kit ??
      new Octokit({
        auth: token,
        userAgent: 'warrant-ledger',
        log: { debug() {}, info() {}, warn() {}, error() {} },
      });
  }

  async collect(login: string): Promise<CollectedEvidence> {
    const { data: me } = await this.kit.users.getAuthenticated().catch(() => ({ data: null as any }));
    const ownershipVerified = !!me && me.login?.toLowerCase() === login.toLowerCase();

    // A failure here (rate-limit, invalid token, network) must degrade to an empty ledger
    // with a warning, not crash the run.
    const topWarnings: string[] = [];
    let repos: any[] = [];
    try {
      repos = await this.kit.paginate(this.kit.repos.listForUser, {
        username: login,
        type: 'owner',
        sort: 'pushed',
        per_page: 100,
      });
    } catch (e) {
      topWarnings.push(`Could not list repositories for @${login} (empty ledger): ${(e as Error).message}`);
    }

    // Skip forks/archived/empty repos, then scan the most-corroborated first (stars desc):
    // a candidate's strongest, independently-vouched work is what can reach `proven`, and it
    // may not be their latest push. Recency breaks ties.
    const own = repos
      .filter((r) => !r.fork && !r.archived && (r.size ?? 0) > 0)
      .sort(
        (a, b) =>
          (b.stargazers_count ?? 0) - (a.stargazers_count ?? 0) ||
          new Date(b.pushed_at ?? 0).getTime() - new Date(a.pushed_at ?? 0).getTime(),
      );
    const deep = own.slice(0, DEEP_SCAN_REPOS);

    const projectSkills: SkillEvidence[] = [];
    const langBuckets = new Map<string, Evidence[]>();
    // Record WHY a repo couldn't be read rather than producing a thinner ledger that looks
    // complete.
    const warnings: string[] = [...topWarnings];
    if (!ownershipVerified) {
      warnings.push(
        `Account ownership NOT proven for @${login} (the token does not belong to this login): ` +
          `authorship is capped at forgeable "email-only" and nothing can reach "proven".`,
      );
    }

    const warn = (m: string): void => void warnings.push(m);

    for (const repo of deep) {
      let ev: Evidence[];
      try {
        ev = await this.scanRepo(login, repo, warn);
      } catch (e) {
        warnings.push(`Could not fully scan "${repo.name}": ${(e as Error).message}`);
        continue;
      }
      if (ev.length === 0) continue;

      projectSkills.push({ skill: repo.name, category: 'project', evidence: ev });

      // Roll language evidence up per-language, but with project-level corroboration stripped
      // so a language can't inherit a repo's vouching as if it vouched for the skill.
      const langs = await this.kit.repos
        .listLanguages({ owner: login, repo: repo.name })
        .then((r) => Object.keys(r.data))
        .catch(() => [] as string[]);
      const langEvidence = toLanguageEvidence(ev);
      for (const lang of langs) {
        const bucket = langBuckets.get(lang) ?? [];
        bucket.push(...langEvidence);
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
      warnings,
    };
  }

  private async scanRepo(login: string, repo: any, warn: (m: string) => void): Promise<Evidence[]> {
    const url = repo.html_url as string;
    const ageDays = daysBetween(repo.created_at, new Date().toISOString());
    const historySpreadDays = daysBetween(repo.created_at, repo.pushed_at);

    const authorship = await this.bestAuthorship(login, repo.name, warn);

    // External contributors (hard-to-fake corroboration). A failure here is not "no
    // contributors" — surface it, so a rate-limited call can't silently downgrade a repo.
    let contributors: any[] = [];
    try {
      // Empty repos return 204 (data is not an array) — guard so it degrades gracefully.
      const data = (await this.kit.repos.listContributors({ owner: login, repo: repo.name, per_page: 20 })).data;
      contributors = Array.isArray(data) ? data : [];
    } catch (e) {
      warn(`corroboration signal unread for "${repo.name}" (contributors): ${(e as Error).message}`);
    }
    // Corroboration must come from real humans — bots are filtered out.
    const externalContributors = contributors.filter(
      (c) => c.login && c.login.toLowerCase() !== login.toLowerCase() && !isBotLogin(c.login),
    ).length;

    let root: string[] = [];
    try {
      const res = await this.kit.repos.getContent({ owner: login, repo: repo.name, path: '' });
      root = Array.isArray(res.data) ? res.data.map((f) => f.name) : [];
    } catch (e) {
      warn(`competence signals unread for "${repo.name}" (root listing): ${(e as Error).message}`);
    }
    const hasManifest = root.some((f) => MANIFESTS.includes(f));
    const hasTests = root.some((f) => /^(tests?|specs?|__tests__|e2e)$|\.(test|spec)\./i.test(f));
    const hasCI = await this.kit.repos
      .getContent({ owner: login, repo: repo.name, path: '.github/workflows' })
      .then(() => true)
      .catch(() => false);

    const stars = repo.stargazers_count ?? 0;
    const liveReachable = await this.checkLive(repo.homepage);

    const signals = { stars, externalContributors, ageDays, historySpreadDays, hasTests, hasCI, liveReachable };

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

  private async bestAuthorship(
    login: string,
    repo: string,
    warn: (m: string) => void,
  ): Promise<AuthorshipStrength> {
    let commits: any[] = [];
    try {
      commits = (await this.kit.repos.listCommits({ owner: login, repo, author: login, per_page: COMMITS_PER_REPO })).data;
    } catch (e) {
      warn(`authorship signal unread for "${repo}" (commits): ${(e as Error).message}`);
    }
    // Majority-signed decision lives in a pure, unit-tested function (anti-gaming).
    const samples: CommitAuthorSignal[] = commits.map((c) => ({
      verified: !!c.commit?.verification?.verified,
      attributed: c.author?.login?.toLowerCase() === login.toLowerCase(),
      emailOnly: !!c.commit?.author?.email,
    }));
    return decideAuthorship(samples);
  }

  private async checkLive(homepage?: string | null): Promise<boolean> {
    // SSRF guard: only public http(s) URLs, never follow redirects (a public URL could 30x
    // into an internal one). `homepage` is attacker-controlled repo metadata.
    if (!isPublicHttpUrl(homepage)) return false;
    try {
      const res = await fetch(homepage!, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(5000) });
      // A 3xx counts as reachable (the public-validated origin responded); we just don't
      // follow the hop. A redirecting homepage (http→https, apex→www) is a live site.
      return res.ok || (res.status >= 300 && res.status < 400);
    } catch {
      return false;
    }
  }
}
