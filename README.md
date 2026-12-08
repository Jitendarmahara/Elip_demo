# Warrant — apply with receipts

**A job-application agent that is _structurally unable to fabricate_.** It builds a
verified evidence ledger from a candidate's real GitHub, answers application questions
grounded **only** in that evidence, proves it with a measured scorecard, and gives the
employer a **re-checkable proof page** where every claim links back to its source.

> Elip's pitch is "good matches have reasons." Warrant is the same idea pointed at the
> candidate's side of the match: **every answer has a receipt, or it isn't made.**

This was built as a take-home for [Elip (YC W25)](https://www.ycombinator.com/companies/elip-ai).
It is one component, built end-to-end with tests, not a broad clone.

---

## The problem

LLM application assistants help you apply by **writing plausible text**. Plausible is
exactly the failure mode: they inflate ("99.99% uptime at massive scale"), invent tools
you never used, and claim seniority you didn't have — confidently, and at scale. An
employer can't tell generated fiction from real experience, so the whole channel loses
trust. Making candidates *faster at applying* without making them *more trustworthy* makes
the employer's problem worse.

## The idea

Flip the primitive from **generation** to **grounding**. Warrant never lets the language
model decide what's true. A deterministic core decides what the evidence supports; the LLM
only ever phrases what the core already allows. When the evidence doesn't support a claim,
the system **abstains and asks the candidate** rather than inventing — refusing to answer
is a first-class, tested outcome.

---

## 60-second demo

```bash
pnpm install
cp .env.example .env          # add GITHUB_TOKEN, GITHUB_LOGIN, DEEPSEEK_API_KEY

pnpm test                     # 72 tests + 4 CI trust gates
pnpm eval                     # the measured trust scorecard (below)
pnpm e2e                      # live pipeline: real ledger -> real answers, in the terminal
pnpm proof                    # writes proof/index.html — the employer-facing proof page
```

Everything runs on **live data**: the ledger is your real GitHub account, the answers are
generated live, the fit map is matched against the real role. Nothing about the candidate
is hardcoded. The LLM is **DeepSeek** (OpenAI-compatible; the client is provider-agnostic).

---

## How it works

```
  GitHub (real repos)                         Job description (real posting)
        │                                              │
        ▼                                              ▼
  EvidenceSource ──► claims ──► scoreClaim() ──► LEDGER ──► RelevanceAgent ──► FIT MAP
                                (deterministic)    │         (requirement → evidence,
                                                   │          honest gaps, no forced match)
                                                   ▼
 application question ─► Orchestrator (state machine, no agent trusts another)
                                                   │
             ┌─────────────────────────────────────┤
             ▼                                       │
        DrafterAgent  ── draft ──►  GROUNDING GATE (deterministic)
       (LLM, cites claims)              │
                                        ├─ pass ─────────────────────────────► ANSWER
                                        ├─ needs_entailment ─► JudgeAgent ─┬─ ok ─► ANSWER
                                        │                      (LLM)       └─ no ─► REPAIR
                                        └─ block ────────────────────────────────► REPAIR
                                                                                     │
                                                              revise & re-gate once ─┤
                                                              or ABSTAIN + ask you ◄──┘
```

The trust between agents is **not** another agent — it's the deterministic gate (and the
judge behind it). An agent's output is never taken on faith.

### The trust model (deterministic, in `src/domain/scoring.ts`)

Three things are scored **separately**, because conflating them is how résumés lie:

| signal | question it answers | strongest evidence |
|---|---|---|
| **existence** | does the work exist? | a real repo / manifest / commit |
| **authorship** | did *this* person do it? | GPG/SSH-**signed** commit > attributed > email-only (forgeable) > none |
| **corroboration** | do *others* vouch for it? | external contributors ≫ stars (you can star your own repo) |

A claim is shown as **`proven`** only when it clears all three thresholds
(competence ≥ 0.6, authorship ≥ 0.7, corroboration ≥ 0.4). Otherwise it is honestly
labelled `supported`, `claimed_only`, or `unverifiable`. **Anti-gaming:** a freshly
created, single-author repo with no third-party corroboration has its competence capped —
so `git init` + paste + push can never masquerade as deep, proven competence.

### The grounding gate (three tiers, in `src/grounding/`)

1. **Citation resolution** — every factual sentence must cite a real ledger claim.
2. **Specific-token grounding** — every number, metric, and named technology
   (`PostgreSQL`, `WebSocket`, `99.9%`) must appear in a cited claim's text/evidence, or
   the sentence is blocked. This is deterministic and catches most fabrication for free.
