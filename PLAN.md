# Warrant — "Elip vouches, with receipts"
### Full feature spec for the Elip take-home challenge (v3, post second lead-engineer review)

> A verification + grounded-application feature for Elip. When a candidate is surfaced to an
> employer, Elip attaches **independently re-checkable evidence** it assembled and
> **entailment-verified** — so an employer can trust a candidate from a young platform.
> The agent prepares applications whose every open-ended answer is provably backed by that
> evidence, and is **structurally forced to abstain** rather than fabricate.
>
> This is v2. It replaces the first draft, which had two fatal flaws: the anti-fabrication
> gate only checked *citation presence* (not whether evidence supported the claim), and the
> proof was candidate-self-attested (which creates no trust). Both are fixed below.

---

## 0. Why v1 failed its own promise (the review that produced this)

| # | Problem in v1 | Fix in v2 |
|---|---|---|
| P0-1 | Gate only checked citation *resolves to a real row* → LLM can overstate while citing a real claim. "Cannot fabricate" was false. | **Two-stage gate**: citation resolves **AND** entailment pass confirms the evidence supports the sentence. Fail → forced abstain. Core, not stretch. |
| P0-2 | Candidate-generated "verified" page creates no trust (whole 2026 problem is candidate claims aren't trusted). | Value is **independently re-checkable evidence** (deep-links to the real commit/file/deploy), and the **trust anchor is Elip**, not our badge. |
| P1-3 | "Verified" conflated *existence* with *competence*. Repo-in-TS ≠ skill; commit metadata ≠ authorship. | Ledger splits **existence evidence** (provable) from **competence/authorship signal** (inferred, confidence-scored). No binary ✓ spanning both. |
| P1-4 | Trivially gameable: `git init`, paste LLM code, push 30 days. | **Anti-gaming signals**: third-party corroboration (external PRs/contributors/stars), history spread over real time, deploy liveness. Lone fresh repo = low confidence by construction. |
| P1-5 | No measurement — can't claim "trust" without numbers. | **Eval harness** with false-verified rate, fabrication-pass rate, abstention correctness. The thing that makes this a feature, not a demo. |
| P1-6 | Public proof URL leaks PII. | Candidate-controlled fields, PII-minimized default, expiry, per-recipient scoping. |
| P2-7 | Anchored on brittle, commodity, ToS-risky Playwright autofill. | Executor **demoted to optional adapter**, off the critical path and out of the legal blast radius. |
| P2-8 | Infra gold-plated (WS) in one place, thin (rate limits, cost, idempotency key) in another. | Keep queue for durable retries; cut WS theater; add caching, cost budget, concrete idempotency key. |

---

## 0b. Second review (v3): where v2 was STILL missing, and how we hit the mark

| # | Still-missing in v2 | Why it blocks "up to the mark" | Fix (v3) |
|---|---|---|---|
| **R1** | **Account ownership not proven** — v2 took a *typed* username; git commit emails are forgeable (`git config`). | Whole trust chain is forgeable — we could mint a proof for anyone. | **OAuth login** proves the candidate controls the account; trust only GitHub **verified commit signatures** + contribution attribution, never raw commit email. *(P0)* |
| **R2** | **No job/JD understanding** — answers grounded in the candidate, never matched to the role. | A true, grounded answer that ignores the question is still a bad application; matching is Elip's core. | Parse JD → requirements; **relevance-rank evidence per requirement**; proof answers the employer's actual ask. |
| **R3** | **Entailment chain not shown to employer** — a repo link proves existence, not support. | Re-checkability claimed, half-delivered. | Surface **claim → exact evidence excerpt → the answer sentence** so the recruiter sees support, not just a link. |
| **R4** | **Who checks the checker?** The entailment judge is itself a (non-deterministic) LLM. | A trust product can't rest on a flaky, unmeasured judge. | **Atomic sentence-level claims** + **temp-0 self-consistency (N-sample unanimity)** + **deterministic pre-filter** flagging numbers/entities absent from cited evidence + eval **measures the judge itself**. |
| **R5** | **All questions treated as evidence-grounded.** | Eligibility/knockout questions (work auth, visa, salary, YOE) aren't narrative claims → wrong/blocked answers on the questions that gate outcomes. | **Question taxonomy**: (a) evidence-grounded narrative, (b) declared-fact eligibility (verified profile, not GitHub), (c) needs-human. Routed differently. |
| **R6** | **Abstention is a dead end.** | Over-abstention = tool saved no work = useless. | **Productive handoff**: surface partial evidence + the exact gap, ask one targeted question that *creates* the missing fact (labeled `self_asserted`). |
| **R7** | **GitHub-hardwired → devs only.** | Elip serves non-devs. | **`EvidenceSource` adapter interface** (GitHub first; writing/portfolio/employment/certs later). **Honest v1 scope: technical candidates**, stated. |
| **R8** | **Untrusted JD/form text → prompt injection** while handling PII. | A malicious posting could flip the gate or exfiltrate data. | All ATS/JD/form text is **data, never instructions**; structural separation; form content can never alter gate verdicts. |
| **R9** | **No outcome loop** — gate measured on fixtures, never real responses. | The founder-funding question ("does it help?") stays unanswered. | **Instrument outcomes now** (proof viewed, response, interview) in `app_event`; ROI measurable later. |
| **R10** | **Eval thin & advisory** (~30–50 self-labeled, reported not enforced). | A trust number nobody enforces drifts. | **Adversarial cases** + a **CI gate**: build fails if fabrication-pass > threshold or a gamed profile reaches `proven`. |

### R1 detail — proving account ownership (the trust linchpin)
Onboarding is **GitHub OAuth**, not a typed handle. We read contribution data *as the
authenticated user*. For authorship we trust: (1) GitHub's `verification.verified` on commits
(GPG/SSH-signed), (2) the commit being attributed to the authenticated account's contribution
graph. Unsigned commits whose author email merely matches a string are **evidence of existence,
not of authorship**, and are confidence-penalized accordingly.

### R2 detail — the job is a first-class object
A `job` (JD text → extracted `requirements[]`) drives everything downstream: the ledger is
**ranked against the role's requirements**, the answers target them, and the employer proof
view is organized as *"you asked for X → here is the proven evidence for X."* This is where the
feature stops being a generic profile and becomes a fit argument — and it is literally Elip's
matching value, made verifiable.

### R4 detail — hardening the gate so it isn't "trust our LLM"
1. Decompose each drafted answer into **atomic claims** (one assertion per unit).
2. Deterministic pre-filter: any **number, metric, named system, or date** in a claim that
   does not appear in a cited excerpt is auto-flagged (fabrication hides in specifics).
3. Entailment judge runs at **temperature 0** with **self-consistency** (N samples; require
   unanimous "supported"); split verdicts → abstain.
4. The eval harness scores the **judge's own** agreement with human labels — we publish that
   number too, because the judge is part of the trust surface.

---

## 1. Thesis (what the video says in one breath)

> "AI broke the job market on both sides: candidates mass-apply, so **90% of employers now
> reject *real* people as fake** and recruiters spend half their week filtering spam. Every
> tool optimizes *volume*. I built the opposite — a feature that makes a candidate
> **verifiably trustworthy**: it assembles evidence an employer can re-check in one click,
> it answers application questions in a way that's **structurally incapable of stating a
> claim the evidence doesn't support**, and — because Elip gets paid when employers hire —
> it's **Elip** that vouches. That's the moat: it makes employers willing to hire through a
> young platform."

---

## 2. Core concepts

### 2a. Two kinds of evidence (never conflated)
- **Existence evidence** — mechanically provable, binary:
  - a repo exists; a language is present (bytes); a dependency manifest lists a framework;
    a deployment URL responds 200 with an expected fingerprint; a commit exists at a date.
- **Competence / authorship signal** — inferred, always confidence-scored (0..1), never binary:
  - did *this* candidate likely author it (commit email match, history spread)?
  - is the work non-trivial (LOC, external deps wired, tests, CI, real traffic)?
  - is it corroborated by third parties (external contributors, merged PRs, stars from real
    accounts)?

A claim's displayed status is derived from **both**: `proven` (strong existence + strong
competence), `supported` (existence + weak competence), `claimed-only` (resume says so, no
evidence), `unverifiable` (not the kind of thing GitHub can show, e.g. "led a team").

