// Family Money Log web app: helping families manage their expenses together.
{
const SUPABASE_URL = "https://ryhslantmxzvrgljczmm.supabase.co";
const SUPABASE_KEY = "sb_publishable_cwR4y6KKWaLUWyGQ__ODCQ_zq6GSXOM";
const EMAIL_DOMAIN = "momolog.app";
const DEFAULT_USERNAME = "AmaniFamily";
const CATS = [
  { id: "family", label: "Family expenses", color: "var(--family)" },
  { id: "work", label: "Work", color: "var(--work)" },
];

const sb = supabase.createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
let accessToken = null;
sb.auth.onAuthStateChange((_e, session) => { accessToken = session ? session.access_token : null; });
const withTimeout = (p, ms, msg) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);
const $ = id => document.getElementById(id) || document.createElement("input");
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// Each family picks its currency in the Family tab. "rwf" is kept as the name of the money formatter.
let currency = "RWF";
const curDigits = c => { try { return new Intl.NumberFormat("en", { style: "currency", currency: c }).resolvedOptions().maximumFractionDigits; } catch { return 0; } };
const num = n => Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: curDigits(currency) });
const rwf = n => num(n) + " " + currency;
const CURRENCIES = [["RWF", "Rwandan franc"], ["KES", "Kenyan shilling"], ["UGX", "Ugandan shilling"], ["TZS", "Tanzanian shilling"],
  ["BIF", "Burundian franc"], ["CDF", "Congolese franc"], ["ETB", "Ethiopian birr"], ["ZMW", "Zambian kwacha"], ["MWK", "Malawian kwacha"],
  ["ZAR", "South African rand"], ["NGN", "Nigerian naira"], ["GHS", "Ghanaian cedi"], ["XOF", "West African CFA franc"], ["XAF", "Central African CFA franc"],
  ["USD", "US dollar"], ["EUR", "Euro"], ["GBP", "British pound"], ["CAD", "Canadian dollar"], ["AUD", "Australian dollar"], ["INR", "Indian rupee"],
  ["AED", "UAE dirham"], ["CNY", "Chinese yuan"], ["JPY", "Japanese yen"], ["CHF", "Swiss franc"]];
const emailFor = u => u.trim().toLowerCase() + "@" + EMAIL_DOMAIN;

let me = null, members = [], familyName = "", txs = [], items = [];
let view = "today", histFilter = "all", reportMonth = new Date(), editing = null, editCat = null, registering = false;

// ---------- views ----------
function show(v) {
  view = v;
  for (const s of ["login", "today", "history", "report", "buy", "family"]) $("v-" + s).classList.toggle("hidden", s !== v);
  document.querySelectorAll("nav button").forEach(b => b.classList.toggle("on", b.dataset.v === v));
  render();
  window.scrollTo(0, 0);
}
document.querySelectorAll("nav button").forEach(b => b.addEventListener("click", () => show(b.dataset.v)));

// ---------- sign in ----------
$("fUser").value = DEFAULT_USERNAME;
$("toggleReg").addEventListener("click", () => {
  registering = !registering;
  $("regFields").classList.toggle("hidden", !registering);
  $("loginTitle").textContent = registering ? "Create your family account" : "Sign in";
  $("loginHelp").textContent = registering ? "You become the family owner and can add family members after." : "Use the username and password your family owner gave you.";
  $("loginBtn").textContent = registering ? "Create family account" : "Sign in";
  $("toggleReg").textContent = registering ? "I already have an account" : "New here? Create a family account";
  $("fPass").autocomplete = $("fPass2").autocomplete = registering ? "new-password" : "current-password";
  $("loginErr").textContent = "";
});

async function callAccounts(body) {
  const { data, error } = await sb.functions.invoke("momo-accounts", { body });
  if (error) {
    try { const j = await error.context.json(); if (j.error) throw new Error(j.error); } catch (e) { if (e.message) throw e; }
    throw new Error("Could not reach the server. Check your internet and try again.");
  }
  if (data && data.error) throw new Error(data.error);
  return data;
}

$("loginForm").addEventListener("submit", async e => {
  e.preventDefault();
  const u = $("fUser").value.trim(), p = $("fPass").value, p2 = $("fPass2").value;
  $("loginErr").textContent = "";
  if (!u || p.length < 8) { $("loginErr").textContent = "Enter your username and a password of 8 characters or more."; return; }
  if (p !== p2) { $("loginErr").textContent = "The two passwords are not the same. Type them again."; $("fPass2").value = ""; $("fPass2").focus(); return; }
  $("loginBtn").disabled = true;
  try {
    if (registering) {
      if (!$("fFamily").value.trim() || !$("fName").value.trim()) throw new Error("Enter a family name and your name.");
      await callAccounts({ action: "register", familyName: $("fFamily").value.trim(), displayName: $("fName").value.trim(), username: u.toLowerCase(), password: p });
    }
    const { error } = await sb.auth.signInWithPassword({ email: emailFor(u), password: p });
    if (error) {
      if (!navigator.onLine) throw new Error("No internet connection. Connect and try again.");
      if (!registering) {
        $("loginErr").innerHTML = `Could not sign in as <b>${esc(u)}</b>. Either the password is wrong, or this account has not been created yet.<br><br>
          <button type="button" class="primary" id="firstTime" style="margin-top:4px">First time? Create the ${esc(u)} family account</button>`;
        $("firstTime").addEventListener("click", () => {
          $("toggleReg").click();
          $("fUser").value = u; $("fPass").value = p; $("fPass2").value = p;
          $("fFamily").focus();
        });
        return;
      }
      throw new Error("Your account was created, but signing in failed. Tap Sign in and try again.");
    }
    $("fPass").value = ""; $("fPass2").value = "";
    await start();
  } catch (err) {
    $("loginErr").textContent = err.message;
  } finally {
    $("loginBtn").disabled = false;
  }
});

$("signOut").addEventListener("click", async () => {
  await sb.auth.signOut({ scope: "local" });
  me = null; txs = []; members = [];
  enterLogin();
});

function enterLogin() {
  $("nav").classList.add("hidden");
  $("who").textContent = "";
  if (registering) $("toggleReg").click();  // back to plain Sign in
  $("fFamily").value = ""; $("fName").value = ""; $("fPass").value = ""; $("fPass2").value = "";
  $("fUser").value = DEFAULT_USERNAME;
  show("login");
}

// ---------- data ----------
async function loadProfile() {
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return false;
  const { data: mine } = await sb.from("members").select("*").eq("user_id", user.id);
  me = mine && mine[0];
  if (!me) return false;
  const { data: all } = await sb.from("members").select("*").order("display_name");
  members = all || [];
  const { data: homes } = await sb.from("households").select("name, currency");
  familyName = homes && homes[0] ? homes[0].name : "";
  currency = (homes && homes[0] && homes[0].currency) || "RWF";
  applyCurrencyLabels();
  return true;
}

