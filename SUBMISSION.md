# HackwithHyderabad 4.0 — Submission Checklist

Project: BillGuard, an AI hospital bill auditor that remembers your bills.

## Required technology

- [x] **Hindsight (Vectorize)** — used for all memory: retain, recall and reflect. See `server.js` (`handleRetain`, `handleRecall`, `handleReflect`) and `index.html` (With Memory mode, Memory Panel, Ask Your Memory).
- [x] **Band AI desktop** (https://www.band.ai) — installed on Windows, signed in, and used to run demo rooms with a coding agent.
  - Screenshot: `band-ai-screenshot.png`
  - How it was used: BillGuard desktop room was created in Band with the Express Lead agent. The room carries the BillGuard brief, live demo link and repo link. The Band desktop app runs local agents in rooms; Claude Code must be signed in on the machine before an agent replies in a room.

## Submission requirements

- [x] **GitHub repository with clean, documented code** — https://github.com/shreeharshith/billguard
- [ ] **Demo video showing the agent in action** — record using `DEMO_SCRIPT.md`, upload it, and add the link here:
  - Video link: TO_BE_ADDED
- [x] **Live project demo** — https://billguard-2.onrender.com
- [x] **Article** — published on DEV: https://dev.to/shreeharshith/i-built-a-hospital-bill-auditor-that-remembers-your-bills-with-hindsight-a9g (copy in `ARTICLE.md`)
- [x] **Social media post** — published on LinkedIn: https://www.linkedin.com/feed/update/urn:li:activity:7539935096016060416/ (first comment has article URL and the Hindsight repo link; copy in `SOCIAL_POST.md`)
- [x] **Reddit link post** — https://www.reddit.com/r/LLMDevs/comments/1yogyra/i_built_a_hospital_bill_auditor_that_remembers/ (r/LLMDevs, flair: Discussion)
- [x] **Article images** — `architecture.png` (architecture diagram), `screenshots/app.png` (live sign-in screen), `screenshots/ai-audit-memory.png` (AI Audit with Memory result, saved to Hindsight) and `screenshots/memory-panel.png` (Memory Panel with 14 stored memories). All are embedded in the DEV article and `ARTICLE.md`.
- [ ] **Video content deliverable** — add the published link from every team member here.
- [x] **Explanation of how Hindsight memory is used** — `README.md` ("Hindsight Integration") and `ARTICLE.md` ("Where Hindsight fits in the stack").

## Memory proof (25% judging)

- Per-user bank: each signed-in Google user has a private Hindsight bank (`billguard-user-<id>`).
- With vs Without Memory: AI Audit has two modes, and the UI shows which mode gave the answer.
- Memory Panel: shows every stored memory and the count, so memory is visible.
- Learning over time: run Bill Scan "Load sample bill", save it, then run a second bill in With Memory mode. The answer recalls the first bill's hospital, flags and disputed fees.
