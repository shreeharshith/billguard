# BillGuard Agent — AI Hospital Bill Auditor with Hindsight Memory

An AI-powered hospital bill auditor that uses Hindsight (Vectorize) memory to remember every patient's bill history across interactions. Without memory, the agent gives generic audit advice. With memory, it knows the patient's past bills, hospital patterns, and what was resolved before.

## How It Works

1. **Retain**: When a patient reports a bill issue, the agent stores it in Hindsight memory.
2. **Recall**: When a patient returns, the agent recalls their past bills, flags, and resolutions.
3. **Reflect**: The agent uses stored memories to generate personalized, context-aware audit advice.

## Stack

- **Frontend**: `index.html` (one file, HTML + CSS + JS)
- **Server**: `server.js` (Bun) — Hindsight API integration + Groq LLM baseline
- **Memory**: Hindsight Cloud (Vectorize) — persistent agent memory
- **LLM**: Groq (free tier) — for "without memory" baseline comparison
- **Hosting**: Render (serves the site and the API from one URL)

## Quick Start

```bash
bun install
bun server.js
```

Open `http://127.0.0.1:3000`.

## Environment Variables

| Variable | Description |
| --- | --- |
| `HINDSIGHT_URL` | Hindsight API base URL (default: https://api.hindsight.vectorize.io) |
| `HINDSIGHT_API_KEY` | Your Hindsight API key from https://ui.hindsight.vectorize.io |
| `GROQ_API_KEY` | Your Groq API key from https://console.groq.com/keys |
| `GROQ_MODEL` | Groq model to use (default: openai/gpt-oss-120b) |
| `GOOGLE_CLIENT_ID` | Google OAuth 2.0 Web client ID for "Sign in with Google" |
| `SESSION_SECRET` | Long random text used to sign login session cookies |
| `PORT` | Server port (default: 3000) |

## Google Sign-In (Gmail)

The login page uses Google Identity Services. Only verified Google accounts can sign in. The server checks the Google ID token signature, issuer, audience and expiry before it creates a signed, HttpOnly session cookie.

Setup:

1. Open https://console.cloud.google.com/apis/credentials and create (or pick) a project.
2. If asked, configure the OAuth consent screen (External, app name BillGuard, your email).
3. Click **Create credentials** → **OAuth client ID** → **Web application**.
4. Under **Authorized JavaScript origins** add `https://billguard-2.onrender.com` and `http://localhost:3000`.
5. Copy the client ID (it ends with `.apps.googleusercontent.com`).
6. In Render: service → **Environment** → add `GOOGLE_CLIENT_ID` and `SESSION_SECRET` (any long random text), then save.

API endpoints `/api/retain`, `/api/recall`, `/api/reflect`, `/api/bank` and `/api/baseline` need a signed-in session. Price and health endpoints stay public.

## API Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/auth/config` | Public Google client ID for the login button |
| POST | `/api/auth/google` | Verify a Google ID token and set the session cookie |
| GET | `/api/auth/me` | Current signed-in user |
| POST | `/api/auth/logout` | Clear the session cookie |
| POST | `/api/retain` | Store a bill audit memory in Hindsight |
| POST | `/api/recall` | Search memories by query |
| POST | `/api/reflect` | Get AI audit advice based on stored memories |
| GET | `/api/bank` | Get bank info and memory list |
| POST | `/api/baseline` | Get "without memory" LLM response (Groq) |
| GET | `/api/medicines?q=` | Search the bundled NPPA ceiling price list (all 915 scheduled formulations) |
| GET | `/api/medicine-price?q=` | Live NPPA Pharma Sahi Daam lookup: brand MRP per pack and per unit, plus ceiling price |
| GET | `/api/health` | Health check |

## Official Medicine Prices (NPPA)

Medicine prices in Bill Scan come from the Government of India National Pharmaceutical Pricing Authority (NPPA):

- `nppa-ceiling-prices.json` holds the official ceiling prices of all **915 scheduled formulations** under DPCO 2013 (S.O. 1575(E) and other orders, 2026), from NPPA Pharma Sahi Daam.
- `GET /api/medicine-price?q=` looks up live brand-wise MRP (pack MRP and MRP per unit) and ceiling prices on the official [Pharma Sahi Daam](https://nppaipdms.gov.in/NPPA/PharmaSahiDaam/searchMedicine) service.
- In Bill Scan, type a medicine name and click **Find official NPPA price (MRP)**. Tap a result to fill the MRP field.
- Refresh the bundled list with `bun scripts/fetch-nppa-prices.mjs`.
- Sources: [Pharma Sahi Daam](https://nppaipdms.gov.in/NPPA/PharmaSahiDaam/searchMedicine) and [NPPA ceiling price orders](https://nppa.gov.in/2026e).

## Demo Flow

1. **Without Memory**: Open AI Audit, click **Load sample bill**, pick **Without Memory**, click **Run AI Audit** → generic audit advice.
2. **With Memory**: Pick **With Memory**, click **Run AI Audit** → the bill is saved to Hindsight and the advice uses past memories.
3. **Memory Panel**: Open **Memory** to see the memory bank and count grow as bill audits accumulate.
4. **Ask Your Memory**: Ask "What do you remember about my past bills?" → answer built from Hindsight memory.
5. **Bill Scan**: Add bill items, see overcharge flags, and click **Save this bill to memory**.
6. **Scan a bill photo**: In **Scan**, tap **Open camera** (or **Choose a photo of the bill**) and take a photo of the bill. BillGuard reads the text from the photo, finds medicine charges and other extra charges, and shows a bill summary: total, medicine cost, other charges, and any medicine charged above MRP.

## Memory Bank Per User

Each signed-in Google account gets its own Hindsight bank, named `billguard-user-<google id>`. The server builds the bank ID from the signed session, so one user can never read or write another user's bills. One user's bill history stays private and grows across visits.

## Band AI Desktop

This project uses Band AI desktop (https://www.band.ai) during the demo and testing flow. Band AI hosts the project room where teammates and the BillGuard agent talk, and the demo runs through it alongside the live site. See `SUBMISSION.md` for the Band AI evidence checklist.

## Demo Video

The full demo script is in `DEMO_SCRIPT.md`. It shows the problem, Bill Scan, the "Without Memory" baseline, the "With Memory" answer, the Memory Panel, and the second-bill example that proves memory improves advice over time.

Demo video link: **add the public YouTube or Drive link here**

## Submission Content

- `ARTICLE.md` — article about the project
- `SOCIAL_POST.md` — social media post
- `DEMO_SCRIPT.md` — demo video script
- `SUBMISSION.md` — full requirement checklist and links
- Live demo: https://billguard-2.onrender.com

## Hindsight Integration

This project uses Hindsight's three core operations:
- **Retain**: Stores patient bill audits with fact extraction
- **Recall**: Searches relevant memories by natural language query
- **Reflect**: Generates context-aware audit advice using stored memories

## Promo Code

Use promo code `MEMHACK1218` for $50 free credits on Hindsight Cloud. Get it from https://ui.hindsight.vectorize.io after registration.

## Business Case

Hospital bill auditing is a real business problem. Patients get overcharged, don't know how to dispute. An agent that remembers a patient's past bills, flags, and resolutions gets smarter with each interaction. Would someone pay $50/month? Yes — patients and families dealing with medical bills would pay for an agent that knows their history and catches patterns they can't see themselves.