async function loadTxs() {
  let all = [], from = 0;
  for (;;) {
    const { data, error } = await sb.from("transactions").select("*").order("tx_date", { ascending: false }).range(from, from + 999);
    if (error) throw error;
    all = all.concat(data.filter(isExpense));
    if (data.length < 1000) break;
    from += 1000;
  }
  txs = all;
}

async function start() {
  const ok = await loadProfile();
  if (!ok) {
    await sb.auth.signOut({ scope: "local" });
    $("loginErr").textContent = "This account is not part of a family yet.";
    enterLogin();
    return;
  }
  $("who").textContent = me.display_name;
  $("nav").classList.remove("hidden");
  await Promise.all([loadTxs(), loadItems().catch(() => {})]);
  if (Native) { nativeDailyReminder(); nativeBuyReminders(); }
  show(view === "login" ? "today" : view);
}

async function saveParsed(text, source) {
  const parsed = MoMoParser.parse(text, currency);
  const mine = txs.filter(t => t.created_by === me.user_id);
  const rows = [];
  for (const p of parsed) {
    if (p.direction === "moneyIn") continue;  // expenses only
    p.direction = "moneyOut";
    const date = p.date || new Date();
    const key = MoMoParser.dedupeKey(p, date);
    if (mine.some(t => t.dedupe_key === key) || rows.some(r => r.dedupe_key === key)) continue;
    rows.push({
      id: crypto.randomUUID(), household_id: me.household_id, created_by: me.user_id, created_by_name: me.display_name,
      amount: p.amount, fee: p.fee, direction: p.direction, counterparty: p.counterparty, transaction_ref: p.ref,
      tx_date: date.toISOString(), category: rememberedCategory(p.counterparty), note: "", source, source_asset_id: null, raw_text: text.slice(0, 4000), dedupe_key: key,
    });
  }
  let saved = 0;
  for (const r of rows) {
    const { error } = await sb.from("transactions").insert(r);
    if (!error) { txs.unshift(r); saved++; }
  }
  return saved;
}

// Payments to someone the family already tagged get the same tag automatically.
function rememberedCategory(who) {
  if (!who) return null;
  const k = who.trim().toLowerCase();
  const hit = txs.find(t => t.category && (t.counterparty || "").trim().toLowerCase() === k);
  return hit ? hit.category : null;
}

function applyCurrencyLabels() {
  const step = curDigits(currency) ? "0.01" : "1";
  const ea = document.getElementById("eAmount");
  if (ea) { ea.step = step; ea.inputMode = step === "1" ? "numeric" : "decimal"; }
  const lab = document.querySelector('label[for="eAmount"]'); if (lab) lab.textContent = `Amount (${currency})`;
}

// ---------- screenshots ----------
$("pickShots").addEventListener("click", () => $("shots").click());
$("shots").addEventListener("change", async e => {
  const files = [...e.target.files];
  e.target.value = "";
  if (!files.length) return;
  const bar = $("ocrBar"), msg = $("ocrMsg");
  bar.classList.remove("hidden");
  $("pickShots").disabled = true;
  let found = 0, done = 0;
  try {
    msg.textContent = "Getting the text reader ready (first time takes a moment)...";
    const worker = await Tesseract.createWorker("eng");
    for (const f of files) {
      msg.textContent = `Reading screenshot ${done + 1} of ${files.length}...`;
      const { data } = await worker.recognize(f);
      found += await saveParsed(data.text, "screenshot");
      done++;
      bar.firstElementChild.style.width = (done / files.length * 100) + "%";
    }
    await worker.terminate();
    msg.textContent = "";
    toast(found ? `Found ${found} new expense(s). Tag them below.` : `Checked ${done} screenshot(s). Nothing new.`);
  } catch (err) {
    msg.textContent = "Could not read the screenshots. Check your internet and try again.";
  } finally {
    $("pickShots").disabled = false;
    setTimeout(() => bar.classList.add("hidden"), 800);
    render();
  }
});

$("pasteBtn").addEventListener("click", async () => {
  const text = $("pasteBox").value.trim();
  if (!text) { toast("Paste an M-Money SMS first."); return; }
  const n = await saveParsed(text, "pasted");
  if (n) { $("pasteBox").value = ""; $("pasteDlg").close(); toast(`Saved ${n} expense(s). Tag them below.`); }
  else toast("No new expense in that text.");
  render();
});

// ---------- rendering ----------
const fmtDate = d => new Date(d).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const sign = () => "";
const isExpense = t => t.direction !== "moneyIn";
const catOf = id => CATS.find(c => c.id === id);
const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

function txRow(t) {
  const c = catOf(t.category);
  return `<div class="tx" data-id="${esc(t.id)}" role="button" tabindex="0">
    <div><b><span class="dot" style="background:${c ? c.color : "var(--gray)"}"></span>${esc(t.counterparty || "Expense")}</b>
    <span class="muted">${esc(fmtDate(t.tx_date))} · ${esc(t.created_by_name || "")}${c ? " · " + c.label : " · Not tagged"}${t.note ? " · " + esc(t.note) : ""}</span></div>
    <div class="amt">${rwf(t.amount)}</div></div>`;
}

let toastTimer;
function toast(msg) {
  const t = $("toast"); t.textContent = msg; t.classList.add("on");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("on"), 2200);
  try { navigator.vibrate && navigator.vibrate(12); } catch {}
}

function txTile(t, withTags) {
  const c = catOf(t.category);
  const d = new Date(t.tx_date);
  return `<div class="ttile fade" data-id="${esc(t.id)}" role="button" tabindex="0" style="border-top-color:${c ? c.color : "var(--gray)"}">
    <div class="amt">${num(t.amount)} <small style="font-size:13px;font-weight:600">${currency}</small></div>
    <div class="who">${esc(t.counterparty || "Expense")}</div>
    <div class="meta">${esc(d.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }))} · ${esc(t.created_by_name || "")}</div>
    ${withTags ? `<div class="tag3">${CATS.map(k => `<button class="b-${k.id}" data-tag="${k.id}" data-id="${esc(t.id)}" type="button">${k.label}</button>`).join("")}</div>`
      : `<span class="chip" style="${c ? `background:${c.color};color:#fff` : ""}">${c ? c.label : "Not tagged"}</span>`}
    ${t.note ? `<div class="meta">${esc(t.note)}</div>` : ""}</div>`;
}

