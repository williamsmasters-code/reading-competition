// Supabase Edge Function: admin-users  (deployed on the live project; Daniel approves each redeploy)
// Lets the signed-in SITE ADMIN create login accounts and reset passwords.
// The service role key is read from the function's environment on Supabase's
// servers (SUPABASE_SERVICE_ROLE_KEY is provided automatically). It never goes
// to the website.
//
// Deploy:  supabase functions deploy admin-users --project-ref <PROJECT-REF>
// Optional secret: supabase secrets set ALLOWED_ORIGINS="https://williamsmasters-code.github.io" --project-ref <PROJECT-REF>
//
// Request (POST JSON, with the admin's normal Authorization: Bearer <access token>):
//   {action:"create_user", username?, email?, password, full_name, role:"judge"|"head_judge"|"site_admin", add_to_panel?:true, send_email?:true}
//      A username, an email, or both. With a username and no email the account gets a hidden
//      login email <username>@mcrc.local (pre-confirmed, never emailed, never shown on the site).
//   {action:"set_username", user_id, username}   username "" removes it (only if the account has a real email).
//      For a username-only account the hidden login email changes with it.
//   {action:"reset_password", user_id, password, send_email?:true}
//
// Login emails: the password the Site Admin types works at once and keeps working until the
// person changes it. With send_email the person also gets ONE email from Supabase's built-in
// mailer (the "Reset Password" template, see supabase/email-templates/): the site link, their
// login email, their role, and an optional "Choose your own password" link. The password is
// never in the email. A recovery link does not change or cancel the password. Built-in email
// allows only about 2 emails an hour; when that limit is hit the account/password change still
// happens and the reply says the email was not sent.
//   {action:"update_email", user_id, email}   email "" removes a real email from an account that has a username.
//   {action:"set_active", user_id, active:true|false}
//   {action:"delete_user", user_id}
import { createClient } from "npm:@supabase/supabase-js@2";

const ROLES = ["site_admin", "head_judge", "judge"];
// Usernames: same rule as supabase/09_usernames.sql and site/js/core.js.
const USERNAME_RE = /^[a-z0-9._-]{3,30}$/;
const HIDDEN_DOMAIN = "mcrc.local";
const hiddenEmail = (u: string) => `${u}@${HIDDEN_DOMAIN}`;
const isHidden = (e: string | null | undefined) => !!e && e.toLowerCase().endsWith("@" + HIDDEN_DOMAIN);
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const USERNAME_MSG = "Usernames use 3 to 30 lowercase letters, numbers, dots, dashes or underscores (no spaces).";
const ROLE_LABEL: Record<string, string> = { site_admin: "Site Admin", head_judge: "Head Judge", judge: "Judge" };
// Where the "Choose your own password" link lands (login.html handles type=recovery links).
const SITE = (Deno.env.get("SITE_URL") ?? "https://williamsmasters-code.github.io/reading-competition/").replace(/\/?$/, "/");
const RATE_MSG = "The account change is saved, but the login email was not sent: Supabase's built-in email only allows about 2 emails an hour, and that limit has been reached. " +
  "Tell the person their email and password yourself, or use Reset password with \"Send login email\" later.";
// Supabase's built-in email only delivers to members of the Supabase organization's team
// (until custom SMTP is set up). Other addresses fail with email_address_not_authorized.
const NOT_AUTH_MSG = "The account change is saved, but the login email was not sent: Supabase's built-in email only delivers to people on the Supabase project's team. " +
  "Tell the person their email and password yourself. (Setting up a custom email sender in Supabase removes this limit.)";
const isRateLimit = (e: { status?: number; code?: string; message?: string } | null) =>
  !!e && (e.status === 429 || /rate.?limit|over_email_send_rate_limit|only request this after/i.test(`${e.code ?? ""} ${e.message ?? ""}`));
