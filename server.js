/* =========================================================================
   BillGuard Agent — Bun server with Hindsight memory integration
   -------------------------------------------------------------------------
   - AI-powered hospital bill auditor that learns from past bills
   - Uses Hindsight (Vectorize) for persistent patient memory
   - Uses Groq LLM for "without memory" baseline comparison
   - API: retain, recall, reflect, bank management, baseline
   - Serves index.html at /
   ========================================================================= */
const PORT = Number(process.env.PORT) > 0 ? Number(process.env.PORT) : 3000;
const HOST = process.env.HOST || (process.env.RENDER ? "0.0.0.0" : "127.0.0.1");

/* Env values pasted into hosting dashboards often carry spaces, quotes or line breaks. Clean them. */
function cleanEnv(v){ return (v || "").trim().replace(/^[\"']+|[\"']+$/g, "").replace(/[\r\n\t ]+/g, ""); }

const HINDSIGHT_URL = process.env.HINDSIGHT_URL || "https://api.hindsight.vectorize.io";
const HINDSIGHT_API_KEY = cleanEnv(process.env.HINDSIGHT_API_KEY) || "";
const GROQ_API_KEY = cleanEnv(process.env.GROQ_API_KEY) || "";
const GROQ_MODEL = cleanEnv(process.env.GROQ_MODEL) || "openai/gpt-oss-120b";
const GOOGLE_CLIENT_ID = cleanEnv(process.env.GOOGLE_CLIENT_ID || process.env.GOOGLE_OAUTH_CLIENT_ID || "");
let SESSION_SECRET = cleanEnv(process.env.SESSION_SECRET || "");
if (!SESSION_SECRET){
  SESSION_SECRET = [...crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, "0")).join("");
  console.warn("SESSION_SECRET is not set. Using a random secret for this run; users must sign in again after a restart.");
}
const SESSION_COOKIE = "bg_session";
const SESSION_DAYS = 7;
const PROTECTED_ROUTES = new Set(["/api/retain", "/api/recall", "/api/reflect", "/api/bank", "/api/baseline", "/api/scan-bill"]);

const INDEX_FILE = new URL("./index.html", import.meta.url);
const PRIVACY_FILE = new URL("./PRIVACY.md", import.meta.url);
const PRICES_FILE = new URL("./nppa-ceiling-prices.json", import.meta.url);
const LOGO_FILE = new URL("./logo.svg", import.meta.url);

/* Render PRIVACY.md as a small public HTML page at /privacy (used for Google OAuth branding). */
function privacyHtml(md){
  const lines = String(md || "").replace(/\r/g, "").split("\n");
  let body = "";
  let inList = false;
  for (const line of lines){
    const t = line.trim();
    if (!t){ if (inList){ body += "</ul>"; inList = false; } continue; }
    if (t.startsWith("- ")){ if (!inList){ body += "<ul>"; inList = true; } body += "<li>" + esc(t.slice(2)) + "</li>"; continue; }
    if (inList){ body += "</ul>"; inList = false; }
    if (t.startsWith("## ")) body += "<h2>" + esc(t.slice(3)) + "</h2>";
    else if (t.startsWith("# ")) body += "<h1>" + esc(t.slice(2)) + "</h1>";
    else body += "<p>" + esc(t) + "</p>";
  }
  if (inList) body += "</ul>";
  return "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>BillGuard Privacy Policy</title><style>body{font-family:system-ui,-apple-system,'Segoe UI',sans-serif;max-width:760px;margin:40px auto;padding:0 20px;line-height:1.6;color:#1b2430;background:#f6f8fb}h1{font-size:28px}h2{font-size:19px;margin-top:28px}a{color:#0b6bcb}</style></head><body>" + body + "<p><a href=\"/\">Back to BillGuard</a></p></body></html>";
}

/* ---------- Official NPPA medicine prices ---------- */
/* Ceiling prices of all scheduled formulations (DPCO 2013) come from the
   Government of India Pharma Sahi Daam service. Refresh the JSON file with:
   bun scripts/fetch-nppa-prices.mjs */
let NPPA_PRICES = { count: 0, medicines: [], source: "", sourceUrl: "", orderUrl: "", downloadedAt: "" };
try {
  NPPA_PRICES = await Bun.file(PRICES_FILE).json();
} catch (e) {
  console.error("Could not load nppa-ceiling-prices.json:", e && e.message);
}
const NPPA_LIVE_BASE = "https://nppaipdms.gov.in/NPPA/rest/";
const NPPA_PORTAL = "https://nppaipdms.gov.in/NPPA/PharmaSahiDaam/searchMedicine";
const priceCache = new Map();
const PRICE_CACHE_MS = 10 * 60 * 1000;

/* ---------- Hindsight API base ---------- */
const HINDSIGHT_BASE = HINDSIGHT_URL.replace(/\/+$/, "") + "/v1";

/* ---------- Small helpers ---------- */
function nowIso(){ return new Date().toISOString(); }
function json(data, status, extraHeaders){
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: corsHeaders(Object.assign({ "Content-Type": "application/json; charset=utf-8" }, extraHeaders || {}))
  });
}
function corsHeaders(extra){
  return Object.assign({
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization"
  }, extra || {});
}
function esc(v){
  return String(v == null ? "" : v)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#039;");
}