function bindRows(root) {
  root.querySelectorAll(".tx[data-id], .ttile[data-id]").forEach(el => {
    const open = () => openEdit(txs.find(t => t.id === el.dataset.id));
    el.addEventListener("click", open);
    el.addEventListener("keydown", e => { if (e.key === "Enter") open(); });
  });
}

function totals(list) {
  const out = list.filter(isExpense);
  const sum = a => a.reduce((s, t) => s + Number(t.amount), 0);
  return { out: sum(out), in: 0, fees: list.reduce((s, t) => s + Number(t.fee || 0), 0),
    byCat: id => sum(out.filter(t => t.category === id)), untagged: sum(out.filter(t => !t.category)) };
}

function render() {
  if (!me) return;
  if (view === "today") renderToday();
  if (view === "history") renderHistory();
  if (view === "report") renderReport();
  if (view === "buy") renderBuy();
  if (view === "family") renderFamily();
  renderDue();
}

function renderToday() {
  const now = new Date();
  const month = monthTxs(now);
  const M = totals(month);
  $("heroOut").textContent = rwf(M.out);
  $("heroChips").innerHTML = CATS.map(c => `<span class="hc">${c.label}: ${num(M.byCat(c.id))}</span>`).join("")
    + `<span class="hc">${month.length} expense${month.length === 1 ? "" : "s"}</span>`;
  const openItems = items.filter(i => !i.done).length, dueN = items.filter(isDue).length;
  $("tileBuy").textContent = openItems ? `${openItems} to buy${dueN ? `, ${dueN} due` : ""}` : "Shopping list";
  $("tileReport").textContent = now.toLocaleDateString("en-GB", { month: "long" }) + " report";
  $("tileHistory").textContent = `${txs.length} expense${txs.length === 1 ? "" : "s"}`;

  const untagged = txs.filter(t => !t.category && t.created_by === me.user_id);
  $("tagCard").classList.toggle("hidden", !untagged.length);
  $("untagged").innerHTML = untagged.map(t => txTile(t, true)).join("");
  $("untagged").querySelectorAll("[data-tag]").forEach(b => b.addEventListener("click", async e => {
    e.stopPropagation();
    await setCategory(b.dataset.id, b.dataset.tag);
    toast("Saved as " + catOf(b.dataset.tag).label);
  }));
  bindRows($("untagged"));

  const today = txs.filter(t => sameDay(new Date(t.tx_date), now));
  const T = totals(today);
  $("todayTotals").innerHTML = CATS.map(c => `<span class="hc"><span class="dot" style="background:${c.color}"></span>${c.label}: ${rwf(T.byCat(c.id))}</span>`).join("")
    + `<span class="hc">Total: ${rwf(T.out)}</span>`;
  $("todayList").innerHTML = today.length ? today.map(t => txTile(t, false)).join("") : `<p class="muted" style="grid-column:1/-1">No expenses logged yet today. Tap Scan screenshots, Read a paper or Paste SMS.</p>`;
  bindRows($("todayList"));
}

document.querySelectorAll("[data-go]").forEach(b => b.addEventListener("click", () => show(b.dataset.go)));
$("openPaste").addEventListener("click", () => { $("pasteDlg").showModal(); setTimeout(() => $("pasteBox").focus(), 50); });
$("pasteClose").addEventListener("click", () => $("pasteDlg").close());

async function setCategory(id, cat) {
  const { error } = await sb.from("transactions").update({ category: cat }).eq("id", id);
  if (!error) { const t = txs.find(x => x.id === id); if (t) t.category = cat; }
  render();
}

function renderHistory() {
  const opts = [{ id: "all", label: "All" }, ...CATS, { id: "none", label: "Not tagged" }];
  $("histFilter").innerHTML = opts.map(o => `<button type="button" data-f="${o.id}" class="${histFilter === o.id ? "on" : ""}">${o.label}</button>`).join("");
  $("histFilter").querySelectorAll("button").forEach(b => b.addEventListener("click", () => { histFilter = b.dataset.f; renderHistory(); }));
  const list = txs.filter(t => histFilter === "all" || (histFilter === "none" ? !t.category : t.category === histFilter));
  const groups = new Map();
  for (const t of list) {
    const k = new Date(t.tx_date).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(t);
  }
  $("histList").innerHTML = list.length ? [...groups].map(([k, g]) => `<h2 class="sec">${esc(k)}</h2><div class="tgrid">${g.map(t => txTile(t, false)).join("")}</div>`).join("")
    : `<div class="card"><p class="muted">No expenses yet.</p></div>`;
  bindRows($("histList"));
}

const sameMonth = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth();
function monthTxs(m) {
  return txs.filter(t => { const d = new Date(t.tx_date); return d.getFullYear() === m.getFullYear() && d.getMonth() === m.getMonth(); });
}

