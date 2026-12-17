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
| `PORT` | Server port (default: 3000) |

## API Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/api/retain` | Store a bill audit memory in Hindsight |
| POST | `/api/recall` | Search memories by query |
| POST | `/api/reflect` | Get AI audit advice based on stored memories |
| GET | `/api/bank` | Get bank info and memory list |
| POST | `/api/baseline` | Get "without memory" LLM response (Groq) |
| GET | `/api/health` | Health check |

## Demo Flow

1. **Without Memory**: Toggle to "Without Memory" mode, ask about a bill issue → generic audit advice.
2. **With Memory**: Toggle to "With Memory" mode, report the same issue → personalized advice using patient's billing history.
3. **Memory Panel**: Watch the memory bank grow as bill audits accumulate.
4. **Before/After**: Show the same query with and without memory to demonstrate the difference.

## Hindsight Integration

This project uses Hindsight's three core operations:
- **Retain**: Stores patient bill audits with fact extraction
- **Recall**: Searches relevant memories by natural language query
- **Reflect**: Generates context-aware audit advice using stored memories

## Promo Code

Use promo code `MEMHACK1218` for $50 free credits on Hindsight Cloud. Get it from https://ui.hindsight.vectorize.io after registration.

## Business Case

Hospital bill auditing is a real business problem. Patients get overcharged, don't know how to dispute. An agent that remembers a patient's past bills, flags, and resolutions gets smarter with each interaction. Would someone pay $50/month? Yes — patients and families dealing with medical bills would pay for an agent that knows their history and catches patterns they can't see themselves.