/* ---------- Google sign-in and signed session cookies ---------- */
async function googleKeys(){
  const res = await fetch("https://www.googleapis.com/oauth2/v3/certs", { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error("Could not fetch Google signing keys");
  const data = await res.json();
  if (!data || !Array.isArray(data.keys)) throw new Error("Bad Google signing keys response");
  return data.keys;
}
async function verifyGoogleIdToken(credential){
  if (!GOOGLE_CLIENT_ID) throw new Error("Google sign-in is not configured yet (GOOGLE_CLIENT_ID is missing)");
  const parts = String(credential || "").split(".");
  if (parts.length !== 3) throw new Error("Invalid Google token");
  let header, payload;
  try {
    header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    throw new Error("Invalid Google token");
  }
  if (header.alg !== "RS256") throw new Error("Unexpected token algorithm");
  const keys = await googleKeys();
  const jwk = keys.find(k => k.kid === header.kid);
  if (!jwk) throw new Error("Google signing key not found");
  const key = await crypto.subtle.importKey(
    "jwk",
    { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: jwk.alg || "RS256", ext: true },
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"]
  );
  const valid = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    key,
    Buffer.from(parts[2], "base64url"),
    new TextEncoder().encode(parts[0] + "." + parts[1])
  );
  if (!valid) throw new Error("Google token signature is invalid");
  const now = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== "number" || payload.exp <= now) throw new Error("Google token expired");
  const iss = payload.iss;
  if (iss !== "https://accounts.google.com" && iss !== "accounts.google.com") throw new Error("Unexpected token issuer");
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!aud.includes(GOOGLE_CLIENT_ID)) throw new Error("This Google token was not issued for BillGuard");
  if (!(payload.email_verified === true || payload.email_verified === "true")) throw new Error("Google email is not verified");
  if (!payload.email || !payload.sub) throw new Error("Google account has no email");
  return {
    sub: String(payload.sub),
    email: String(payload.email),
    name: String(payload.name || String(payload.email).split("@")[0]),
    picture: String(payload.picture || "")
  };
}
async function sessionSign(data){
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(SESSION_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
  return Buffer.from(sig).toString("base64url");
}
async function createSessionCookie(user){
  const payload = Buffer.from(JSON.stringify({
    sub: user.sub, email: user.email, name: user.name, picture: user.picture,
    exp: Date.now() + SESSION_DAYS * 86400000
  })).toString("base64url");
  const token = payload + "." + await sessionSign(payload);
  return SESSION_COOKIE + "=" + token + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" + (SESSION_DAYS * 86400);
}
async function readSession(req){
  const cookie = req.headers.get("cookie") || "";
  const m = cookie.match(new RegExp("(?:^|;\\s*)" + SESSION_COOKIE + "=([^;]+)"));
  if (!m) return null;
  const raw = m[1];
  const dot = raw.lastIndexOf(".");
  if (dot < 1) return null;
  const payload = raw.slice(0, dot), sig = raw.slice(dot + 1);
  const expect = await sessionSign(payload);
  if (sig.length !== expect.length) return null;
  let diff = 0;
  for (let i = 0; i < sig.length; i++) diff |= sig.charCodeAt(i) ^ expect.charCodeAt(i);
  if (diff !== 0) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!data || !data.sub || !data.exp || data.exp < Date.now()) return null;
    return { sub: data.sub, email: data.email, name: data.name, picture: data.picture };
  } catch {
    return null;
  }
}
function isHttps(req){
  return (req.headers.get("x-forwarded-proto") || "") === "https" || new URL(req.url).protocol === "https:";
}
/* Each signed-in Google account gets its own Hindsight bank, so one user never sees another user's bills. */
function bankFor(sub){
  return "billguard-user-" + String(sub || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
}
async function handleAuthConfig(){
  return json({ ok: true, googleClientId: GOOGLE_CLIENT_ID, googleEnabled: !!GOOGLE_CLIENT_ID });
}
async function handleAuthGoogle(req){
  const body = await req.json().catch(() => null);
  if (!body || !body.credential) return json({ error: "Google credential required" }, 400);
  let user;
  try {
    user = await verifyGoogleIdToken(body.credential);
  } catch (e) {
    console.error("[auth/google]", e && e.message);
    return json({ error: "Google sign-in failed: " + (e && e.message ? e.message : "invalid token") }, 401);
  }
  const cookie = await createSessionCookie(user) + (isHttps(req) ? "; Secure" : "");
  return json({ ok: true, user, bankId: bankFor(user.sub) }, 200, { "Set-Cookie": cookie });
}
async function handleAuthMe(req){
  const user = await readSession(req);
  if (!user) return json({ error: "Not signed in" }, 401);
  return json({ ok: true, user, bankId: bankFor(user.sub) });
}
async function handleAuthLogout(req){
  const cookie = SESSION_COOKIE + "=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0" + (isHttps(req) ? "; Secure" : "");
  return json({ ok: true }, 200, { "Set-Cookie": cookie });
}

/* ---------- Groq LLM (for "without memory" baseline) ---------- */
async function callGroq(systemPrompt, userMessage){
  if (!GROQ_API_KEY) return "Groq API key not configured. Set GROQ_API_KEY.";
  try {
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Authorization": "Bearer " + GROQ_API_KEY,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: GROQ_MODEL,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userMessage }
        ],
        temperature: 0.7,
        max_tokens: 500
      })
    });
    if (!res.ok){
      const detail = await res.text().catch(() => "");
      return "Groq error " + res.status + ": " + detail.slice(0, 200);
    }
    const data = await res.json();
    return data.choices?.[0]?.message?.content || "No response from Groq.";
  } catch (e) {
    return "Could not reach Groq: " + (e && e.message);
  }
}