function renderReport() {
  const m = reportMonth;
  const title = m.toLocaleDateString("en-GB", { month: "long", year: "numeric" });
  $("mTitle").textContent = title;
  const now = new Date();
  $("mNext").disabled = m.getFullYear() === now.getFullYear() && m.getMonth() === now.getMonth();
  const list = monthTxs(m);
  if (!list.length) { $("report").innerHTML = `<div class="card"><h2>Family Money Log report, ${esc(title)}</h2><p class="muted">No expenses logged this month.</p></div>`; return; }
  const T = totals(list);
  const max = Math.max(T.out, 1);
  const purposes = [...CATS.map(c => ({ label: c.label, color: c.color, v: T.byCat(c.id) })), { label: "Not tagged", color: "var(--gray)", v: T.untagged }];
  const daysIn = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
  const daily = Array.from({ length: daysIn }, (_, i) => list.filter(t => isExpense(t) && new Date(t.tx_date).getDate() === i + 1).reduce((s, t) => s + Number(t.amount), 0));
  const dmax = Math.max(...daily, 1);
  const people = new Map();
  for (const t of list) {
    const k = t.created_by_name || "Unknown";
    const p = people.get(k) || { out: 0, in: 0, n: 0 };
    if (isExpense(t)) p.out += Number(t.amount);
    p.n++; people.set(k, p);
  }
  const rec = new Map();
  for (const t of list) if (isExpense(t) && t.counterparty) {
    const r = rec.get(t.counterparty) || { v: 0, n: 0 }; r.v += Number(t.amount); r.n++; rec.set(t.counterparty, r);
  }
  const top = [...rec].sort((a, b) => b[1].v - a[1].v).slice(0, 5);
  const big = list.filter(t => isExpense(t)).sort((a, b) => b.amount - a.amount).slice(0, 5);
  const untaggedN = list.filter(t => !t.category).length;

  $("report").innerHTML = `
   <div class="card"><h2>Family expenses, ${esc(title)}</h2>${familyName ? `<p class="muted">${esc(familyName)}</p>` : ""}
    <div class="stats">
     <div class="stat"><span>Total expenses</span><b style="color:var(--red)">${rwf(T.out)}</b></div>
     <div class="stat"><span>Average per day</span><b>${rwf(T.out / Math.max(1, (sameMonth(m, new Date()) ? new Date().getDate() : daysIn)))}</b></div>
     <div class="stat"><span>Fees paid</span><b>${rwf(T.fees)}</b></div>
     <div class="stat"><span>Expenses logged</span><b>${list.length}</b></div>
    </div></div>
   <div class="card"><h2>Expenses by purpose</h2>
    ${purposes.map(p => `<div class="row" style="justify-content:space-between"><span style="flex:none">${p.label}</span><span class="amt" style="flex:none">${rwf(p.v)} · ${Math.round(p.v / max * 100)}%</span></div>
      <div class="bar"><i style="width:${p.v / max * 100}%;background:${p.color}"></i></div>`).join("")}
    ${untaggedN ? `<p class="muted" style="color:var(--work)">${untaggedN} expense(s) still need Family expenses or Work.</p>` : ""}</div>
   <div class="card"><h2>Expenses per day</h2>
    <div class="days">${daily.map((v, i) => `<i title="${i + 1}: ${rwf(v)}" style="height:${v / dmax * 100}%"></i>`).join("")}</div>
    <div class="row muted" style="justify-content:space-between"><span style="flex:none">1</span><span style="flex:none">${daysIn}</span></div></div>
   <div class="card"><h2>By family member</h2>
    ${[...people].sort((a, b) => b[1].out - a[1].out).map(([n, p]) => `<div class="tx"><b>${esc(n)}</b><div class="amt" style="text-align:right">${rwf(p.out)}<br><span class="muted">${p.n} logged</span></div></div>`).join("")}</div>
   ${top.length ? `<div class="card"><h2>Where the money went most</h2>${top.map(([n, r]) => `<div class="tx"><span>${esc(n)}</span><span class="amt">${rwf(r.v)} (${r.n}x)</span></div>`).join("")}</div>` : ""}
   <div class="card"><h2>Biggest expenses</h2>${big.map(txRow).join("")}</div>
   `;
  bindRows($("report"));
}
$("mPrev").addEventListener("click", () => { reportMonth = new Date(reportMonth.getFullYear(), reportMonth.getMonth() - 1, 1); renderReport(); });
$("mNext").addEventListener("click", () => { reportMonth = new Date(reportMonth.getFullYear(), reportMonth.getMonth() + 1, 1); renderReport(); });
$("printBtn").addEventListener("click", () => window.print());

function renderFamily() {
  $("famTitle").textContent = familyName || "Family";
  const owner = me.role === "owner";
  $("famList").innerHTML = members.map(m => `<div class="tx"><div><b>${esc(m.display_name)}${m.role === "owner" ? " (owner)" : ""}${m.user_id === me.user_id ? " · you" : ""}</b><span class="muted">@${esc(m.username)}</span></div>
    ${owner && m.role !== "owner" ? `<div class="row" style="flex:none;gap:6px"><button class="ghost" data-reset="${esc(m.username)}" type="button">Password</button><button class="ghost" data-remove="${esc(m.username)}" data-name="${esc(m.display_name)}" type="button" style="color:var(--red)">Remove</button></div>` : ""}</div>`).join("");
  $("famNote").textContent = "Everyone in the family sees all family expenses." + (owner ? "" : " Ask the family owner if you need a new password.");
  $("deleteNote").textContent = owner
    ? "You are the family owner. Deleting your account deletes the whole family: every member's sign-in, all expenses and the shopping list. This cannot be undone."
    : "This deletes your sign-in. Expenses you logged stay in the family list. This cannot be undone.";
  $("addMemberCard").classList.toggle("hidden", !owner);
  $("spouseCard").classList.toggle("hidden", !owner);
  $("curSelect").innerHTML = CURRENCIES.map(([c, n]) => `<option value="${c}"${c === currency ? " selected" : ""}>${c}, ${n}</option>`).join("")
    + (CURRENCIES.some(([c]) => c === currency) ? "" : `<option value="${esc(currency)}" selected>${esc(currency)}</option>`);
  $("curSelect").disabled = !owner;
  $("curSave").classList.toggle("hidden", !owner);
  $("curNote").textContent = owner ? "All amounts in the app use this currency. Pick the one your family pays in."
    : `Your family uses ${currency}. Only the family owner can change it.`;
  renderShortcutStatus();
  $("famList").querySelectorAll("[data-reset]").forEach(b => b.addEventListener("click", () => openPassword(b.dataset.reset)));
  $("famList").querySelectorAll("[data-remove]").forEach(b => b.addEventListener("click", () => openRemove(b.dataset.remove, b.dataset.name)));
}

$("curSave").addEventListener("click", async () => {
  $("curErr").textContent = "";
  const code = $("curSelect").value;
  try {
    const r = await callAccounts({ action: "set_currency", currency: code });
    currency = r.currency || code;
    applyCurrencyLabels();
    toast("Currency set to " + currency);
    render();
  } catch (err) { $("curErr").textContent = err.message; }
});

// ---------- iPhone Shortcuts connection ----------
const SHORTCUT_URL = SUPABASE_URL + "/functions/v1/log-sms";
async function renderShortcutStatus() {
  try {
    const { data } = await sb.rpc("my_shortcut_status");
    const s = data && data[0];
    $("scStatus").textContent = s ? `Connected${s.last_used_at ? ". Last message received " + fmtDate(s.last_used_at) : ". Waiting for the first message"}.` : "Not connected yet.";
    $("scMake").textContent = s ? "Get a new key" : "Get my Shortcuts key";
    $("scOff").classList.toggle("hidden", !s);
  } catch { $("scStatus").textContent = ""; }
}
$("scMake").addEventListener("click", async () => {
  try {
    const r = await callAccounts({ action: "shortcut_key" });
    $("scUrl").value = SHORTCUT_URL; $("scKey").value = r.key;
    $("scBox").classList.remove("hidden");
    renderShortcutStatus();
  } catch (err) { toast(err.message); }
});
$("scOff").addEventListener("click", async () => {
  try { await callAccounts({ action: "shortcut_off" }); $("scBox").classList.add("hidden"); $("scKey").value = ""; toast("Shortcuts turned off"); renderShortcutStatus(); }
  catch (err) { toast(err.message); }
});
document.querySelectorAll("[data-copy]").forEach(b => b.addEventListener("click", async () => {
  const v = $(b.dataset.copy).value;
  try { await navigator.clipboard.writeText(v); } catch { $(b.dataset.copy).select(); document.execCommand && document.execCommand("copy"); }
  toast("Copied");
}));

