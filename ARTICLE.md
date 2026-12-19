# I built a hospital bill auditor that remembers your bills with Hindsight

Hospital bills are hard to read. In India, patients often pay above the printed MRP for medicines, get billed for more room days than they stayed, or see the same test listed twice. Most people do not know what to check, and they do not want to explain their whole story again every time they ask for help.

BillGuard is a live web app that checks a hospital bill, explains each suspected overcharge in simple words, gives the right government helpline, and remembers your bill history with [Hindsight](https://github.com/vectorize-io/hindsight).

Live demo: https://billguard-2.onrender.com
Code: https://github.com/shreeharshith/billguard

## What BillGuard does

1. **Bill Scan**: enter each bill item with quantity, rate and MRP. BillGuard flags charges above MRP, room days higher than the actual stay, duplicate entries, and vague "service" or "admin" fees. It shows how much looks wrongly charged and how much is worth asking about.
2. **AI Audit (With Memory / Without Memory)**: paste a bill and compare two answers. Without memory, the agent gives general advice from the bill alone. With memory, the agent saves the bill to Hindsight and answers with the patient's past bills, hospitals and problems in mind.
3. **Memory Panel**: shows every memory stored in the Hindsight bank, so the memory is visible and not hidden.
4. **Ask Your Memory**: ask questions like "What do you remember about my past bills?" and get an answer built from Hindsight memory.
5. **Helpline and Insurance**: one-tap official numbers (National Consumer Helpline 1915, NPPA Pharma Sahyog 1800-111-255, Ayushman Bharat 14555) and a simple guide to what health insurance usually covers.

## Where Hindsight fits in the stack

![BillGuard architecture: browser, Bun server, Hindsight Cloud, Groq and Render](architecture.png)

The server is a small Bun app. Every memory call goes to Hindsight Cloud over HTTPS. The first design decision was to make the bank ID come from the signed-in Google user, not from the browser.

```js
function bankFor(sub) {
  return "billguard-user-" + String(sub || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
}
```

That one function is the privacy boundary. `handleRetain`, `handleRecall`, `handleReflect` and `handleBankInfo` all call `bankFor(session.sub)`. The client never sends a bank name. If two patients sign in, they get two banks, and neither can read the other's bills.

Retaining a bill looks like this:

```js
async function handleRetain(req, session) {
  const body = await req.json().catch(() => null);
  if (!body || !body.text) return json({ error: "text required" }, 400);
  const bankId = bankFor(session.sub);

  await hindsightRequest("POST", `/default/banks/${bankId}`);

  const result = await hindsightRequest("POST", `/default/banks/${bankId}/memories`, {
    items: [{ content: body.text, context: body.context || "Hospital bill audit", timestamp: nowIso() }]
  });

  const list = await hindsightRequest("GET", `/default/banks/${bankId}/memories/list?limit=50`);
  return json({ ok: true, totalMemories: list.data?.total || 0 });
}
```

Reflect is the call that makes the answer feel personal. It takes the current bill as the query and returns text built from stored facts:

```js
const result = await hindsightRequest("POST", `/default/banks/${bankId}/reflect`, {
  query: body.query,
  budget: "mid",
  includeFacts: true
});
```

A Groq model (`openai/gpt-oss-120b`) produces the "Without Memory" baseline, so the two modes are a fair comparison on the same input.

## Before and after

**Without memory**: "Check whether the room charge and medicine price are correct. Ask the hospital for an itemised bill."

**With memory** (second bill, same patient): "Your last bill from City Hospital had Paracetamol charged above MRP and 3 room days for a 3-day stay. This new bill also has a 2,500 advice fee, and your earlier bill had a similar fee that you disputed. Ask for the break-up before you pay."

The difference is the memory. The more bills a patient audits, the more context BillGuard has. Hindsight stores the facts; Reflect turns them into advice. The [Hindsight docs](https://hindsight.vectorize.io/) cover retain, recall and reflect in more detail, and [Vectorize's agent memory page](https://vectorize.io/what-is-agent-memory) explains why this matters for agents.

## What I learned

- **Keep the memory visible.** A hidden memory store feels like magic and magic is hard to trust. The Memory Panel lists every stored memory and the count, so a user can see what the agent knows.
- **Separate the baseline from the memory path.** Running Groq for "Without Memory" and Hindsight Reflect for "With Memory" on the same input makes the comparison honest. It also makes latency visible, which matters on a free hosting tier.
- **Per-user banks are worth the extra code.** Sharing one bank would have been simpler, but it would have leaked one patient's bills to another. Building `bankFor(sub)` from the verified Google ID token removed that risk.
- **Latency is the real UX.** Reflect can take 30 to 80 seconds on a cold instance. The UI shows a spinner and a badge ("Saved to Hindsight") so the user knows something real happened.

## Limitations

BillGuard is not a legal or medical tool. It flags likely overcharges using MRP and simple rules, but the final call belongs to the patient and the hospital. The medicine price list is a bundled snapshot of NPPA ceiling prices, and live lookups depend on the official Pharma Sahi Daam service being reachable. The app also assumes the user can sign in with Google.

## Tech stack

- Frontend: one `index.html` file (HTML, CSS, vanilla JS)
- Server: Bun (`server.js`) serving the page and the memory API
- Memory: [Hindsight](https://github.com/vectorize-io/hindsight) Cloud (Vectorize)
- Baseline LLM: Groq (`openai/gpt-oss-120b`)
- Hosting: Render

## Try it

![BillGuard sign-in screen on the live site](screenshots/app.png)

![AI Audit with Memory: the sample City Hospital bill is saved to Hindsight and audited](screenshots/ai-audit-memory.png)

![Memory Panel: 14 stored memories in the private per-user Hindsight bank](screenshots/memory-panel.png)

1. Open https://billguard-2.onrender.com and sign in with your Google (Gmail) account.
2. Open **AI Audit**, click **Load sample bill**, run it in **Without Memory** mode.
3. Switch to **With Memory** and run it again. The bill is saved to Hindsight.
4. Open **Memory** to see the stored memories. Ask a follow-up in **Ask Your Memory**.

If you want to read the code, start with `server.js` (`bankFor`, `handleRetain`, `handleReflect`) and `index.html` (the With Memory toggle and the Memory Panel).