/* ---------- Hindsight direct API helpers ---------- */
async function hindsightRequest(method, path, body = null){
  const url = HINDSIGHT_BASE + path;
  const headers = {
    "Authorization": "Bearer " + HINDSIGHT_API_KEY,
    "Content-Type": "application/json"
  };
  const init = { method, headers };
  if (body !== null) {
    init.body = JSON.stringify(body);
  }
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data, statusText: res.statusText };
}

/* ---------- Route handlers ---------- */
async function handleRetain(req, session){
  const body = await req.json().catch(() => null);
  if (!body || !body.text) return json({ error: "text required" }, 400);
  const bankId = bankFor(session.sub);

  // Ensure bank exists
  await hindsightRequest("POST", `/default/banks/${bankId}`);

  // Retain memory
  const result = await hindsightRequest("POST", `/default/banks/${bankId}/memories`, {
    items: [{ content: body.text, context: body.context || "Hospital bill audit", timestamp: nowIso() }]
  });
  if (!result.ok) {
    console.error("[retain] Hindsight error:", result.data);
    return json({ error: "Failed to retain memory: " + (result.data?.detail || "Unknown error") }, 500);
  }

  // List memories to get count
  const list = await hindsightRequest("GET", `/default/banks/${bankId}/memories/list?limit=50`);
  const total = (list.data?.total || 0);

  return json({
    ok: true,
    retained: "Memory recorded: " + body.text.substring(0, 80) + (body.text.length > 80 ? "..." : ""),
    totalMemories: total,
    memoryId: result.data?.results?.[0]?.id || null
  });
}

async function handleRecall(req, session){
  const body = await req.json().catch(() => null);
  if (!body || !body.query) return json({ error: "query required" }, 400);
  const bankId = bankFor(session.sub);

  const result = await hindsightRequest("POST", `/default/banks/${bankId}/memories/recall`, {
    query: body.query,
    budget: "mid",
    maxTokens: 4096
  });
  if (!result.ok) {
    console.error("[recall] Hindsight error:", result.data);
    return json({ error: "Failed to recall: " + (result.data?.detail || "Unknown error") }, 500);
  }

  return json({
    ok: true,
    results: result.data?.results || [],
    total: (result.data?.results || []).length
  });
}