$("memberForm").addEventListener("submit", async e => {
  e.preventDefault();
  $("memberErr").textContent = ""; $("memberOk").textContent = "";
  const name = $("mName").value.trim(), u = $("mUser").value.trim().toLowerCase(), p = $("mPass").value;
  try {
    await callAccounts({ action: "add_member", displayName: name, username: u, password: p });
    $("memberOk").textContent = `${name} can now sign in as ${u}.`;
    $("memberForm").reset();
    await loadProfile(); renderFamily();
  } catch (err) { $("memberErr").textContent = err.message; }
});

// Small in-page dialogs (no browser pop-ups).
function smallDialog(html, onOk) {
  const d = document.createElement("dialog");
  d.innerHTML = `<form class="in" method="dialog">${html}<p class="err"></p><div class="row" style="margin-top:12px"><button class="ghost" value="no" type="button" data-x>Cancel</button><button class="primary" type="button" data-ok>OK</button></div></form>`;
  document.body.append(d);
  d.querySelector("[data-x]").addEventListener("click", () => d.close());
  d.querySelector("[data-ok]").addEventListener("click", async () => {
    try { await onOk(d); d.close(); } catch (err) { d.querySelector(".err").textContent = err.message; }
  });
  d.addEventListener("close", () => d.remove());
  d.showModal();
}
function openPassword(username) {
  smallDialog(`<h2>New password for ${esc(username)}</h2><label for="np">8 characters or more</label><input id="np" autocomplete="off" autocapitalize="none">`, async d => {
    await callAccounts({ action: "reset_password", username, password: d.querySelector("#np").value });
  });
}
function openRemove(username, name) {
  smallDialog(`<h2>Remove ${esc(name)}?</h2><p class="muted">They will be signed out everywhere. Their past expenses stay in the family list.</p>`, async () => {
    await callAccounts({ action: "remove_member", username });
    await loadProfile(); renderFamily();
  });
}

// ---------- delete my account (required by Apple) ----------
$("deleteMe").addEventListener("click", () => {
  const owner = me.role === "owner";
  smallDialog(`<h2>Delete your account?</h2><p class="muted">${owner ? "The whole family, all its expenses and the shopping list will be deleted for everyone." : "Your sign-in will be deleted on all devices."}</p>
    <label for="delConfirm">Type DELETE to confirm</label><input id="delConfirm" autocomplete="off" autocapitalize="characters">`, async d => {
    if (d.querySelector("#delConfirm").value.trim().toUpperCase() !== "DELETE") throw new Error("Type DELETE to confirm.");
    await callAccounts({ action: "delete_me" });
    await sb.auth.signOut({ scope: "local" }).catch(() => {});
    me = null; txs = []; items = []; members = [];
    enterLogin();
    toast("Your account was deleted.");
  });
});

// ---------- iPhone app features (only when running inside the App Store app) ----------
const Native = (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()) ? window.Capacitor.Plugins : null;
if (Native) document.documentElement.classList.add("native");

async function nativeDailyReminder() {
  const LN = Native && Native.LocalNotifications;
  if (!LN) return;
  try {
    const perm = await LN.requestPermissions();
    if (perm.display !== "granted") return;
    await LN.cancel({ notifications: [{ id: 1 }] }).catch(() => {});
    await LN.schedule({ notifications: [{ id: 1, title: "Family Money Log", body: "Did you log today's family expenses? Tap to add them.",
      schedule: { on: { hour: 21, minute: 0 }, repeats: true, allowWhileIdle: true } }] });
  } catch {}
}

async function nativeBuyReminders() {
  const LN = Native && Native.LocalNotifications;
  if (!LN) return;
  try {
    const pending = await LN.getPending();
    const old = (pending.notifications || []).filter(n => n.id >= 1000).map(n => ({ id: n.id }));
    if (old.length) await LN.cancel({ notifications: old });
    const now = new Date();
    const list = items.filter(i => !i.done && i.remind_at && new Date(i.remind_at) > now).slice(0, 60)
      .map((i, k) => ({ id: 1000 + k, title: "Time to buy: " + i.name, body: i.note || "Open Family Money Log to mark it bought.",
        schedule: i.repeat === "none" ? { at: new Date(i.remind_at), allowWhileIdle: true }
          : { at: new Date(i.remind_at), repeats: true, every: i.repeat === "weekly" ? "week" : "month", allowWhileIdle: true } }));
    if (list.length) await LN.schedule({ notifications: list });
  } catch {}
}

// Saves a CSV through the iPhone share sheet (downloads do not work inside apps).
async function nativeShareCsv(name, text) {
  const FS = Native && Native.Filesystem, SH = Native && Native.Share;
  if (!FS || !SH) return false;
  try {
    const f = await FS.writeFile({ path: name, data: text, directory: "CACHE", encoding: "utf8" });
    await SH.share({ title: name, url: f.uri });
    return true;
  } catch { return false; }
}

// ---------- edit ----------
const toLocalInput = d => { const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 16); };
function openEdit(t) {
  editing = t ? { ...t } : {
    id: crypto.randomUUID(), household_id: me.household_id, created_by: me.user_id, created_by_name: me.display_name, amount: 0, fee: null,
    direction: "moneyOut", counterparty: "", transaction_ref: null, tx_date: new Date().toISOString(), category: null, note: "",
    source: "manual", source_asset_id: null, raw_text: "", dedupe_key: "manual-" + crypto.randomUUID(), _new: true,
  };
  editCat = editing.category;
  $("editTitle").textContent = editing._new ? "New expense" : "Expense";
  $("eNote").value = editing.note || "";
  $("eAmount").value = editing.amount || "";
  $("eWho").value = editing.counterparty || "";
  $("eDate").value = toLocalInput(editing.tx_date);
  $("eMeta").textContent = editing._new ? "" : `Logged by ${editing.created_by_name || "unknown"}${editing.transaction_ref ? " · ID " + editing.transaction_ref : ""}${editing.fee != null ? " · fee " + rwf(editing.fee) : ""}`;
  $("eDelete").classList.toggle("hidden", !!editing._new);
  $("editErr").textContent = "";
  drawEditCats();
  $("editDlg").showModal();
}
function drawEditCats() {
  $("editCat").innerHTML = [...CATS, { id: null, label: "Not tagged" }].map(c => `<button type="button" data-c="${c.id ?? ""}" class="${editCat === c.id ? "on" : ""}">${c.label}</button>`).join("");
  $("editCat").querySelectorAll("button").forEach(b => b.addEventListener("click", () => { editCat = b.dataset.c || null; drawEditCats(); }));
}
$("eCancel").addEventListener("click", () => $("editDlg").close());
$("eSave").addEventListener("click", async () => {
  const amount = Number($("eAmount").value);
  if (!(amount > 0)) { $("editErr").textContent = "Enter an amount."; return; }
  const row = { amount, direction: "moneyOut", counterparty: $("eWho").value.trim() || null, note: $("eNote").value.trim(),
    category: editCat, tx_date: new Date($("eDate").value).toISOString() };
  let error;
  if (editing._new) {
    const { _new, ...base } = editing;
    const full = { ...base, ...row };
    ({ error } = await sb.from("transactions").insert(full));
    if (!error) txs.unshift(full);
  } else {
    ({ error } = await sb.from("transactions").update(row).eq("id", editing.id));
    if (!error) Object.assign(txs.find(t => t.id === editing.id), row);
  }
  if (error) { $("editErr").textContent = "Could not save. Check your internet and try again."; return; }
  txs.sort((a, b) => new Date(b.tx_date) - new Date(a.tx_date));
  $("editDlg").close();
  toast("Saved");
  render();
});
$("eDelete").addEventListener("click", () => {
  const id = editing.id;
  $("editDlg").close();
  smallDialog(`<h2>Delete this expense?</h2><p class="muted">It is removed for the whole family.</p>`, async () => {
    const { error } = await sb.from("transactions").delete().eq("id", id);
    if (error) throw new Error("Could not delete. Check your internet.");
    txs = txs.filter(t => t.id !== id);
    render();
  });
});
$("addManual").addEventListener("click", () => openEdit(null));

