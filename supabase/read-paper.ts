// MoMo Log cloud paper reader: reads a photo of a shopping list, receipt or notebook page with Claude.
// The Anthropic key stays in Supabase secrets (ANTHROPIC_API_KEY) and never reaches the phone.
// Deploy with verify_jwt = false; this function checks the signed-in family member itself.
import { createClient } from "npm:@supabase/supabase-js@2";

const MODEL = "claude-sonnet-5-5";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const reply = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

function serviceKey(): string {
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (legacy) return legacy;
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    return (keys.default ?? Object.values(keys)[0] ?? "") as string;
  } catch {
    return "";
  }
}

const PROMPT = `You read photos of paper for a family's money app. The paper may be handwritten or printed,
in any language. Amounts are in {CURRENCY} unless written otherwise.

Decide what the paper is:
- "shopping": a list of things to buy.
- "money": receipts, invoices, or notebook/ledger lines recording money paid or received.

Today's date is {TODAY}. Return ONLY JSON, no other text, in this exact shape:
{"kind":"shopping"|"money",
 "items":[{"name":"string","note":"quantity or detail, or empty"}],
 "transactions":[{"amount":number,"direction":"moneyOut"|"moneyIn"|"unknown","counterparty":"shop or person, or empty",
   "date":"YYYY-MM-DD or empty","note":"what it was for, short","category":"family"|"work"|""}]}

Rules: fill "items" only for shopping, "transactions" only for money. For a receipt, give ONE transaction with the
total (not every line), and put the main things bought in the note. Never invent numbers or names you cannot read;
leave a field empty instead. Use "category" only when the paper makes it clear (for example a business receipt = work).
Write amounts as plain numbers without commas.`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return reply({ ok: true });
  if (req.method !== "POST") return reply({ error: "Use POST." }, 405);

  const apiKey = (Deno.env.get("ANTHROPIC_API_KEY") ?? "").trim().replace(/^["']+|["']+$/g, "").trim();
  if (!apiKey) return reply({ error: "The paper reader is not set up yet (missing ANTHROPIC_API_KEY)." });
  if (!apiKey.startsWith("sk-ant-")) {
    console.error("ANTHROPIC_API_KEY does not start with sk-ant- (length " + apiKey.length + ")");
    return reply({ error: "The saved key does not look like an Anthropic API key. It should start with sk-ant-." });
  }

  // Only signed-in family members may use it.
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, serviceKey(), { auth: { persistSession: false } });
  const token = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
  const { data: u } = await admin.auth.getUser(token);
  if (!u.user) return reply({ error: "Please sign in again." }, 401);
  const { data: member } = await admin.from("members").select("household_id").eq("user_id", u.user.id).single();
  if (!member) return reply({ error: "Please sign in again." }, 401);

  let body: { image?: string; mediaType?: string; hint?: string; currency?: string };
  try {
    body = await req.json();
  } catch {
    return reply({ error: "Bad request." }, 400);
  }
  const image = body.image ?? "";
  const mediaType = ["image/jpeg", "image/png", "image/webp"].includes(body.mediaType ?? "") ? body.mediaType! : "image/jpeg";
  if (!image || image.length > 6_000_000) return reply({ error: "The picture is missing or too large." }, 400);

  const today = new Date().toISOString().slice(0, 10);
  const hint = body.hint === "shopping" ? "\nThe person said this is a shopping list." :
    body.hint === "money" ? "\nThe person said this is a receipt or money record." : "";

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 2000,
      messages: [{
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: mediaType, data: image } },
          { type: "text", text: PROMPT.replace("{TODAY}", today).replace("{CURRENCY}", /^[A-Z]{3}$/.test(body.currency ?? "") ? body.currency! : "RWF") + hint },
        ],
      }],
    }),
  });

  if (!res.ok) {
    const detail = await res.text();
    console.error("Anthropic error", res.status, detail.slice(0, 500));
    if (res.status === 401) return reply({ error: "The Anthropic API key was not accepted. Check the key in Supabase secrets." });
    if (res.status === 400 && detail.includes("credit")) return reply({ error: "The Anthropic account has no credit left. Add credit at console.anthropic.com." });
    return reply({ error: "Could not read the picture right now. Try again in a moment." });
  }

  const out = await res.json();
  const text: string = (out.content ?? []).filter((c: { type: string }) => c.type === "text").map((c: { text: string }) => c.text).join("");
  const json = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  try {
    const parsed = JSON.parse(json);
    return reply({
      ok: true,
      kind: parsed.kind === "money" ? "money" : "shopping",
      items: Array.isArray(parsed.items) ? parsed.items.slice(0, 60) : [],
      transactions: Array.isArray(parsed.transactions) ? parsed.transactions.slice(0, 60) : [],
    });
  } catch {
    return reply({ error: "Could not understand the picture. Try a clearer, brighter photo." });
  }
});