### 2b. Anti-gaming (what stops `git init` + 30 days of LLM paste)
Confidence is **penalized** for: single-author repos with no external interaction, bursty
commit history with no spread, no stars/forks from third parties, no live deploy, account
younger than the claim. Confidence is **rewarded** for: merged PRs into repos the candidate
doesn't own, external contributors, issues/discussions, sustained history, a reachable live
deployment. *A lone fresh repo can never reach `proven`.*

---

## 3. The trust gate (the crown jewel — two mandatory stages)

Every open-ended application answer passes through this, or it does not ship:

```
draft(answer) ──► Stage 1: STRUCTURE
                    schema forces { body, claims:[{claimId, excerpt}], status }
                    OR { status:"abstain", reason }
                    ✗ no citations / unresolved claimId  ──► reject → abstain
                  ──► Stage 2: ENTAILMENT
                    for each (sentence, cited excerpt): does the excerpt SUPPORT it?
                    (LLM entailment judge, conservative threshold; NLI optional)
                    ✗ unsupported / overstated         ──► reject → abstain
                  ──► PASS: answer is grounded + carries its receipts
```

- **Abstention is a first-class, always-valid output.** If evidence is thin the model *must*
  abstain and surface "needs you," never invent. (Research: if the only valid outputs are
  helpful answers, the model hallucinates rather than fail validation.)