// ---------- CSV ----------
function csv(list, name) {
  const head = ["Date", "Logged by", `Amount (${currency})`, `Fee (${currency})`, "Category", "Other party", "Transaction ID", "Note", "Source"];
  const rows = list.slice().sort((a, b) => new Date(a.tx_date) - new Date(b.tx_date)).map(t => [
    new Date(t.tx_date).toLocaleString("en-GB"), t.created_by_name || "",
    Number(t.amount), t.fee ?? "", catOf(t.category)?.label || "Not tagged", t.counterparty || "", t.transaction_ref || "", t.note || "", t.source]);
  const text = [head, ...rows].map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
  if (Native) { nativeShareCsv(name + ".csv", text); return; }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  a.download = name + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
$("csvAll").addEventListener("click", () => csv(txs, "Family-Money-Log-" + new Date().toISOString().slice(0, 10)));
$("csvMonth").addEventListener("click", () => {
  const m = reportMonth;
  csv(monthTxs(m), `Family-Money-Log-${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, "0")}`);
});

// ---------- things to buy ----------
async function loadItems() {
  const { data, error } = await sb.from("shopping_items").select("*").order("created_at", { ascending: false }).limit(500);
  if (error) throw error;
  items = data;
}
const isDue = it => !it.done && it.remind_at && new Date(it.remind_at) <= new Date();
const fmtWhen = d => new Date(d).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const repeatLabel = { none: "", weekly: "every week", monthly: "every month" };

function nextDate(d, repeat) {
  const x = new Date(d), now = new Date();
  do {
    if (repeat === "weekly") x.setDate(x.getDate() + 7);
    else x.setMonth(x.getMonth() + 1);
  } while (x <= now);
  return x;
}

function renderDue() {
  if (!me) return;
  const due = items.filter(isDue);
  $("buyBadge").textContent = due.length;
  $("buyBadge").classList.toggle("hidden", !due.length);
  $("dueBar").classList.toggle("hidden", !due.length);
  $("dueText").textContent = due.length === 1 ? `Time to buy: ${due[0].name}` : `${due.length} things are due to buy`;
}
$("dueGo").addEventListener("click", () => show("buy"));

function itemRow(it) {
  const when = it.remind_at ? `<span class="${isDue(it) ? "due" : "muted"}">${isDue(it) ? "Due " : "Reminder "}${esc(fmtWhen(it.remind_at))}${it.repeat !== "none" ? ", " + repeatLabel[it.repeat] : ""}</span><br>` : "";
  const by = it.done ? `Bought by ${esc(it.done_by_name || "")} ${it.done_at ? esc(fmtWhen(it.done_at)) : ""}` : `Added by ${esc(it.created_by_name || "")}`;
  return `<div class="item" data-id="${esc(it.id)}">
    <button type="button" class="done ${it.done ? "on" : ""}" data-done="${esc(it.id)}" aria-label="${it.done ? "Mark as not bought" : "Mark as bought"}">✓</button>
    <div class="txt"><b>${esc(it.name)}</b>${it.note ? `<br><span class="muted">${esc(it.note)}</span>` : ""}<br>${when}<span class="muted">${by}</span>
     ${it.done ? "" : `<div class="acts">${it.remind_at ? `<button type="button" class="ghost" data-cal="${esc(it.id)}">Add reminder to my phone</button>` : ""}<button type="button" class="ghost" data-del="${esc(it.id)}" style="color:var(--red)">Remove</button></div>`}</div></div>`;
}

function renderBuy() {
  const open = items.filter(i => !i.done).sort((a, b) => {
    if (!!a.remind_at !== !!b.remind_at) return a.remind_at ? -1 : 1;
    return a.remind_at ? new Date(a.remind_at) - new Date(b.remind_at) : new Date(b.created_at) - new Date(a.created_at);
  });
  const done = items.filter(i => i.done).sort((a, b) => new Date(b.done_at) - new Date(a.done_at)).slice(0, 20);
  $("toBuyTitle").textContent = open.length ? `To buy (${open.length})` : "To buy";
  $("toBuy").innerHTML = open.length ? open.map(itemRow).join("") : `<p class="muted">Nothing to buy right now. Add something above.</p>`;
  $("bought").innerHTML = done.length ? done.map(itemRow).join("") : `<p class="muted">Bought items show here.</p>`;
  document.querySelectorAll("#v-buy [data-done]").forEach(b => b.addEventListener("click", () => toggleDone(b.dataset.done)));
  document.querySelectorAll("#v-buy [data-cal]").forEach(b => b.addEventListener("click", () => addToCalendar(items.find(i => i.id === b.dataset.cal))));
  document.querySelectorAll("#v-buy [data-del]").forEach(b => b.addEventListener("click", () => {
    const it = items.find(i => i.id === b.dataset.del);
    smallDialog(`<h2>Remove ${esc(it.name)}?</h2><p class="muted">It is removed from the family list.</p>`, async () => {
      const { error } = await sb.from("shopping_items").delete().eq("id", it.id);
      if (error) throw new Error("Could not remove. Check your internet.");
      items = items.filter(i => i.id !== it.id); render();
      if (Native) nativeBuyReminders();
    });
  }));
}

async function toggleDone(id) {
  const it = items.find(i => i.id === id);
  if (!it) return;
  if (!it.done && it.repeat !== "none" && it.remind_at) {
    // Repeating item: record that it was bought, then move the reminder to the next time.
    const next = nextDate(it.remind_at, it.repeat).toISOString();
    const boughtCopy = { household_id: me.household_id, created_by: me.user_id, created_by_name: it.created_by_name, name: it.name, note: it.note,
      remind_at: null, repeat: "none", done: true, done_at: new Date().toISOString(), done_by_name: me.display_name };
    const [{ data: copy }, { error }] = await Promise.all([
      sb.from("shopping_items").insert(boughtCopy).select().single(),
      sb.from("shopping_items").update({ remind_at: next }).eq("id", id),
    ]);
    if (!error) { it.remind_at = next; if (copy) items.unshift(copy); toast(`Bought. Next reminder ${fmtWhen(next)}`); render(); return; }
  } else {
    const patch = it.done ? { done: false, done_at: null, done_by_name: null } : { done: true, done_at: new Date().toISOString(), done_by_name: me.display_name };
    const { error } = await sb.from("shopping_items").update(patch).eq("id", id);
    if (!error) Object.assign(it, patch);
  }
  toast(it.done ? `Bought: ${it.name}` : `Back on the list: ${it.name}`);
  if (Native) nativeBuyReminders();
  render();
}

$("buyForm").addEventListener("submit", async e => {
  e.preventDefault();
  $("buyErr").textContent = "";
  const name = $("bName").value.trim();
  if (!name) { $("buyErr").textContent = "Type what to buy."; return; }
  const when = $("bWhen").value ? new Date($("bWhen").value).toISOString() : null;
  const repeat = $("bRepeat").value;
  if (repeat !== "none" && !when) { $("buyErr").textContent = "Choose a reminder date for a repeating item."; return; }
  const row = { household_id: me.household_id, created_by: me.user_id, created_by_name: me.display_name, name, note: $("bNote").value.trim(), remind_at: when, repeat };
  const { data, error } = await sb.from("shopping_items").insert(row).select().single();
  if (error) { $("buyErr").textContent = "Could not save. Check your internet and try again."; return; }
  items.unshift(data);
  $("buyForm").reset();
  toast(`Added: ${data.name}`);
  render();
  if (when) addToCalendar(data);
});

// Puts the reminder in the phone's Calendar (with an alert), so it rings even when the app is closed.
function addToCalendar(it) {
  if (!it || !it.remind_at) return;
  if (Native) { nativeBuyReminders(); toast("Reminder set on this phone"); return; }
  const fmt = d => new Date(d).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const end = new Date(new Date(it.remind_at).getTime() + 30 * 60000);
  const escIcs = t => String(t || "").replace(/[\\;,]/g, m => "\\" + m).replace(/\n/g, " ");
  const rrule = it.repeat === "weekly" ? "RRULE:FREQ=WEEKLY\r\n" : it.repeat === "monthly" ? "RRULE:FREQ=MONTHLY\r\n" : "";
  const ics = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Family Money Log//EN\r\nBEGIN:VEVENT\r\n" +
    `UID:${it.id}@momolog\r\nDTSTAMP:${fmt(new Date())}\r\nDTSTART:${fmt(it.remind_at)}\r\nDTEND:${fmt(end)}\r\n${rrule}` +
    `SUMMARY:Buy: ${escIcs(it.name)}\r\nDESCRIPTION:${escIcs(it.note)} (Family Money Log)\r\nURL:https://family-money-log.pages.dev\r\n` +
    "BEGIN:VALARM\r\nACTION:DISPLAY\r\nDESCRIPTION:Time to buy\r\nTRIGGER:PT0M\r\nEND:VALARM\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([ics], { type: "text/calendar" }));
  a.download = "buy-" + it.name.replace(/[^a-z0-9]+/gi, "-").slice(0, 30) + ".ics";
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ---------- cloud paper reader (Claude, through the read-paper function) ----------
async function shrinkImage(file) {
  const img = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.85).split(",")[1];
}

async function readPaper(file, hint) {
  const image = await withTimeout(shrinkImage(file), 20000, "Could not open that picture. Try another photo.");
  let token = accessToken;
  if (!token) {
    const { data } = await withTimeout(sb.auth.getSession(), 8000, "Please sign in again.");
    token = data.session && data.session.access_token;
  }
  if (!token) throw new Error("Please sign in again.");
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 60000);
  let res;
  try {
    res = await fetch(SUPABASE_URL + "/functions/v1/read-paper", {
      method: "POST", signal: ctl.signal,
      headers: { "Content-Type": "application/json", apikey: SUPABASE_KEY, Authorization: "Bearer " + token },
      body: JSON.stringify({ image, mediaType: "image/jpeg", hint, currency }),
    });
  } catch {
    throw new Error("The paper reader took too long or there is no internet. Try again.");
  } finally {
    clearTimeout(timer);
  }
  let data = {};
  try { data = await res.json(); } catch {}
  if (data.error) throw new Error(data.error);
  if (!res.ok) throw new Error("Could not read the picture right now. Try again in a moment.");
  return data;
}

