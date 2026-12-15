// Family Money Log: iPhone Shortcuts send each mobile money SMS here. Deploy with Verify JWT OFF: the caller
// proves who they are with their personal Shortcuts key (made in the app's Family tab; only its hash is stored).
// Body (JSON): { "key": "fml_...", "text": "<the SMS>", "category": "family" | "work" (optional) }
// Replies with one plain sentence, so the Shortcut can show it as a notification.
import { createClient } from "npm:@supabase/supabase-js@2";

// ---- Same message reader as the app (parser.js) ----
// MoMo message reader. Same rules as the iPhone app (MoMoParser.swift), so both create the same records.
(function (global) {
  const signals = ["mobile money", "momo", "m-money", "mmoney", "airtel money", "ft id", "financial transaction id",
    "transaction id", "txid", "new balance", "amafaranga", "your balance", "*182*", "*164*", "y'ello", "yello",
    "m-pesa", "mpesa", "tigo pesa", "tigopesa", "orange money", "mtn momo", "moov money", "ecocash", "wave", "confirmed."];
  const secondary = ["balance", "fee", "fees", "charge", "charges", "commission", "tax", "solde", "asigaye", "cost"];
  const inWords = ["received", "receive", "deposit", "credited", "cash in", "cashin", "refund", "reversed to you", "wakiriye", "yakiriwe"];
  const outWords = ["transferred", "transfer", "sent", "send", "paid", "payment", "transaction of", "withdrawn", "withdraw",
    "cash out", "cashout", "purchase", "bought", "airtime", "debited", "bundle", "electricity", "cashpower", "token",
    "wohereje", "woherereje", "wishyuye", "wabikuje"];
  const num = "([0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)(?:\\.[0-9]{1,2})?";
  // How each currency is written in messages. Unlisted codes match their 3-letter code only.
  const curWords = {
    RWF: ["RWF", "FRW", "Rwf", "Frw"], KES: ["KES", "Ksh", "KSh", "KShs"], UGX: ["UGX", "USh", "Ushs"], TZS: ["TZS", "TSh", "Tsh"],
    BIF: ["BIF", "FBu", "Fbu"], CDF: ["CDF", "FC"], USD: ["USD", "US\\$", "\\$"], EUR: ["EUR", "€"], GBP: ["GBP", "£"],
    NGN: ["NGN", "₦"], GHS: ["GHS", "GH₵", "GHC"], ZAR: ["ZAR", "R"], XOF: ["XOF", "FCFA", "CFA"], XAF: ["XAF", "FCFA", "CFA"],
    ETB: ["ETB", "Birr", "Br"], ZMW: ["ZMW", "ZK", "K"], MWK: ["MWK", "MK"], INR: ["INR", "Rs\\.?", "₹"],
  };
  const cache = {};
  function regexes(code) {
    code = (code || "RWF").toUpperCase();
    if (cache[code]) return cache[code];
    const words = curWords[code] || [code];
    const safeCur = "(?:" + words.join("|") + ")";
    let amountRe;
    try { amountRe = new RegExp(num + "\\s?" + safeCur + "(?![A-Za-z])|(?<![A-Za-z])" + safeCur + "\\.?\\s?" + num, "gi"); }
    catch { amountRe = new RegExp(num + "\\s?" + code + "|" + code + "\\s?" + num, "gi"); }
    const feeRe = new RegExp("(?:fees?|charges?|cost)\\s*(?:was|is|of)?\\s*[:,]?\\s*" + safeCur + "?\\.?\\s*([0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)", "i");
    return (cache[code] = { amountRe, feeRe, cur: safeCur });
  }
  const refRe = /\b(?:FT\s?Id|Financial\s+Transaction\s+Id|Transaction\s+Id|TxId|Trans(?:action)?\.?\s?ID|Ref(?:erence)?(?:\s?No)?)\s*[:#.]?\s*([A-Za-z0-9]{5,})/i;
  const dateRe = /(20[0-9]{2}-[0-9]{2}-[0-9]{2})[ T]([0-9]{1,2}:[0-9]{2}(?::[0-9]{2})?)/g;
  const cpRe = /^\s*(?:[A-Z]{3})?\s*(?:(?:has\s+been\s+|was\s+)?(?:transferred|sent|paid)\s+)?(?:from|to|by)\s+([A-Za-z][A-Za-z '.&\-]{1,40}?)(?=\s*\(|\s+on\b|\s+at\b|\s+with\b|\s+has\b|\s+was\b|\s+is\b|\s+for\b|\s*[.,;:]|\s*[0-9]|$)/i;

  function looksLikeMoMo(t) { const l = t.toLowerCase(); return signals.some(s => l.includes(s)); }

  function direction(before, after) {
    let best = null;
    for (const w of inWords) { const p = before.lastIndexOf(w); if (p >= 0 && (!best || p > best.p)) best = { p, d: "moneyIn" }; }
    for (const w of outWords) { const p = before.lastIndexOf(w); if (p >= 0 && (!best || p > best.p)) best = { p, d: "moneyOut" }; }
    if (best) return best.d;
    if (after.includes("from")) return "moneyIn";
    if (after.includes(" to ") || after.startsWith("to ") || after.includes(" by ")) return "moneyOut";
    return "unknown";
  }

  function kigaliDate(day, time) {
    const [h, m, s] = time.split(":");
    const d = new Date(`${day}T${h.padStart(2, "0")}:${m}:${s || "00"}+02:00`);
    return isNaN(d) ? null : d;
  }

  function parse(raw, currency) {
    const R = regexes(currency);
    const t = raw.replace(/\n/g, " ").replace(/ /g, " ").replace(/\s{2,}/g, " ");
    if (!looksLikeMoMo(t)) return [];
    const low = t.toLowerCase();
    const prim = [];
    for (const m of t.matchAll(R.amountRe)) {
      const b = low.slice(Math.max(0, m.index - 28), m.index);
      if (secondary.some(w => b.includes(w))) continue;
      const v = parseFloat(m[0].replace(/,/g, "").replace(/[^0-9.]/g, ""));
      if (!(v > 0)) continue;
      prim.push({ start: m.index, end: m.index + m[0].length, v });
    }
    return prim.map((p, i) => {
      const segEnd = i + 1 < prim.length ? prim[i + 1].start : t.length;
      const seg = t.slice(p.end, segEnd);
      const tx = { amount: p.v, fee: null, direction: direction(low.slice(Math.max(0, p.start - 70), p.start), low.slice(p.end, p.end + 25)),
        counterparty: null, ref: null, date: null };
      const c = t.slice(p.end, p.end + 60).match(cpRe);
      if (c) { const n = c[1].trim(); if (!["your", "you", "the", "account", "mobile money"].includes(n.toLowerCase())) tx.counterparty = n; }
      const r = seg.match(refRe); if (r) tx.ref = r[1];
      const f = seg.match(R.feeRe); if (f) tx.fee = parseFloat(f[1].replace(/,/g, ""));
      const after = [...seg.matchAll(dateRe)][0];
      const beforeAll = [...t.slice(Math.max(0, p.start - 60), p.start).matchAll(dateRe)];
      const dm = after || beforeAll[beforeAll.length - 1];
      if (dm) tx.date = kigaliDate(dm[1], dm[2]);
      return tx;
    });
  }

  // Same key as the iPhone app, so the same message is never saved twice by one person.
  function dedupeKey(p, date) {
    if (p.ref) return "ref-" + p.ref.toLowerCase();
    const d = new Date(date);
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    return `${day}-${Math.trunc(p.amount)}-${p.direction}-${(p.counterparty || "").toLowerCase()}`;
  }

  global.MoMoParser = { parse, looksLikeMoMo, dedupeKey };
  if (typeof module !== "undefined") module.exports = global.MoMoParser;
})(typeof window !== "undefined" ? window : globalThis);
// ---- end of message reader ----

const MP = (globalThis as any).MoMoParser;
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const say = (msg: string, status = 200) => new Response(msg, { status, headers: { ...cors, "Content-Type": "text/plain; charset=utf-8" } });
const CAT_LABEL: Record<string, string> = { family: "Family expenses", work: "Work" };

function serviceKey(): string {
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (legacy) return legacy;
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    return (keys.default ?? Object.values(keys)[0] ?? "") as string;
  } catch { return ""; }
}
async function sha256(s: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return say("ok");
  if (req.method !== "POST") return say("Send the message with POST.", 405);

  const url = new URL(req.url);
  let key = url.searchParams.get("key") ?? "", text = "", category = url.searchParams.get("category") ?? "";
  const raw = await req.text();
  try {
    const j = JSON.parse(raw);
    if (j && typeof j === "object") {
      key = String(j.key ?? key); text = String(j.text ?? j.message ?? ""); category = String(j.category ?? category);
    } else text = raw;
  } catch { text = raw; }
  key = key.trim(); text = text.slice(0, 4000); category = category.trim().toLowerCase();
  if (!key.startsWith("fml_")) return say("Family Money Log: the Shortcuts key is missing. Copy it again from the Family tab.", 401);
  if (!text.trim()) return say("Family Money Log: no message text was sent.", 400);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, serviceKey(), { auth: { persistSession: false } });
  const { data: k } = await admin.from("shortcut_keys").select("user_id, household_id").eq("key_hash", await sha256(key)).maybeSingle();
  if (!k) return say("Family Money Log: this Shortcuts key is not valid any more. Get a new one in the Family tab.", 401);

  const [{ data: m }, { data: h }] = await Promise.all([
    admin.from("members").select("display_name").eq("user_id", k.user_id).maybeSingle(),
    admin.from("households").select("currency").eq("id", k.household_id).maybeSingle(),
  ]);
  if (!m || !h) return say("Family Money Log: this account is no longer part of a family.", 401);
  await admin.from("shortcut_keys").update({ last_used_at: new Date().toISOString() }).eq("user_id", k.user_id);

  const cur = h.currency || "RWF";
  const found = MP.parse(text, cur);
  if (!found.length) return say("Family Money Log: no amount found in that message, nothing saved.");
  const out = found.filter((p: any) => p.direction !== "moneyIn");
  if (!out.length) return say("Family Money Log: that was money received, not an expense, so nothing was saved.");

  const fmt = (n: number) => Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 }) + " " + cur;
  const lines: string[] = [];
  for (const p of out) {
    p.direction = "moneyOut";
    const date = p.date ? new Date(p.date) : new Date();
    const dedupe = MP.dedupeKey(p, date);
    let cat = CAT_LABEL[category] ? category : null;
    if (!cat && p.counterparty) {
      const { data: prev } = await admin.from("transactions").select("category")
        .eq("household_id", k.household_id).ilike("counterparty", p.counterparty.replace(/[%_]/g, "")).not("category", "is", null)
        .order("created_at", { ascending: false }).limit(1);
      cat = prev && prev[0] ? prev[0].category : null;
    }
    const { data: ins, error } = await admin.from("transactions").upsert({
      id: crypto.randomUUID(), household_id: k.household_id, created_by: k.user_id, created_by_name: m.display_name,
      amount: p.amount, fee: p.fee, direction: "moneyOut", counterparty: p.counterparty, transaction_ref: p.ref,
      tx_date: date.toISOString(), category: cat, note: "", source: "shortcut", source_asset_id: null,
      raw_text: text, dedupe_key: dedupe,
    }, { onConflict: "household_id,created_by,dedupe_key", ignoreDuplicates: true }).select("id");
    if (error) { lines.push(`could not save ${fmt(p.amount)}`); continue; }
    const who = p.counterparty ? ` to ${p.counterparty}` : "";
    lines.push(ins && ins.length ? `saved ${fmt(p.amount)}${who}${cat ? ", " + CAT_LABEL[cat] : ", tag it in the app"}` : `${fmt(p.amount)}${who} was already saved`);
  }
  return say("Family Money Log: " + lines.join("; ") + ".");
});
