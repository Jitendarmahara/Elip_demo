# Warrant — video script

A ~2.5-minute walkthrough for the Elip application. First-person (your voice, Jitendar).
Record screen at 1080p. Have the live console open at http://localhost:5280 before you start
(`pnpm serve`), and the Excalidraw diagram ready in a second tab.

Legend: **[SCREEN]** = what to show · **(SAY)** = what to narrate.

---

## 0:00 — Hook (15s)
**[SCREEN]** The console hero: "Verify an application against the real job — live." Your
username in the field, the Elip role selected.

(SAY) "Every candidate says they're a strong backend engineer. I built something that *proves
it* — or honestly refuses to. It's called Warrant. It reads my real GitHub, and it answers a
job's questions using only what it can actually back with evidence. Let me show you, live,
against your own posting."

---

## 0:15 — What it is (20s)
**[SCREEN]** Slowly scroll the page so the role dropdown (Elip intern) and the question box
are visible.

(SAY) "The idea is simple: an application should come with receipts. Warrant builds a verified
evidence ledger from a candidate's public work, maps it to the actual role, and answers the
application questions grounded in that evidence. If it can't ground an answer, it doesn't make
one up — it abstains and hands the question back. It's structurally unable to fabricate."

---

## 0:35 — Run it live (40s)
**[SCREEN]** Click **Run verification**. Let the pipeline animate: the stages light up, the
trace streams, the fit meter fills.

(SAY) "I press run, and this is all live — no canned data. First it collects: it scans all 70
of my public repos. Then deterministic scoring turns them into a ledger of verified claims.
Watch the trace — it even reads my dependency files, so it finds that I use PostgreSQL and SQL
from the actual `pg` and database drivers in my repos, not from me claiming it."

**[SCREEN]** Point at the Fit section filling in — PostgreSQL ✓, SQL ✓, Python ✓, Docker ✓.

(SAY) "Then it matches against your real posting and shows the fit — here, 16 of your
requirements backed by verified evidence, each citing the exact repo or file. And it shows the
honest gaps too — it doesn't pretend I have what I don't."

---

## 1:15 — The key moment: it refuses (30s)
**[SCREEN]** Scroll to the answer cards. Show an answered question with its citation tags, then
the **abstained** card for the 99.99% question.

(SAY) "Here's the part I care about most. This question asks about 99.99% uptime at massive
scale. I've never done that — so there's no evidence for it. A normal LLM would happily invent
a story. Warrant doesn't. The gate catches that the number '99.99%' appears nowhere in my
evidence, blocks it, and returns the question to me to answer honestly. That's the whole
thesis: it would rather say nothing than lie."

---

## 1:45 — Why you can trust it (30s)
**[SCREEN]** Scroll to the Proof section (the four metric tiles) and the "How it decides"
three-tier panel. Optionally cut to a terminal showing `pnpm test` → 187 passing.

(SAY) "This isn't a vibe — it's measured. The decision isn't the model's: deterministic code
decides what's true, and the model only drafts the prose and judges meaning. Every answer
passes a three-tier gate — citations must resolve, every number and named technology must
literally appear in the evidence, and anything semantic goes to an entailment judge. It's
covered by 187 tests, and the eval gates block the build if a single fabrication ever slips
through. Zero fabrications, zero gamed profiles reaching 'proven'."

---

## 2:15 — Architecture (20s)
**[SCREEN]** Switch to the Excalidraw diagram. Trace the flow with your cursor: GitHub →
Collector → Scoring → Ledger → (Relevance/Fit and Drafter/Gate/Judge) → Answer or Abstain.

(SAY) "The architecture, quickly: a tiered GitHub collector, deterministic scoring into the
ledger, then two branches — relevance maps the role, and for each question a drafter writes,
the gate and judge verify, and the orchestrator only ever emits an answer that's fully
grounded, or an abstention. Teal is deterministic and decides truth; amber is the LLM, which
only drafts and judges — never decides."

---

## 2:35 — Close (15s)
**[SCREEN]** Back to the console, or your name/email on screen.

(SAY) "I built this because I want to work on exactly this problem — grounding AI in real
evidence so people can trust it. That's what Elip is doing for careers. I'd love to build it
with you. Thanks for watching."

---

## Shot checklist
- [ ] `pnpm serve` running; page loads at http://localhost:5280
- [ ] Do one practice run first so the ledger is cached → the demo run is fast and smooth
- [ ] Elip role selected in the dropdown
- [ ] Keep the 99.99% question in the list (it's the money shot)
- [ ] Have `pnpm test` output ready if you want the 187-green cutaway
- [ ] Excalidraw diagram open in a second tab
- [ ] Rotate your API keys BEFORE recording if any key is ever on screen

## One honest note to keep you safe on camera
The LLM-drafted answers vary run to run (DeepSeek is non-deterministic), so a question that
answers on one take may abstain on another. Do a practice run; if a question you wanted
answered abstains, just re-run — or narrate it as the system being conservative, which is true.
The 99.99% abstention is deterministic and will fire every time.