const allowed = (Deno.env.get("ALLOWED_ORIGINS") ?? "https://williamsmasters-code.github.io,http://localhost:8000,http://127.0.0.1:8000,http://127.0.0.1:8766,http://127.0.0.1:8767")
  .split(",").map((s) => s.trim()).filter(Boolean);

function cors(origin: string | null) {
  const o = origin && allowed.includes(origin) ? origin : allowed[0];
  return {
    "Access-Control-Allow-Origin": o,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

// Supabase injects the new-style key dictionaries (SUPABASE_PUBLISHABLE_KEYS / SUPABASE_SECRET_KEYS)
// and, on projects that still have them, the legacy SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY.
// Use the new "default" key when present, otherwise the legacy one. Neither ever reaches the browser.
function envKey(dictName: string, legacyName: string): string {
  try {
    const d = JSON.parse(Deno.env.get(dictName) ?? "{}") as Record<string, string>;
    if (d && typeof d.default === "string" && d.default) return d.default;
  } catch { /* fall through */ }
  return Deno.env.get(legacyName) ?? "";
}

Deno.serve(async (req) => {
  const h = cors(req.headers.get("Origin"));
  const out = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { ...h, "Content-Type": "application/json" } });
  if (req.method === "OPTIONS") return new Response("ok", { headers: h });
  if (req.method !== "POST") return out(405, { error: "Use POST." });

  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = envKey("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY");
  const service = envKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anon || !service) return out(500, { error: "The account helper is not set up yet." });
  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) return out(401, { error: "Please sign in again." });

  // Who is calling? (verified by Supabase Auth from their access token)
  const asUser = createClient(url, anon, { global: { headers: { Authorization: authHeader } }, auth: { persistSession: false } });
  const { data: who, error: whoErr } = await asUser.auth.getUser();
  if (whoErr || !who?.user) return out(401, { error: "Please sign in again." });

  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: me } = await admin.from("profiles").select("role, active").eq("id", who.user.id).maybeSingle();
  if (!me || me.role !== "site_admin" || !me.active) return out(403, { error: "Only the Site Admin can manage accounts." });

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return out(400, { error: "Bad request." }); }
  const action = String(body.action ?? "");
  const log = (a: string, detail: Record<string, unknown>) =>
    admin.from("audit_log").insert({ actor: who.user.id, action: a, detail });
  // One email through Supabase's built-in mailer ("Reset Password" template). It only signs the
  // person in to choose a password if they click it; their current password keeps working.
  const mailer = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false, flowType: "implicit" } });
  type Mail = { sent: boolean; warning?: string; skipped?: boolean };
  const sendLoginEmail = async (email: string, reason: "new_account" | "password_reset"): Promise<Mail> => {
    const { error } = await mailer.auth.resetPasswordForEmail(email, { redirectTo: SITE + "login.html?from=" + reason });
    if (!error) return { sent: true };
    if (isRateLimit(error)) return { sent: false, warning: RATE_MSG };
    if (/not.?authori[sz]ed|email_address_not_authorized/i.test(`${error.code ?? ""} ${error.message ?? ""}`)) return { sent: false, warning: NOT_AUTH_MSG };
    return { sent: false, warning: "The account change is saved, but the login email could not be sent (" + error.message + "). Tell the person their email and password yourself." };
  };

  try {
    if (action === "create_user") {
      const username = String(body.username ?? "").trim().toLowerCase();
      let email = String(body.email ?? "").trim().toLowerCase();
      const password = String(body.password ?? "");
      const full_name = String(body.full_name ?? "").trim().slice(0, 100);
      const role = String(body.role ?? "judge");
      if (!username && !email) return out(400, { error: "Type a username or an email (or both)." });
      if (username && !USERNAME_RE.test(username)) return out(400, { error: USERNAME_MSG });
      if (email && !EMAIL_RE.test(email)) return out(400, { error: "Type a valid email address." });
      if (email && isHidden(email)) return out(400, { error: "Emails ending in @" + HIDDEN_DOMAIN + " are reserved. Leave the email empty instead." });
      if (password.length < 8) return out(400, { error: "The password must be at least 8 characters." });
      if (!full_name) return out(400, { error: "Type the person's name." });
      if (!ROLES.includes(role)) return out(400, { error: "Pick a role." });
      if (role !== "judge") {
        const { count } = await admin.from("profiles").select("id", { count: "exact", head: true }).eq("role", role);
        if ((count ?? 0) > 0) return out(409, { error: role === "site_admin" ? "There is already a Site Admin." : "There is already a Head Judge." });
      }
      if (username) {
        const { data: taken } = await admin.from("profiles").select("id").eq("username", username).maybeSingle();
        if (taken) return out(409, { error: "That username is already taken. Pick another one." });
      }
      const realEmail = !!email;
      if (!email) email = hiddenEmail(username);
      const { data, error } = await admin.auth.admin.createUser({
        email, password, email_confirm: true,
        user_metadata: { full_name, role_label: ROLE_LABEL[role], email_reason: "new_account" }, app_metadata: { role },
      });
      if (error) {
        if (/already|registered|exists/i.test(error.message)) return out(409, { error: realEmail ? "Another account already uses that email." : "That username is already taken. Pick another one." });
        return out(400, { error: error.message });
      }
      const id = data.user!.id;
      // The database trigger made the profile; make sure name/role/username are set.
      const { error: upErr } = await admin.from("profiles").update({ full_name, role, username: username || null }).eq("id", id);
      if (upErr) { // e.g. the username was taken a moment ago: undo so no half-made account is left
        await admin.auth.admin.deleteUser(id);
        return out(409, { error: /duplicate|unique/i.test(upErr.message) ? "That username is already taken. Pick another one." : upErr.message });
      }
      if (role === "judge" && body.add_to_panel) {
        const { data: seats } = await admin.from("panel").select("seat").order("seat", { ascending: false }).limit(1);
        const seat = ((seats?.[0]?.seat as number | undefined) ?? 0) + 1;
        await admin.from("panel").insert({ judge_id: id, seat });
      }
      // No real email = nothing to send to (hidden emails are never mailed).
      const mail: Mail = (body.send_email === false || !realEmail) ? { sent: false, skipped: true } : await sendLoginEmail(email, "new_account");
      await log("create_user", { id, email: realEmail ? email : null, username: username || null, role, email_sent: mail.sent });
      return out(200, { ok: true, id, email_sent: mail.sent, warning: mail.warning });
    }

    const user_id = String(body.user_id ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(user_id)) return out(400, { error: "Unknown account." });

    if (action === "reset_password") {
      const password = String(body.password ?? "");
      if (password.length < 8) return out(400, { error: "The password must be at least 8 characters." });
      const { data: u, error } = await admin.auth.admin.updateUserById(user_id, { password });
      if (error) return out(400, { error: error.message });
      let mail: Mail = { sent: false, skipped: true };
      if (body.send_email !== false && u?.user?.email && !isHidden(u.user.email)) {
        const { data: p } = await admin.from("profiles").select("full_name, role").eq("id", user_id).maybeSingle();
        await admin.auth.admin.updateUserById(user_id, { user_metadata: { ...(u.user.user_metadata ?? {}), full_name: p?.full_name ?? "", role_label: ROLE_LABEL[p?.role ?? ""] ?? "", email_reason: "password_reset" } });
        mail = await sendLoginEmail(u.user.email, "password_reset");
      }
      await log("reset_password", { id: user_id, email_sent: mail.sent });
      return out(200, { ok: true, email_sent: mail.sent, warning: mail.warning });
    }
    if (action === "update_email") {
      // Site Admin changes someone's login email (their own included). Takes effect at once,
      // no confirmation email; the auth.users trigger (07_email_sync.sql) updates profiles.email.
      // An empty email removes the real email from an account that has a username: it goes back
      // to the hidden <username>@mcrc.local login email and signs in with the username only.
      let email = String(body.email ?? "").trim().toLowerCase();
      const { data: old } = await admin.from("profiles").select("email, username").eq("id", user_id).maybeSingle();
      if (!old) return out(404, { error: "Unknown account." });
      if (!email) {
        if (!old.username) return out(400, { error: "This account has no username, so it needs an email to sign in. Set a username first." });
        email = hiddenEmail(old.username);
      } else {
        if (!EMAIL_RE.test(email)) return out(400, { error: "Type a valid email address." });
        if (isHidden(email)) return out(400, { error: "Emails ending in @" + HIDDEN_DOMAIN + " are reserved. Leave the email empty instead." });
      }
      if (email === (old.email ?? "").toLowerCase()) return out(200, { ok: true });
      const { error } = await admin.auth.admin.updateUserById(user_id, { email, email_confirm: true });
      if (error) return out(400, { error: /already|registered|exists/i.test(error.message) ? "Another account already uses that email." : error.message });
      await admin.from("profiles").update({ email }).eq("id", user_id); // belt and braces; trigger does the same
      await log("update_email", { id: user_id, from: isHidden(old.email) ? null : old.email, to: isHidden(email) ? null : email });
      return out(200, { ok: true });
    }
    if (action === "set_username") {
      const username = String(body.username ?? "").trim().toLowerCase();
      if (username && !USERNAME_RE.test(username)) return out(400, { error: USERNAME_MSG });
      const { data: old } = await admin.from("profiles").select("email, username").eq("id", user_id).maybeSingle();
      if (!old) return out(404, { error: "Unknown account." });
      if ((old.username ?? "") === username) return out(200, { ok: true });
      const hidden = isHidden(old.email);
      if (!username && hidden) return out(400, { error: "This account has no email, so it needs a username to sign in. Give it an email first." });
      if (username) {
        const { data: taken } = await admin.from("profiles").select("id").eq("username", username).neq("id", user_id).maybeSingle();
        if (taken) return out(409, { error: "That username is already taken. Pick another one." });
      }
      if (hidden) { // username-only account: its hidden login email follows the username
        const { error } = await admin.auth.admin.updateUserById(user_id, { email: hiddenEmail(username), email_confirm: true });
        if (error) return out(409, { error: /already|registered|exists/i.test(error.message) ? "That username is already taken. Pick another one." : error.message });
      }
      const { error: upErr } = await admin.from("profiles").update(hidden ? { username, email: hiddenEmail(username) } : { username: username || null }).eq("id", user_id);
      if (upErr) {
        if (hidden) await admin.auth.admin.updateUserById(user_id, { email: old.email, email_confirm: true }); // put the old login back
        return out(409, { error: /duplicate|unique/i.test(upErr.message) ? "That username is already taken. Pick another one." : upErr.message });
      }
      await log("set_username", { id: user_id, from: old.username ?? null, to: username || null });
      return out(200, { ok: true });
    }
    if (action === "set_active") {
      if (user_id === who.user.id) return out(400, { error: "You cannot deactivate your own account." });
      const active = body.active === true;
      const { error } = await admin.auth.admin.updateUserById(user_id, { ban_duration: active ? "none" : "876000h" });
      if (error) return out(400, { error: error.message });
      await admin.from("profiles").update({ active }).eq("id", user_id);
      await log("set_active", { id: user_id, active });
      return out(200, { ok: true });
    }
    if (action === "delete_user") {
      if (user_id === who.user.id) return out(400, { error: "You cannot delete your own account." });
      const { data: p } = await admin.from("profiles").select("role").eq("id", user_id).maybeSingle();
      if (p?.role === "head_judge") return out(400, { error: "Give the Head Judge role to someone else before deleting this account." });
      const { error } = await admin.auth.admin.deleteUser(user_id);
      if (error) return out(400, { error: error.message });
      await log("delete_user", { id: user_id });
      return out(200, { ok: true });
    }
    return out(400, { error: "Unknown action." });
  } catch (e) {
    return out(500, { error: "Something went wrong: " + (e instanceof Error ? e.message : String(e)) });
  }
});