- **Stage 1 is deterministic code**, not model trust. **Stage 2 is a separate pass** with a
  deliberately conservative bar (we'd rather over-abstain than let one overstatement through —
  because the product is *trust*).
- The gate's behavior is **measured**, not asserted — see §5.
- **Hardening (v3, R4):** atomic-claim decomposition → deterministic number/entity pre-filter →
  temp-0 self-consistency judge (unanimity required) → the eval measures the judge itself.
- **Question routing (v3, R5):** only **narrative** questions go through this gate.
  **Eligibility** questions are filled from the candidate's declared verified-profile facts;
  **needs-human** questions go straight to the candidate.
- **Injection safety (v3, R8):** the question text and JD are untrusted *data*; they can never
  change gate verdicts or instructions.

---

## 4. Architecture

```
            ┌────────────────────────── Surfaces ──────────────────────────┐
            │  Candidate: chat/onboard + approval (fits Elip's WhatsApp flow)│
            │  Employer:  re-checkable Proof view (web, scoped link)         │
            └───────────────▲───────────────────────────▲──────────────────┘
                            │ REST                       │ scoped link
            ┌───────────────┴───────────────────────────┴──────────────────┐
            │                         API (Fastify)                          │
            │   onboarding · ledger · applications · proof · approvals        │
            └───┬───────────────┬────────────────┬───────────────┬──────────┘
                │               │                │               │
        ┌───────▼─────┐  ┌──────▼──────┐  ┌──────▼──────┐  ┌─────▼────────┐
        │ Ledger      │  │ Answer +    │  │ Eval        │  │ Executor     │
        │ builder     │  │ Gate engine │  │ harness     │  │ (OPTIONAL    │
        │ GitHub +    │  │ LLM judge ×2 │  │ metrics on  │  │  adapter,    │
        │ deploy +    │  │ stages      │  │ gate+ledger │  │  off critical│
        │ resume      │  │             │  │             │  │  path)       │
        └──────┬──────┘  └──────┬──────┘  └─────────────┘  └─────┬────────┘
               └────────────────┴──── BullMQ (Redis): durable, ─┴──────────┘
                                       idempotent, retried jobs
            ┌──────────────────────────────▼───────────────────────────────┐
            │              Postgres (Prisma) + evidence cache (TTL)          │
            │   claim · evidence · application · answer · app_event          │
            └────────────────────────────────────────────────────────────────┘
```

**Stack (plays to backend / TS strengths):** TypeScript, pnpm workspaces · Fastify · Postgres
(Prisma) · **Redis + BullMQ** for durable, idempotent, retried long-running jobs (the
genuine distributed-systems need) · Octokit · Playwright (optional adapter) · an OpenAI-compatible LLM
a fast model (drafting + entailment judge), escalate to a stronger model only on
borderline entailment · Next.js for onboarding/approval/proof views.

**Cut from v1:** real-time WebSocket live-tracking (gold-plating for a single user's few
applications — polling is fine). **Kept:** the queue (real retries/idempotency need).

---

## 5. Eval harness — what makes this a FEATURE, not a demo

Non-negotiable. A trust feature with no measured trust is a demo.

- **Labeled fixture set:** ~30–50 (claim, evidence, answer) cases, hand-labeled
  supported / unsupported / fabricated, drawn from real GitHub profiles (incl. a deliberately
  *gamed* profile — fresh repos of pasted code).
