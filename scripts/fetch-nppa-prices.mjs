/* Download the official NPPA ceiling price list (all scheduled formulations
   under DPCO, 2013) from the Government of India Pharma Sahi Daam service and
   write a compact file: nppa-ceiling-prices.json

   Run: bun scripts/fetch-nppa-prices.mjs
   Source: https://nppaipdms.gov.in/NPPA/PharmaSahiDaam/searchMedicine */
const SOURCE_URL = "https://nppaipdms.gov.in/NPPA/rest/schFormDataTableNew/0/0/0";
const OUT = new URL("../nppa-ceiling-prices.json", import.meta.url);

const res = await fetch(SOURCE_URL, {
  headers: { "User-Agent": "Mozilla/5.0", "Accept": "application/json" }
});
if (!res.ok) {
  console.error("NPPA request failed:", res.status);
  process.exit(1);
}
const rows = await res.json();
if (!Array.isArray(rows) || !rows.length) {
  console.error("NPPA returned no rows");
  process.exit(1);
}

/* ceilingPriceUnit looks like: "49.76 &#8377;(1 Tablet)" */
function parsePrice(raw) {
  const m = String(raw || "").match(/^\s*([0-9]+(?:\.[0-9]+)?)\s*(?:&#8377;?|₹)?\s*\((.*)\)\s*$/);
  if (!m) return null;
  return { price: Number(m[1]), unit: (m[2] || "1 unit").trim() };
}

const medicines = [];
let skipped = 0;
for (const r of rows) {
  const p = parsePrice(r.ceilingPriceUnit);
  if (!p) { skipped++; continue; }
  medicines.push({
    n: String(r.formulationName || "").trim(),
    s: String(r.dosageStrength || "").trim(),
    p: p.price,
    u: p.unit,
    o: String(r.soNo || "").trim(),
    d: String(r.soDate || "").trim()
  });
}

const out = {
  source: "National Pharmaceutical Pricing Authority (NPPA), Government of India - ceiling prices of scheduled formulations under DPCO, 2013",
  sourceUrl: "https://nppaipdms.gov.in/NPPA/PharmaSahiDaam/searchMedicine",
  orderUrl: "https://nppa.gov.in/2026e",
  downloadedAt: new Date().toISOString().slice(0, 10),
  count: medicines.length,
  skipped,
  medicines
};
await Bun.write(OUT, JSON.stringify(out));
console.log("Saved", medicines.length, "formulations, skipped", skipped, "to", OUT.pathname);