// On-phone reader, used only if the cloud reader is not available.
async function readLinesOnPhone(file) {
  const worker = await Tesseract.createWorker("eng");
  const { data } = await worker.recognize(file);
  await worker.terminate();
  const seen = new Set();
  return data.text.split(/\n+/)
    .map(l => l.replace(/^[\s\-\*\u2022\d.)\]]+/, "").replace(/[|_~]+/g, " ").replace(/\s{2,}/g, " ").trim())
    .filter(l => l.length >= 2 && /[a-z]/i.test(l) && l.length <= 80)
    .filter(l => { const k = l.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, 40).map(name => ({ name, note: "" }));
}

function confirmItems(found, msgEl) {
  smallDialog(`<h2>Things to buy (${found.length})</h2><p class="muted">Untick anything wrong. Tap a name or note to fix it.</p>
    ${found.map((t, i) => `<div style="margin:8px 0;padding-top:8px;border-top:1px solid var(--line)"><div class="row"><input type="checkbox" checked id="pk${i}" style="width:24px;height:24px;flex:none"><input id="pt${i}" value="${esc(t.name)}"></div>
      <input id="pn${i}" value="${esc(t.note || "")}" placeholder="Note" style="margin-top:6px"></div>`).join("")}`,
    async d => {
      const rows = found.map((_, i) => ({ on: d.querySelector("#pk" + i).checked, name: d.querySelector("#pt" + i).value.trim(), note: d.querySelector("#pn" + i).value.trim() }))
        .filter(x => x.on && x.name)
        .map(x => ({ household_id: me.household_id, created_by: me.user_id, created_by_name: me.display_name, name: x.name.slice(0, 120), note: x.note, remind_at: null, repeat: "none" }));
      if (!rows.length) return;
      const { data: saved, error } = await sb.from("shopping_items").insert(rows).select();
      if (error) throw new Error("Could not save. Check your internet and try again.");
      items = saved.concat(items);
      msgEl.textContent = `Added ${saved.length} item(s) to the Buy list.`;
      render();
    });
}