async function handleReflect(req, session){
  const body = await req.json().catch(() => null);
  if (!body || !body.query) return json({ error: "query required" }, 400);
  const bankId = bankFor(session.sub);

  const result = await hindsightRequest("POST", `/default/banks/${bankId}/reflect`, {
    query: body.query,
    budget: "mid",
    includeFacts: true
  });
  if (!result.ok) {
    console.error("[reflect] Hindsight error:", result.data);
    return json({ error: "Failed to reflect: " + (result.data?.detail || "Unknown error") }, 500);
  }

  return json({
    ok: true,
    response: result.data?.text || "I don't have enough information to answer that.",
    facts: result.data?.based_on || [],
    trace: result.data?.trace || null
  });
}

async function handleBankInfo(req, session){
  const bankId = bankFor(session.sub);

  // Ensure bank exists
  await hindsightRequest("POST", `/default/banks/${bankId}`);

  const list = await hindsightRequest("GET", `/default/banks/${bankId}/memories/list?limit=100`);

  const memories = (list.data?.items || []).map(m => ({
    id: m.id,
    text: m.text,
    label: m.label || m.id.substring(0, 8),
    factType: m.fact_type,
    state: m.state,
    createdAt: m.date || m.mentioned_at || m.created_at || null,
    tags: m.tags || []
  }));

  return json({
    bankId: bankId,
    bankName: bankId,
    totalMemories: list.data?.total || 0,
    memories: memories
  });
}

async function handleBaseline(req){
  const body = await req.json().catch(() => null);
  if (!body || !body.query) return json({ error: "query required" }, 400);
  const systemPrompt = "You are a hospital bill auditor. Review the patient's bill and flag potential overcharges, duplicate charges, and discrepancies. Be helpful and professional.";
  const response = await callGroq(systemPrompt, body.query);
  return json({ ok: true, response, mode: "without-memory" });
}

/* ---------- Bill photo scan: read charges from bill text (from camera OCR or typed) ---------- */
const MED_RE = /(\b\d+(?:\.\d+)?\s?(?:mg|ml|mcg|gm|iu|units?)\b|tablet|tabs?\b|caps?\b|capsule|syrup|injection|\binj\b|\bdrip\b|vial|ampoule|ointment|drops?\b|paracetamol|dolo|azithro|amoxic|amoxicillin|pantop|ceftri|saline|ibuprofen|aspirin|metformin|insulin|antibiotic|medicine|drug|\bors\b|vitamin|\biv\b)/i;
const SKIP_RE = /^(grand\s+total|sub\s*-?\s*total|total|net\s+amount|amount\s+payable|balance|discount|advance|deposit|bill\s*(no|number|date)|date|uhid|ip\s*no|op\s*no|patient|name|age|sex|address|phone|mobile|thank|hospital\s+bill|tax|gst)\b/i;
function toNum(v){ const n = Number(String(v == null ? "" : v).replace(/[₹,\s]/g, "")); return isFinite(n) ? n : 0; }