3. **LLM entailment judge** — for the semantic cases tokens can't catch (a bare
   "Kafka" that _isn't_ in the evidence), a single-purpose judge decides support.

---

## The scorecard (`pnpm eval` — real, measured, not claimed)

Run against an adversarial eval set. These are the numbers, not aspirations:

| area | metric | result |
|---|---|---|
| **Grounding gate** | fabrications let through | **0.0%** (6/6 caught) |
| | true answers wrongly blocked | **0.0%** (4/4 passed) |
| **Anti-gaming** | gamed profiles reaching `proven` | **0** |
| | genuine work still elevated | **1/1** |
| **Entailment judge** (live DeepSeek) | fabrications caught | **100%** (4/4, incl. adversarial `Kafka`) |
| | accuracy vs human labels | **87.5%** (7/8) |

The one judge miss is a **false negative on a _true_ claim** — the judge was *too strict*.
That is the only direction an error is allowed to go here: it costs an abstention, never a
lie. It has deliberately **not** been tuned to pass the labelled case (that would be
overfitting the eval and would risk the fabrication-catch rate that actually matters).

The first four rows are **CI gates** (`src/eval/__tests__/eval.test.ts`): if any regresses,
the build fails. That's what turns "we think it doesn't fabricate" into "it provably
doesn't, measured."

---

## The role fit map (`pnpm proof`)

The Relevance agent reads the **real** job description, extracts its concrete requirements,
and maps each to the candidate's verified evidence — leaving uncovered requirements visible
as **honest gaps**. Live result for this candidate against Elip's real Software Engineer
Intern posting: **6 / 20 requirements backed by verified repos** —

- *Build LLM agents that use tools / retain context* → `it_voice_agent`
- *Evaluate LLM output quality* → `ai-review-bench`, `ai_observability`
- *Docker* → `Dockerfile` · *Python* → `Python`

— with the rest (semantic search, retrieval/ranking, RAG, PostgreSQL, SQL, ML) shown as
gaps rather than papered over. On the proof page, each covered requirement links straight
to the evidence card that backs it.

---

## Project layout

```
src/
  domain/        evidence types + deterministic scoreClaim()  (the trust backbone)
  sources/       EvidenceSource interface + live GitHub adapter
  ledger/        claims derived from collected evidence
  grounding/     the deterministic gate + specific-token extraction
  llm/           provider-agnostic LLM client (DeepSeek) + a scripted fake for tests
  agents/        single-responsibility agents: Drafter, Judge, Relevance, Repair
  orchestrator/  the state machine that forces every handoff through the gate
  fit/           requirement → evidence coverage (the role fit map)
  eval/          fixtures, metrics, harness, and the CI trust gates
  proof/         the employer-facing proof-page renderer
scripts/         buildLedger · smoke · e2e (pipeline) · eval · proof
data/            elip-jd.md — the real role input
PLAN.md          how I'd productionize this (R1–R10): OAuth ownership, external-PR
                 detection, injection safety, outcome instrumentation, and more
```

## Honest limitations

- **GitHub only** for now; the `EvidenceSource` interface is built so other evidence
  (deploys, external PRs, papers) plugs in without touching the trust core.
- The candidate's public repos are all `supported`, not `proven`, because they lack
  external contributors / 10+ stars. That's the **correct, honest** behaviour — detecting
  merged PRs into repos the candidate *doesn't* own (`external_pr`, see `PLAN.md`) would
  legitimately earn `proven`.
- A meaningful-skill filter (so `CSS`/`HTML`/`Dockerfile` don't surface as headline skills)
  is a known, small follow-up.
- `data/elip-jd.md` is a faithful but **condensed** capture of the real posting (YC blocks
  verbatim copying); its source URL and provenance are noted in the file, and it's the only
  role input — paste the verbatim text to make it exact.

## Setup

Node 24, pnpm. Copy `.env.example` → `.env` and set `GITHUB_TOKEN`, `GITHUB_LOGIN`, and
`DEEPSEEK_API_KEY`. The GitHub token only needs **public read** — a fine-grained
"Public Repositories (read-only)" token, or a classic token with **no scopes ticked**; it
exists purely to lift the API rate limit (60/hr → 5000/hr), not to grant access. `.env` is
gitignored; never commit it.
