// MoMo Log accounts: create a family, add family members, reset a member's password, remove a member.
// Usernames are turned into hidden emails (username@momolog.app) because Supabase sign-in needs an email.
// Deploy with verify_jwt = false: "register" has no signed-in user yet, so the function checks tokens itself.
import { createClient } from "npm:@supabase/supabase-js@2";

const EMAIL_DOMAIN = "momolog.app";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function reply(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}

// New Supabase projects give secret keys in SUPABASE_SECRET_KEYS; older ones give SUPABASE_SERVICE_ROLE_KEY.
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

async function sha256(s: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, "0")).join("");
}

const usernameOk =(u: unknown) => typeof u === "string" && /^[a-z0-9._-]{3,30}$/.test(u);
const passwordOk = (p: unknown) => typeof p === "string" && p.length >= 8 && p.length <= 72;
const nameOk = (n: unknown) => typeof n === "string" && n.trim().length >= 1 && n.trim().length <= 60;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return reply({ ok: true });
  if (req.method !== "POST") return reply({ error: "Use POST." }, 405);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, serviceKey(), {
    auth: { persistSession: false },
  });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return reply({ error: "Bad request." }, 400);
  }
  const action = body.action;
  const username = typeof body.username === "string" ? body.username.trim().toLowerCase() : "";

  async function createUser(password: string) {
    const { data, error } = await admin.auth.admin.createUser({
      email: `${username}@${EMAIL_DOMAIN}`,
      password,
      email_confirm: true,
    });
    if (error || !data.user) {
      const taken = (error?.message ?? "").toLowerCase().includes("already");
      throw new Error(taken ? "That username is already taken." : "Could not create the account.");
    }
    return data.user.id;
  }

  async function caller() {
    const token = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
    const { data } = await admin.auth.getUser(token);
    if (!data.user) return null;
    const { data: m } = await admin.from("members").select("household_id, role").eq("user_id", data.user.id).single();
    return m ? { id: data.user.id, household: m.household_id as string, role: m.role as string } : null;
  }

  try {
    if (action === "register") {
      if (!usernameOk(username)) return reply({ error: "Username: 3 to 30 small letters, numbers, dot, dash or underscore." });
      if (!passwordOk(body.password)) return reply({ error: "Password must be at least 8 characters." });
      if (!nameOk(body.displayName) || !nameOk(body.familyName)) return reply({ error: "Enter your name and a family name." });

      const userId = await createUser(body.password as string);
      const { data: h, error: hErr } = await admin.from("households")
        .insert({ name: (body.familyName as string).trim(), owner_id: userId }).select("id").single();
      if (hErr || !h) {
        await admin.auth.admin.deleteUser(userId);
        return reply({ error: "Could not create the family." });
      }
      await admin.from("members").insert({
        user_id: userId, household_id: h.id, username, display_name: (body.displayName as string).trim(), role: "owner",
      });
      return reply({ ok: true });
    }

    const me = await caller();
    if (!me) return reply({ error: "Please sign in again." }, 401);

    // Anyone can delete their own account (Apple requires this). The owner deleting means the whole family is deleted.
    if (action === "delete_me") {
      if (me.role === "owner") {
        const { data: fam } = await admin.from("members").select("user_id").eq("household_id", me.household);
        for (const m of fam ?? []) {
          if (m.user_id !== me.id) await admin.auth.admin.deleteUser(m.user_id);
        }
        await admin.from("households").delete().eq("id", me.household);
      }
      const { error } = await admin.auth.admin.deleteUser(me.id);
      return error ? reply({ error: "Could not delete the account. Try again." }) : reply({ ok: true });
    }

    // iPhone Shortcuts: each person can make (or replace) their own secret key. Only its hash is stored.
    if (action === "shortcut_key") {
      const bytes = crypto.getRandomValues(new Uint8Array(24));
      const key = "fml_" + btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      const hash = await sha256(key);
      const { error } = await admin.from("shortcut_keys")
        .upsert({ user_id: me.id, household_id: me.household, key_hash: hash, created_at: new Date().toISOString(), last_used_at: null });
      return error ? reply({ error: "Could not make the Shortcuts key." }) : reply({ ok: true, key });
    }
    if (action === "shortcut_off") {
      await admin.from("shortcut_keys").delete().eq("user_id", me.id);
      return reply({ ok: true });
    }

    if (me.role !== "owner") return reply({ error: "Only the family owner can manage accounts." }, 403);

    if (action === "set_currency") {
      const code = typeof body.currency === "string" ? body.currency.trim().toUpperCase() : "";
      if (!/^[A-Z]{3}$/.test(code)) return reply({ error: "Choose a currency." });
      const { error } = await admin.from("households").update({ currency: code }).eq("id", me.household);
      return error ? reply({ error: "Could not change the currency." }) : reply({ ok: true, currency: code });
    }

    if (action === "add_member") {
      if (!usernameOk(username)) return reply({ error: "Username: 3 to 30 small letters, numbers, dot, dash or underscore." });
      if (!passwordOk(body.password)) return reply({ error: "Password must be at least 8 characters." });
      if (!nameOk(body.displayName)) return reply({ error: "Enter the person's name." });
      const userId = await createUser(body.password as string);
      const { error } = await admin.from("members").insert({
        user_id: userId, household_id: me.household, username, display_name: (body.displayName as string).trim(), role: "member",
      });
      if (error) {
        await admin.auth.admin.deleteUser(userId);
        return reply({ error: "Could not add the member." });
      }
      return reply({ ok: true });
    }

    // The next actions work only on members of the owner's own family.
    const { data: target } = await admin.from("members").select("user_id, role")
      .eq("username", username).eq("household_id", me.household).single();
    if (!target) return reply({ error: "No member with that username in your family." });

    if (action === "reset_password") {
      if (!passwordOk(body.password)) return reply({ error: "Password must be at least 8 characters." });
      const { error } = await admin.auth.admin.updateUserById(target.user_id, { password: body.password as string });
      return error ? reply({ error: "Could not change the password." }) : reply({ ok: true });
    }

    if (action === "remove_member") {
      if (target.role === "owner") return reply({ error: "The owner cannot be removed." });
      const { error } = await admin.auth.admin.deleteUser(target.user_id);
      return error ? reply({ error: "Could not remove the member." }) : reply({ ok: true });
    }

    return reply({ error: "Unknown action." }, 400);
  } catch (e) {
    return reply({ error: e instanceof Error ? e.message : "Something went wrong." });
  }
});
