# HackwithHyderabad 4.0 — Submission Checklist

Project: BillGuard, an AI hospital bill auditor that remembers your bills.

## Required technology

- [x] **Hindsight (Vectorize)** — used for all memory: retain, recall and reflect. See `server.js` (`handleRetain`, `handleRecall`, `handleReflect`) and `index.html` (With Memory mode, Memory Panel, Ask Your Memory).
- [ ] **Band AI desktop** (https://www.band.ai) — add a screenshot of your Band AI room here and say how the team used it.
  - Screenshot: `band-ai-screenshot.png` (add the file to the repo root)
  - How it was used: add two lines here about the Band AI room, the agent, and the demo.

## Submission requirements

- [x] **GitHub repository with clean, documented code** — https://github.com/shreeharshith/billguard
- [ ] **Demo video showing the agent in action** — record using `DEMO_SCRIPT.md`, upload it, and add the link here:
  - Video link: TO_BE_ADDED
- [x] **Live project demo** — https://billguard-2.onrender.com
- [x] **Article** — `ARTICLE.md` (every team member must publish their own copy)
- [x] **Social media post** — `SOCIAL_POST.md` (every team member must publish their own post)
- [ ] **Video content deliverable** — add the published link from every team member here.
- [x] **Explanation of how Hindsight memory is used** — `README.md` ("Hindsight Integration") and `ARTICLE.md` ("How Hindsight memory is used").

## Memory proof (25% judging)

- Per-user bank: each signed-in Google user has a private Hindsight bank (`billguard-user-<id>`).
- With vs Without Memory: AI Audit has two modes, and the UI shows which mode gave the answer.
- Memory Panel: shows every stored memory and the count, so memory is visible.
- Learning over time: run Bill Scan "Load sample bill", save it, then run a second bill in With Memory mode. The answer recalls the first bill's hospital, flags and disputed fees.