- **Metrics reported on every run:**
  - **False-verified rate** — claims marked `proven`/`supported` that a human says aren't. (target: low; this is the trust-critical number)
  - **Fabrication-pass rate** — answers that passed the gate but contain an unsupported sentence. (target: ~0)
  - **Abstention correctness** — did it abstain exactly when it should?
  - **Over-abstention rate** — abstained when evidence actually supported (quality cost).
  - **Anti-gaming**: does the gamed profile stay below `proven`?
- Runs in CI as `pnpm eval`; prints a scorecard. **The scorecard is in the README and the
  video** — that's the credibility.

---

## 6. Data model

```
candidate   (id, name, email, github_login, github_verified bool,  -- OAuth-proven (R1)
             resume_url, created_at)
profile_fact(id, candidate_id, key, value, verified bool)  -- eligibility facts (R5): work auth, YOE, location…
job         (id, url, ats, jd_text, requirements jsonb)    -- JD → requirements (R2)
claim       (id, candidate_id, text, skill, category,
             requirement_ids[],          -- which job requirements this answers (R2)
             existence_status: present|absent,
             competence_score: 0..1,
             display_status: proven|supported|claimed_only|unverifiable)
evidence    (id, claim_id, source: github|deploy|resume|writing|…,  -- adapter (R7)
             kind: commit|repo|language|manifest|deploy|external_pr|star|resume_line,
             authorship: signed|attributed|email_only|none,  -- authorship strength (R1)
             source_url,        -- deep link the employer re-checks themselves
             excerpt, corroboration: self|third_party,
             fetched_at, cache_expires_at)
application (id, candidate_id, job_url, ats, state,
             idempotency_key,   -- hash(candidate_id + job_url + form_version_hash)
             proof_token, proof_scope jsonb)   -- candidate-chosen exposed fields
answer      (id, application_id, question,
             question_type: narrative|eligibility|needs_human,  -- taxonomy (R5)
             body, status: grounded|abstained, entailment_score,
             cited_claim_ids[])
app_event   (id, application_id, type, payload, created_at)
             -- audit/tracking log + outcomes (R9): proof_viewed, response, interview
```

**Source-aware rule:** resume facts enter as `claimed_only`; they are *promoted* only when
matching existence+competence evidence is found. A re-uploaded resume never downgrades or
overwrites verified evidence.

---

## 7. The three build pillars (in corrected priority order)

### Pillar 1 — Ledger builder *(existence/competence split + anti-gaming)*
- Octokit, authenticated read-only PAT (public scope), 5000 req/hr; evidence cached with TTL.
- Deep-scan 8 most-recently-pushed **non-fork** repos; overview the rest.
- Pull: languages (bytes), manifests (`package.json`/`go.mod`/`requirements.txt`/`pom.xml`),
  README, Dockerfile, CI, commit authorship+timing, **external PRs**, contributors, stars.
- Deploy liveness: fetch candidate's live URLs (perps.thinks.live etc.), 200 + tech fingerprint
  → `deploy` existence evidence.
- Resume → text → LLM extraction → `claimed_only` claims, then match → promote.
- Output: a ledger where every claim carries existence + competence + corroboration, honestly.

### Pillar 2 — Answer + two-stage gate *(§3)*
- LLM structured output (Stage 1), separate entailment judge pass (Stage 2), deterministic
  citation resolver between them. Abstain is first-class. Every shipped answer carries receipts.

### Pillar 3 — Eval harness *(§5)*
- Build **alongside** Pillars 1–2 (TDD-style), not after. It is the proof the gate works.

### Then — Proof view *(employer-facing, re-checkable)*
- Scoped link `/<proof_token>`; renders per claim: statement, existence badge,
  competence confidence, corroboration, and the **deep link to the real source** (the point).
- **"What we could NOT verify" section** — honesty is the trust signal.
- PII model: candidate picks exposed fields (`proof_scope`), PII-minimized default, expiry,
  per-recipient scoping, no contact info on the public view, revocable.

### Last / optional — Fill adapter
- Greenhouse + Lever label-based mapper; react-select via real typing; skip Greenhouse hidden
  `requiredInput` twin; resume upload via `setInputFiles`; **required unknown → STOP**;
  **never auto-submit** (ToS + trust). Default deliverable without it: filled copy +
  clipboard-ready grounded answers. The fill is a convenience, not the identity.

---

## 8. Execution state machine (BullMQ)

