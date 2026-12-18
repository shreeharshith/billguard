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

const INDEX_FILE = new URL("./index.html", import.meta.url);
const PRICES_FILE = new URL("./nppa-ceiling-prices.json", import.meta.url);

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
function json(data, status){
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: corsHeaders({ "Content-Type": "application/json; charset=utf-8" })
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
async function handleRetain(req){
  const body = await req.json().catch(() => null);
  if (!body || !body.bank || !body.text) return json({ error: "bank and text required" }, 400);
  const bankId = body.bank;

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

async function handleRecall(req){
  const body = await req.json().catch(() => null);
  if (!body || !body.bank || !body.query) return json({ error: "bank and query required" }, 400);
  const bankId = body.bank;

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

async function handleReflect(req){
  const body = await req.json().catch(() => null);
  if (!body || !body.bank || !body.query) return json({ error: "bank and query required" }, 400);
  const bankId = body.bank;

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

async function handleBankInfo(req){
  const url = new URL(req.url);
  const bankId = url.searchParams.get("bank") || "billguard-patient-bank";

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
  return json({ ok: true, hindsight: !!HINDSIGHT_API_KEY, groq: !!GROQ_API_KEY, nppaPrices: NPPA_PRICES.count || 0 });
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
  if (path === "/favicon.ico") return new Response(null, { status: 204 });
  if (path === "/health") return json({ ok: true });

  if (!path.startsWith("/api/")) return json({ error: "Not found." }, 404);

  try {
    if (method === "POST" && path === "/api/retain") return await handleRetain(req);
    if (method === "POST" && path === "/api/recall") return await handleRecall(req);
    if (method === "POST" && path === "/api/reflect") return await handleReflect(req);
    if (method === "GET" && path === "/api/bank") return await handleBankInfo(req);
    if (method === "GET" && path === "/api/medicines") return handleMedicines(req);
    if (method === "GET" && path === "/api/medicine-price") return await handleMedicinePrice(req);
    if (method === "POST" && path === "/api/baseline") return await handleBaseline(req);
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
console.log("Model: " + GROQ_MODEL);
console.log("Bank: billguard-patient-bank");
console.log("NPPA ceiling price list: " + (NPPA_PRICES.count || 0) + " formulations");