function confirmTransactions(all, msgEl) {
  const list = all.filter(t => t.direction !== "moneyIn");
  if (!list.length) { msgEl.textContent = "This paper only shows money received. Family Money Log keeps expenses only."; return; }
  const today = new Date().toISOString().slice(0, 10);
  smallDialog(`<h2>Expenses found (${list.length})</h2><p class="muted">Check each one. Untick anything wrong.</p>
    ${list.map((t, i) => `<div style="margin:8px 0;padding-top:8px;border-top:1px solid var(--line)">
      <div class="row"><input type="checkbox" checked id="tk${i}" style="width:24px;height:24px;flex:none"><input id="ta${i}" type="number" step="any" inputmode="decimal" value="${esc(t.amount || "")}" placeholder="Amount ${currency}"></div>
      <div class="row" style="margin-top:6px">
       <select id="tc${i}"><option value="">Not tagged</option>${CATS.map(c => `<option value="${c.id}"${t.category === c.id ? " selected" : ""}>${c.label}</option>`).join("")}</select></div>
      <input id="tw${i}" value="${esc(t.counterparty || "")}" placeholder="Shop or person" style="margin-top:6px">
      <div class="row" style="margin-top:6px"><input id="tt${i}" type="date" value="${esc(/^\d{4}-\d{2}-\d{2}$/.test(t.date || "") ? t.date : today)}"><input id="tn${i}" value="${esc(t.note || "")}" placeholder="What for"></div></div>`).join("")}`,
    async d => {
      const rows = [];
      list.forEach((_, i) => {
        if (!d.querySelector("#tk" + i).checked) return;
        const amount = Number(d.querySelector("#ta" + i).value);
        if (!(amount > 0)) return;
        const day = d.querySelector("#tt" + i).value || today;
        rows.push({ id: crypto.randomUUID(), household_id: me.household_id, created_by: me.user_id, created_by_name: me.display_name,
          amount, fee: null, direction: "moneyOut", counterparty: d.querySelector("#tw" + i).value.trim() || null,
          transaction_ref: null, tx_date: new Date(day + "T12:00:00+02:00").toISOString(), category: d.querySelector("#tc" + i).value || null,
          note: d.querySelector("#tn" + i).value.trim(), source: "paper", source_asset_id: null, raw_text: "", dedupe_key: "paper-" + crypto.randomUUID() });
      });
      if (!rows.length) return;
      const { error } = await sb.from("transactions").insert(rows);
      if (error) throw new Error("Could not save. Check your internet and try again.");
      txs = rows.concat(txs).sort((a, b) => new Date(b.tx_date) - new Date(a.tx_date));
      msgEl.textContent = "";
      toast(`Saved ${rows.length} expense(s) from the paper.`);
      render();
    });
}

async function handlePaper(file, hint, msgEl, btn) {
  msgEl.textContent = "Reading the paper...";
  btn.disabled = true;
  try {
    const res = await readPaper(file, hint);
    msgEl.textContent = "";
    if (res.kind === "money" && res.transactions.length) confirmTransactions(res.transactions, msgEl);
    else if (res.items.length) confirmItems(res.items, msgEl);
    else msgEl.textContent = "Nothing readable was found. Try a clearer, brighter photo.";
  } catch (err) {
    if (hint === "shopping") {
      msgEl.textContent = err.message + " Reading on the phone instead...";
      try {
        const found = await readLinesOnPhone(file);
        msgEl.textContent = "";
        if (found.length) confirmItems(found, msgEl); else msgEl.textContent = "No items found. Try a clearer photo.";
      } catch { msgEl.textContent = err.message; }
    } else {
      msgEl.textContent = err.message;
    }
  } finally {
    btn.disabled = false;
  }
}

$("pickList").addEventListener("click", () => $("listPic").click());
$("listPic").addEventListener("change", e => { const f = e.target.files[0]; e.target.value = ""; if (f) handlePaper(f, "shopping", $("picMsg"), $("pickList")); });
$("pickPaper").addEventListener("click", () => $("paperPic").click());
$("paperPic").addEventListener("change", e => { const f = e.target.files[0]; e.target.value = ""; if (f) handlePaper(f, "money", $("paperMsg"), $("pickPaper")); });

// ---------- invite spouse ----------
$("spouseForm").addEventListener("submit", async e => {
  e.preventDefault();
  $("spouseErr").textContent = "";
  const name = $("sName").value.trim(), u = $("sUser").value.trim().toLowerCase(), p = $("sPass").value;
  if (!name) { $("spouseErr").textContent = "Enter your spouse's name."; return; }
  if (p.length < 8) { $("spouseErr").textContent = "The password needs 8 characters or more."; return; }
  if (p !== $("sPass2").value) { $("spouseErr").textContent = "The two passwords are not the same. Type them again."; return; }
  try {
    await callAccounts({ action: "add_member", displayName: name, username: u, password: p });
    const msg = `Hi ${name}, I added you to our Family Money Log, where we track our family expenses and shopping list together.\n\n` +
      `Open: https://family-money-log.pages.dev\nUsername: ${u}\nPassword: ${p}\n\n` +
      `On iPhone: open the link in Safari, tap Share, then Add to Home Screen.`;
    $("inviteText").value = msg;
    $("inviteWa").href = "https://wa.me/?text=" + encodeURIComponent(msg);
    $("inviteOk").textContent = `${name}'s account is ready. Send them this message:`;
    $("inviteBox").classList.remove("hidden");
    $("spouseForm").reset();
    await loadProfile(); renderFamily();
  } catch (err) { $("spouseErr").textContent = err.message; }
});
$("inviteCopy").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText($("inviteText").value); $("inviteCopy").textContent = "Copied"; }
  catch { $("inviteText").select(); }
});

// ---------- start ----------
document.addEventListener("visibilitychange", async () => {
  if (document.visibilityState === "visible" && me) { try { await Promise.all([loadTxs(), loadItems()]); render(); } catch {} }
});
(async () => {
  const { data: { session } } = await sb.auth.getSession();
  if (session) { try { await start(); return; } catch {} }
  enterLogin();
})();
}