```
INGESTED → LEDGER_BUILT → FORM_PARSED → ANSWERS_DRAFTED
   → GATE_PASSED → NEEDS_REVIEW → (human) APPROVED → PREPARED(filled copy / proof)
                         └→ NEEDS_USER (abstain / unknown field) ──┘ (loops back)
```
Each transition writes `app_event` (audit trail). Jobs carry
`idempotency_key = hash(candidate_id + job_url + form_version_hash)` so retries never
double-process; status surfaced by polling (no WS).

---

## 9. Security & privacy
- GitHub PAT: read-only, public scope, encrypted at rest; never committed (repo already
  gitignores env + secrets).
- Resume PII goes to the LLM for parsing — stated plainly to the candidate.
- Proof view: scoped token, expiry, candidate-controlled exposure, PII-minimized, revocable.
- No employer/candidate identity leaves the system to third parties without consent.

## 10. Infra & cost discipline
- Evidence cache (Postgres + TTL) keeps GitHub well under rate limits and makes re-runs cheap.
- LLM budget: drafting + entailment ≈ a bounded N calls per application; log cost per app;
  Sonnet default, Opus only on borderline entailment.
- Queue concurrency capped; Playwright (if used) runs isolated, headful-capable, never at scale
  in the demo.

---

## 11. Build order (feature, not demo) & definition of done
0. **GitHub OAuth** onboarding (R1) + monorepo + Postgres schema.
1. **Ledger builder** behind an `EvidenceSource` interface (R7); existence/competence split,
   authorship strength (R1), anti-gaming; GitHub adapter first.
2. **Job ingest** → requirements; **relevance-rank** claims to requirements (R2).
3. **Two-stage gate** + answer engine with question taxonomy (R5) + injection safety (R8).
4. **Eval harness** + scorecard with adversarial cases + **CI gate** (R10) — built alongside 1–3.
5. Employer **proof view**: requirement-organized, shows the claim→excerpt→sentence chain (R3),
   privacy model; outcome events instrumented (R9).
6. Approval surface (chat-style, Elip-flow-shaped) with **productive abstention** (R6).
7. *(optional)* Greenhouse/Lever fill adapter.

**Done =** candidate proves account ownership via OAuth; run end-to-end on Jitendar's real
profile against a **real job's requirements**; `pnpm eval` passes the **CI gate**
(fabrication-pass ~0, gamed profile held below `proven`, judge-vs-human agreement published);
a scoped, requirement-organized proof link an employer clicks through from sentence → excerpt →
real commit/deploy; README with the scorecard. **Scope stated: technical candidates, v1.**

## 12. Risks & honest mitigations (say these on camera)
- *Commit metadata ≠ authorship* → confidence-scored, never claimed as proof.
- *GitHub is gameable* → anti-gaming signals; lone fresh repo can't reach `proven`.
- *LLM can still slip* → deterministic citation resolver + conservative entailment + abstain;
  and we **measure** the slip rate instead of asserting zero.
- *Autofill ToS/brittleness* → optional, stop-before-submit, off the critical path.
- *Self-attestation trap* → trust anchored in Elip + re-checkable deep links, not our badge.

## 13. Video outline (5 min)
1. Problem (45s): two-sided trust collapse — 90% reject real candidates; recruiters lose half
   their week. "I used Elip; it stops at 'here's your resume, now apply' — and that's where
   trust breaks."
2. Insight (30s): everyone optimizes volume; trust is the real bottleneck. Elip vouches, with
   receipts.
3. Demo (3m): ledger on my real projects (existence vs competence, a gamed repo scored low) →
   grounded answers → the **abstain** moment → the **entailment-blocked overstatement** moment
   → the **eval scorecard** → employer opens the proof link and clicks through to a real commit.
4. Why Elip (30s): this is your moat — it makes employers trust (and pay for) your candidates.
   Repo link.

---

### Appendix — research basis
Trust collapse: iHire 2026 (ghosting #1), Monster Black Box (60%), Greenhouse (90% reject real,
86% changed process, 34% half-week on spam), Forbes/Gartner (25% fake by 2028). Competitors
(volume plays): Tsenta (YC S26), HiringCafe, Refer, LazyApply (2.1★). Verification pattern +
its limits: ProofCheck, SkillProof, ResumeProof, candidate-eval (commit metadata ≠ authorship).
Playwright ATS gotchas: job-apply-automation, JobScout. Grounding/entailment layered gate:
GMI Cloud, ml4devs, CODERCOPS, VERITYGATE.