/* Rule-based reader. Used when Groq is not configured or the answer is not clean JSON. */
function parseBillRules(text){
  const lines = String(text || "").replace(/\r/g, "\n").split(/\n+|(?<=[.;])\s+/).map(l => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const items = [];
  let hospital = "", days = 0;
  for (const line of lines){
    if (!hospital){
      const h = line.match(/([A-Za-z][A-Za-z .&'()-]{2,60}?(?:hospital|clinic|medical|nursing home|health ?care|institute|diagnostics?))/i);
      if (h) hospital = h[1].replace(/[^A-Za-z0-9 .&'()-]/g, "").trim();
    }
    if (!days){
      const d = line.match(/(?:stay|admitted|admission)[^0-9]{0,20}(\d{1,3})\s*days?/i) || line.match(/(\d{1,3})\s*days?\s*(?:of\s*)?stay/i);
      if (d) days = Number(d[1]) || 0;
    }
    if (SKIP_RE.test(line)) continue;
    if (!/[0-9]/.test(line)) continue;
    let name = "", qty = 0, rate = 0;
    // A: "Room charge: 3 days x ₹5,000" / "Paracetamol 500mg: 10 units x ₹100"
    const a = line.match(/^(.+?)[\s:\-–]+(?:qty\s*)?(\d+(?:\.\d+)?)\s*(?:units?|tabs?|tablets?|caps?|capsules?|days?|nos?|pcs?|vials?|bottles?|doses?|strips?)?\s*[x×*@]\s*(?:₹|rs\.?|inr)?\s*([0-9][0-9,]*(?:\.[0-9]+)?)/i);
    if (a){ name = a[1]; qty = toNum(a[2]); rate = toNum(a[3]); }
    // B: "Paracetamol 500mg qty 10 rate 100"
    if (!a && /\b(qty|quantity)\b/i.test(line) && /\b(rate|price|amount|cost)\b/i.test(line)){
      const qm = line.match(/\b(?:qty|quantity)\b\s*[:=]?\s*(\d+(?:\.\d+)?)/i);
      const rm = line.match(/\b(?:rate|price|amount|cost)\b\s*[:=]?\s*(?:₹|rs\.?|inr)?\s*([0-9][0-9,]*(?:\.[0-9]+)?)/i);
      const firstKw = line.search(/\b(qty|quantity|rate|price|amount|cost)\b/i);
      if (qm && rm && firstKw > 1){ qty = toNum(qm[1]); rate = toNum(rm[1]); name = line.slice(0, firstKw); }
    }
    // C: "Registration fee ₹500" (one unit)
    if (!a && !rate){
      const c = line.match(/^([A-Za-z][A-Za-z0-9 ./%()+-]{2,60}?)[\s:–-]+(?:₹|rs\.?|inr)\s*([0-9][0-9,]*(?:\.[0-9]+)?)/i);
      if (c){ name = c[1]; qty = 1; rate = toNum(c[2]); }
    }
    if (!name || !(rate > 0)) continue;
    name = name.replace(/^[\d.)\-–\s]+/, "").replace(/[:\-–,\s]+$/, "").trim();
    if (name.length < 2 || name.length > 80) continue;
    if (/\b(total|subtotal|balance|payable|discount|advance|deposit)\b/i.test(name)) continue;
    const mm = line.match(/\bmrp\b\s*(?:is|of|:)?\s*(?:₹|rs\.?|inr)?\s*([0-9][0-9,]*(?:\.[0-9]+)?)/i);
    const mrp = mm ? toNum(mm[1]) : 0;
    if (!(qty > 0)) qty = 1;
    const kind = (mrp > 0 || MED_RE.test(name)) ? "medicine" : "other";
    items.push({ name: name.slice(0, 80), kind, qty, rate, mrp: kind === "medicine" ? mrp : 0 });
    if (items.length >= 60) break;
  }
  return { hospital, days, items };
}

function scanTotals(items){
  let total = 0, medicines = 0, other = 0;
  for (const it of items){ const amt = it.qty * it.rate; total += amt; if (it.kind === "medicine") medicines += amt; else other += amt; }
  return { total: Math.round(total), medicines: Math.round(medicines), other: Math.round(other) };
}

function cleanScanItems(list){
  const out = [];
  for (const raw of Array.isArray(list) ? list : []){
    if (!raw || typeof raw !== "object") continue;
    let name = String(raw.name || raw.item || "").replace(/\s+/g, " ").trim();
    if (name.length < 2 || SKIP_RE.test(name)) continue;
    name = name.slice(0, 80);
    let qty = toNum(raw.qty != null ? raw.qty : raw.quantity);
    if (!(qty > 0)) qty = 1;
    const rate = toNum(raw.rate != null ? raw.rate : (raw.price != null ? raw.price : (raw.amount != null ? raw.amount : raw.unitPrice)));
    if (!(rate > 0)) continue;
    const mrp = Math.max(0, toNum(raw.mrp));
    const kind = (String(raw.kind || "").toLowerCase() === "medicine" || mrp > 0 || MED_RE.test(name)) ? "medicine" : "other";
    out.push({ name, kind, qty: Math.round(qty * 100) / 100, rate, mrp: kind === "medicine" ? mrp : 0 });
    if (out.length >= 60) break;
  }
  return out;
}

function billSummaryText(parsed){
  const t = scanTotals(parsed.items);
  const inr = n => "₹" + Math.round(n).toLocaleString("en-IN");
  const parts = [];
  parts.push((parsed.hospital ? parsed.hospital + " bill" : "Bill") + " total is " + inr(t.total) + " for " + parsed.items.length + " charge" + (parsed.items.length === 1 ? "" : "s") + ".");
  parts.push("Medicines cost " + inr(t.medicines) + ". Other charges cost " + inr(t.other) + ".");
  const over = parsed.items.filter(it => it.mrp > 0 && it.rate > it.mrp);
  if (over.length){
    parts.push("Medicines charged above the printed MRP: " + over.map(it => it.name + " at " + inr(it.rate) + " vs MRP " + inr(it.mrp) + " (extra " + inr((it.rate - it.mrp) * it.qty) + ")").join("; ") + ".");
  } else if (parsed.items.some(it => it.kind === "medicine")){
    parts.push("No medicine is charged above its printed MRP.");
  }
  const top = parsed.items.slice().sort((a, b) => b.qty * b.rate - a.qty * a.rate).slice(0, 3);
  parts.push("Biggest charges: " + top.map(it => it.name + " " + inr(it.qty * it.rate)).join(", ") + ".");
  return parts.join(" ");
}

async function callGroqJson(systemPrompt, userMessage, maxTokens){
  if (!GROQ_API_KEY) return null;
  try{
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "Authorization": "Bearer " + GROQ_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: GROQ_MODEL,
        messages: [{ role: "system", content: systemPrompt }, { role: "user", content: userMessage }],
        temperature: 0.1,
        max_tokens: maxTokens || 1400,
        response_format: { type: "json_object" }
      }),
      signal: AbortSignal.timeout(25000)
    });
    if (!res.ok){ console.error("[groq-json] error", res.status, (await res.text().catch(() => "")).slice(0, 200)); return null; }
    const data = await res.json();
    const raw = data.choices?.[0]?.message?.content || "";
    try { return JSON.parse(raw); } catch { const m = raw.match(/\{[\s\S]*\}/); if (m){ try { return JSON.parse(m[0]); } catch {} } return null; }
  }catch(e){ console.error("[groq-json]", e && e.message); return null; }
}

async function handleScanBill(req){
  const body = await req.json().catch(() => null);
  const text = String((body && body.text) || "").trim().slice(0, 12000);
  if (text.length < 5) return json({ error: "Bill text required" }, 400);
  const rules = parseBillRules(text);
  let items = rules.items, hospital = rules.hospital, days = rules.days, source = "rules";
  if (GROQ_API_KEY){
    const sys = "You extract charges from Indian hospital bills. Return only one JSON object with keys: hospital (string), days (number of days stayed or 0), items (array of objects with keys name, kind, qty, rate, mrp). kind is \"medicine\" for medicines, tablets, capsules, syrups, injections, drips, saline and pharmacy items. kind is \"other\" for room charges, surgery, doctor or advice fees, procedures, diagnostics, tests, food and services. qty is the number of units, days or pieces. rate is the rupee price for one unit. mrp is the printed MRP for one unit of a medicine, or 0 if it is not printed. Use only charges that appear in the bill text. Do not invent items. Do not include totals, discounts or taxes as items.";
    const g = await callGroqJson(sys, "Bill text:\n" + text);
    if (g){
      const gi = cleanScanItems(g.items);
      if (gi.length){ items = gi; source = "groq"; }
      if (g.hospital && String(g.hospital).trim().length > 1) hospital = String(g.hospital).trim().replace(/\s+/g, " ").slice(0, 60);
      const gd = toNum(g.days);
      if (gd > 0 && gd < 365) days = Math.round(gd);
    }
  }
  if (!items.length) return json({ error: "No charges found in this bill text. Take a clearer photo, or type the items in the form below." }, 422);
  const totals = scanTotals(items);
  return json({ ok: true, source, hospital, days, items, totals, summary: billSummaryText({ hospital, items }) });
}

/* ---------- NPPA medicine price handlers ---------- */
function priceTokens(q){
  return String(q || "").toLowerCase().split(/[^a-z0-9./]+/).filter(t => t.length > 1);
}
function searchCeiling(q, limit){
  const tokens = priceTokens(q);
  if (!tokens.length) return [];
  const scored = [];
  for (const m of NPPA_PRICES.medicines || []) {
    const hay = (m.n + " " + m.s).toLowerCase();
    if (!tokens.every(t => hay.includes(t))) continue;
    const name = m.n.toLowerCase();
    let score = 1;
    if (name === tokens.join(" ")) score = 5;
    else if (name.startsWith(tokens[0])) score = 3;
    if (m.p > 0) scored.push({ score, m });
  }
  scored.sort((a, b) => b.score - a.score || a.m.n.localeCompare(b.m.n) || a.m.s.localeCompare(b.m.s));
  return scored.slice(0, limit || 12).map(x => ({
    name: x.m.n, strength: x.m.s, price: x.m.p, unit: x.m.u, order: x.m.o, orderDate: x.m.d
  }));
}
function handleMedicines(req){
  const url = new URL(req.url);
  const q = (url.searchParams.get("q") || "").trim();
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 20, 1), 100);
  return json({
    ok: true,
    query: q,
    total: NPPA_PRICES.count || (NPPA_PRICES.medicines || []).length,
    source: NPPA_PRICES.source,
    sourceUrl: NPPA_PRICES.sourceUrl,
    orderUrl: NPPA_PRICES.orderUrl,
    downloadedAt: NPPA_PRICES.downloadedAt,
    medicines: searchCeiling(q, limit)
  });
}

async function nppaLive(path){
  const res = await fetch(NPPA_LIVE_BASE + path, {
    headers: { "User-Agent": "Mozilla/5.0", "Accept": "application/json" },
    signal: AbortSignal.timeout(15000)
  });
  if (!res.ok) throw new Error("NPPA service returned " + res.status);
  const data = await res.json().catch(() => []);
  return Array.isArray(data) ? data : [];
}
function packRow(r, source){
  const mrp = Number(r.mrp) || 0;
  const mrpPerUnit = Number(r.mrpPerUnit) || 0;
  const ceil = Number(r.ceilingPrice) || 0;
  return {
    brand: r.brandName || String(r.skuName || "").split(/\s+/).slice(0, 2).join(" "),
    name: r.skuName || r.brandName || "",
    composition: r.composition || "",
    packSize: r.packSize || "",
    company: r.company || "",
    mrp, mrpPerUnit,
    unitPriceRaw: r.mrpPerUnit ?? null,
    ceilingPrice: ceil > 0 ? ceil : null,
    scheduleStatus: r.scheduleStatus || (String(r.scheduleFlag) === "1" ? "Scheduled" : "Non-Scheduled"),
    yearMonth: r.yearMonth || "",
    source
  };
}
async function handleMedicinePrice(req){
  const url = new URL(req.url);
  const q = (url.searchParams.get("q") || "").trim();
  if (q.length < 2) return json({ error: "Enter at least 2 letters of the medicine name" }, 400);
  const key = q.toLowerCase();
  const hit = priceCache.get(key);
  if (hit && Date.now() - hit.at < PRICE_CACHE_MS) return json(hit.data);

  const tokens = priceTokens(q);
  const firstToken = tokens[0] || key;
  const ceiling = searchCeiling(q, 10);
  let branded = [];
  let yearMonth = "";
  let liveOk = true;
  let liveError = null;
  try {
    const brandList = (await nppaLive("brandComboSearch/" + encodeURIComponent(q)).catch(() => []));
    const brands = brandList.length ? brandList : await nppaLive("brandComboSearch/" + encodeURIComponent(firstToken));
    const formList = (await nppaLive("formulationComboSearch/" + encodeURIComponent(q)).catch(() => []));
    const forms = formList.length ? formList : await nppaLive("formulationComboSearch/" + encodeURIComponent(firstToken));

    const brandIds = [...new Set((brands || []).map(b => String(b.brandId || b.brandid || "")))].filter(Boolean).slice(0, 4);
    const formIds = [...new Set((forms || []).map(f => String(f.formulationId || f.formulationid || "")))].filter(Boolean).slice(0, 2);

    const [brandResults, formResults] = await Promise.all([
      Promise.allSettled(brandIds.map(id => nppaLive("brandDataTableNew/" + id + "/0/0"))),
      Promise.allSettled(formIds.map(id => nppaLive("formulationDataTableNew/" + id + "/0/0")))
    ]);
    const rows = [];
    for (const r of brandResults) if (r.status === "fulfilled") rows.push(...r.value);
    for (const r of formResults) if (r.status === "fulfilled") rows.push(...r.value);
    const seen = new Set();
    for (const raw of rows) {
      const row = packRow(raw, "NPPA Pharma Sahi Daam");
      if (!row.name || !(row.mrp > 0 || row.mrpPerUnit > 0)) continue;
      const k = row.name.toLowerCase() + "|" + row.company.toLowerCase() + "|" + row.packSize.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      branded.push(row);
      if (!yearMonth && row.yearMonth) yearMonth = row.yearMonth;
    }
    const relevance = x => {
      const hay = (x.name + " " + x.composition).toLowerCase();
      const comp = (x.composition || x.name).toLowerCase();
      const all = tokens.every(t => hay.includes(t)) ? 0 : 3;
      const first = comp.startsWith(firstToken) ? 0 : (comp.includes(firstToken) ? 1 : 2);
      return all + first;
    };
    branded.sort((a, b) => relevance(a) - relevance(b) || a.mrpPerUnit - b.mrpPerUnit || a.name.localeCompare(b.name));
    branded = branded.slice(0, 60);
  } catch (e) {
    liveOk = false;
    liveError = "Official NPPA price service did not answer: " + (e && e.message ? e.message : "network error");
  }

  const data = {
    ok: true,
    query: q,
    live: liveOk,
    liveError,
    source: "National Pharmaceutical Pricing Authority (NPPA), Government of India",
    sourceUrl: NPPA_PORTAL,
    ceilingSource: NPPA_PRICES.source,
    orderUrl: NPPA_PRICES.orderUrl,
    downloadedAt: NPPA_PRICES.downloadedAt,
    yearMonth,
    ceiling,
    branded
  };
  if (priceCache.size > 200) priceCache.clear();
  priceCache.set(key, { at: Date.now(), data });
  return json(data);
}

async function handleHealth(){
  return json({ ok: true, hindsight: !!HINDSIGHT_API_KEY, groq: !!GROQ_API_KEY, googleAuth: !!GOOGLE_CLIENT_ID, nppaPrices: NPPA_PRICES.count || 0 });
}

/* ---------- Main request handler ---------- */
async function handleRequest(req){
  const url = new URL(req.url);
  const path = url.pathname;
  const method = req.method;

  if (method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders() });

  if (method === "GET" && (path === "/" || path === "/index.html")){
    const file = Bun.file(INDEX_FILE);
    if (!(await file.exists())) return new Response("index.html not found", { status: 404 });
    return new Response(file, {
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" }
    });
  }
  if (method === "GET" && (path === "/privacy" || path === "/privacy.html")){
    const md = await Bun.file(PRIVACY_FILE).text().catch(() => "");
    return new Response(privacyHtml(md), {
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" }
    });
  }
  if (method === "GET" && path === "/logo.svg"){
    const file = Bun.file(LOGO_FILE);
    if (!(await file.exists())) return new Response("logo.svg not found", { status: 404 });
    return new Response(file, { headers: { "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=86400" } });
  }
  if (path === "/favicon.ico") return new Response(null, { status: 204 });
  if (path === "/health") return json({ ok: true });

  if (!path.startsWith("/api/")) return json({ error: "Not found." }, 404);

  try {
    if (method === "GET" && path === "/api/auth/config") return await handleAuthConfig();
    if (method === "POST" && path === "/api/auth/google") return await handleAuthGoogle(req);
    if (method === "GET" && path === "/api/auth/me") return await handleAuthMe(req);
    if (method === "POST" && path === "/api/auth/logout") return await handleAuthLogout(req);
    let session = null;
    if (PROTECTED_ROUTES.has(path)){
      session = await readSession(req);
      if (!session) return json({ error: "Sign in with Google first" }, 401);
    }
    if (method === "POST" && path === "/api/retain") return await handleRetain(req, session);
    if (method === "POST" && path === "/api/recall") return await handleRecall(req, session);
    if (method === "POST" && path === "/api/reflect") return await handleReflect(req, session);
    if (method === "GET" && path === "/api/bank") return await handleBankInfo(req, session);
    if (method === "GET" && path === "/api/medicines") return handleMedicines(req);
    if (method === "GET" && path === "/api/medicine-price") return await handleMedicinePrice(req);
    if (method === "POST" && path === "/api/baseline") return await handleBaseline(req);
    if (method === "POST" && path === "/api/scan-bill") return await handleScanBill(req);
    if (method === "GET" && path === "/api/health") return await handleHealth();
    return json({ error: "Not found." }, 404);
  } catch (e) {
    console.error("[error]", method, path, e && (e.stack || e.message || e));
    return json({ error: "Server error. Please try again." }, 500);
  }
}

Bun.serve({ port: PORT, hostname: HOST, fetch: handleRequest });

console.log("BillGuard Agent server running on http://" + HOST + ":" + PORT);
console.log("Hindsight base: " + HINDSIGHT_URL);
console.log("Hindsight API key: " + (HINDSIGHT_API_KEY ? "configured" : "NOT configured"));
console.log("Groq: " + (GROQ_API_KEY ? "configured" : "NOT configured"));
console.log("Google sign-in: " + (GOOGLE_CLIENT_ID ? "configured" : "NOT configured (set GOOGLE_CLIENT_ID)"));
console.log("Model: " + GROQ_MODEL);
console.log("Bank: one personal bank per signed-in user (billguard-user-<id>)");
console.log("NPPA ceiling price list: " + (NPPA_PRICES.count || 0) + " formulations");