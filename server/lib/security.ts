/**
 * Compass Planning — security event log, failed-login alerts, account lockout, new-device notices.
 *
 * Events are written to crm.security_events (same table the Compass CRM uses, with app = 'planning') so the
 * corporate portal's Security page shows both apps in one place. Lockout and device tables live in "public".
 * Everything here is best-effort: a failure is logged and never blocks a login.
 *
 * ENV (all optional, shared with the CRM): SECURITY_ALERT_EMAIL, RESEND_API_KEY, EMAIL_FROM,
 * LOCKOUT_THRESHOLD (5), LOCKOUT_MINUTES (15), IP_ALERT_THRESHOLD (8).
 */
import crypto from "crypto";
import { poolCA } from "../db/index.js";
import { logger } from "../logger.js";

export const LOCKOUT_THRESHOLD = Number(process.env.LOCKOUT_THRESHOLD) || 5;
export const LOCKOUT_MINUTES = Number(process.env.LOCKOUT_MINUTES) || 15;
const IP_ALERT_THRESHOLD = Number(process.env.IP_ALERT_THRESHOLD) || 8;
const APP = "planning";

export type SecurityEventType =
  | "login_failed" | "login_success" | "account_locked" | "login_blocked_locked" | "mfa_failed"
  | "new_device_login" | "ip_burst_alert" | "alert_sent" | "reset_code_failed" | "password_reset_requested"
  | "password_reset_done" | "password_changed";

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

export function clientIp(req: any): string {
  return String(req?.ip || req?.socket?.remoteAddress || "unknown");
}

export function describeUa(ua?: string): string {
  const u = ua || "";
  const browser = /Edg\//.test(u) ? "Edge" : /OPR\/|Opera/.test(u) ? "Opera" : /Firefox\//.test(u) ? "Firefox" : /Chrome\//.test(u) ? "Chrome" : /Safari\//.test(u) ? "Safari" : "Unknown browser";
  const os = /Windows/.test(u) ? "Windows" : /iPhone|iPad|iOS/.test(u) ? "iOS" : /Android/.test(u) ? "Android" : /Mac OS X|Macintosh/.test(u) ? "macOS" : /Linux/.test(u) ? "Linux" : "Unknown OS";
  return `${browser} on ${os}`;
}

// ── Tables (created on first use; the CRM creates the same security_events table at its own startup) ──

let ready: Promise<void> | null = null;
function ensureTables(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      const ddl = [
        `CREATE SCHEMA IF NOT EXISTS crm`,
        `CREATE TABLE IF NOT EXISTS crm.security_events (
           id serial PRIMARY KEY NOT NULL, created_at timestamp NOT NULL DEFAULT now(), type text NOT NULL, email text,
           staff_id integer, company_id integer, ip text, user_agent text, detail jsonb NOT NULL DEFAULT '{}'::jsonb)`,
        `ALTER TABLE crm.security_events ADD COLUMN IF NOT EXISTS app text NOT NULL DEFAULT 'crm'`,
        `CREATE INDEX IF NOT EXISTS security_events_type_ip_idx ON crm.security_events (type, ip, created_at)`,
        `CREATE TABLE IF NOT EXISTS public.planning_lockouts (
           email text PRIMARY KEY, failed_count integer NOT NULL DEFAULT 0, locked_until timestamp, last_failed_at timestamp)`,
        `CREATE TABLE IF NOT EXISTS public.planning_login_devices (
           id serial PRIMARY KEY, email text NOT NULL, device_hash text NOT NULL, label text, ip text, user_agent text,
           first_seen timestamp NOT NULL DEFAULT now(), last_seen timestamp NOT NULL DEFAULT now(), UNIQUE (email, device_hash))`,
      ];
      for (const q of ddl) {
        try { await poolCA.query(q); }
        catch (e: any) { try { await poolCA.query(q); } catch (e2: any) { logger.error(`[security] DDL failed: ${e2?.message}`); } } // retry once: CRM may be creating the same table
      }
    })();
  }
  return ready;
}

export async function recordEvent(
  type: SecurityEventType, req: any,
  o: { email?: string | null; detail?: Record<string, unknown> } = {},
): Promise<void> {
  try {
    await ensureTables();
    await poolCA.query(
      `INSERT INTO crm.security_events (type, email, ip, user_agent, detail, app) VALUES ($1,$2,$3,$4,$5,$6)`,
      [type, o.email ?? null, req ? clientIp(req) : null, req?.headers?.["user-agent"]?.toString().slice(0, 300) ?? null, JSON.stringify(o.detail ?? {}), APP],
    );
  } catch (err: any) {
    logger.error(`[security] could not record ${type}: ${err?.message}`);
  }
}

// ── Email (Resend HTTP API) ──────────────────────────────────────────────────

async function sendMail(to: string[], subject: string, html: string): Promise<void> {
  const key = process.env.RESEND_API_KEY;
  if (!key || to.length === 0) { logger.warn(`[security] email not sent (${key ? "no recipients" : "RESEND_API_KEY not set"}): ${subject}`); return; }
  try {
    const r = await fetch(process.env.RESEND_API_URL || "https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: process.env.EMAIL_FROM || "Compass Planning <noreply@compassplanning.app>", to, subject, html }),
    });
    if (!r.ok) logger.error(`[security] email provider rejected "${subject}": ${r.status}`);
  } catch (err: any) { logger.error(`[security] email send failed: ${err?.message}`); }
}

const wrap = (title: string, body: string) =>
  `<div style="font-family:Segoe UI,Arial,sans-serif;max-width:560px;margin:0 auto;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden">
    <div style="background:#2d1b69;color:#fff;padding:18px 24px;font-weight:700">Compass Planning · Security</div>
    <div style="padding:24px;color:#334155;font-size:14px;line-height:1.6"><h2 style="margin:0 0 12px;color:#1e1035;font-size:18px">${esc(title)}</h2>${body}</div></div>`;

async function adminRecipients(): Promise<string[]> {
  const env = (process.env.SECURITY_ALERT_EMAIL || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (env.length) return env;
  try { return (await poolCA.query(`SELECT email FROM crm.host_users WHERE is_active = true AND email IS NOT NULL`)).rows.map((x: any) => x.email); }
  catch { return []; }
}

export async function alertAdmins(key: string, subject: string, bodyHtml: string): Promise<void> {
  try {
    await ensureTables();
    const dup = await poolCA.query(
      `SELECT 1 FROM crm.security_events WHERE type='alert_sent' AND detail->>'key' = $1 AND created_at > now() - interval '1 hour' LIMIT 1`, [key]);
    if (dup.rowCount) return;
    await recordEvent("alert_sent", null, { detail: { key, subject } });
    await sendMail(await adminRecipients(), `[Compass security] ${subject} (Planning)`, wrap(subject, bodyHtml));
  } catch (err: any) { logger.error(`[security] alertAdmins failed: ${err?.message}`); }
}

// ── Lockout ──────────────────────────────────────────────────────────────────

export async function isLocked(email: string): Promise<Date | null> {
  try {
    await ensureTables();
    const r = await poolCA.query(`SELECT locked_until FROM public.planning_lockouts WHERE email=$1`, [email.toLowerCase()]);
    const until: Date | null = r.rows[0]?.locked_until ?? null;
    return until && until.getTime() > Date.now() ? until : null;
  } catch { return null; } // fail open: never lock everyone out because the security table is unavailable
}

/** Count a failed attempt (wrong password or wrong MFA code) against an existing account; locks it at the threshold. */
async function countFailure(req: any, email: string, user: { firstName: string }, reason: string): Promise<boolean> {
  const e = email.toLowerCase();
  const r = await poolCA.query(
    `INSERT INTO public.planning_lockouts (email, failed_count, last_failed_at) VALUES ($1, 1, now())
     ON CONFLICT (email) DO UPDATE SET
       failed_count = CASE WHEN planning_lockouts.locked_until IS NOT NULL AND planning_lockouts.locked_until <= now() THEN 1 ELSE planning_lockouts.failed_count + 1 END,
       last_failed_at = now()
     RETURNING failed_count`, [e]);
  if ((r.rows[0]?.failed_count ?? 0) < LOCKOUT_THRESHOLD) return false;
  await poolCA.query(`UPDATE public.planning_lockouts SET locked_until = now() + ($2 || ' minutes')::interval, failed_count = 0 WHERE email=$1`, [e, String(LOCKOUT_MINUTES)]);
  await recordEvent("account_locked", req, { email: e, detail: { minutes: LOCKOUT_MINUTES, reason } });
  const ip = clientIp(req);
  void sendMail([e], "Your Compass Planning account was temporarily locked",
    wrap("Your account was temporarily locked",
      `<p>Hi ${esc(user.firstName)},</p><p>There were ${LOCKOUT_THRESHOLD} failed sign-in attempts on your account, so we locked it for ${LOCKOUT_MINUTES} minutes. The last attempt came from IP <b>${esc(ip)}</b> (${esc(describeUa(req.headers?.["user-agent"]))}).</p>
       <p>If this was you, wait ${LOCKOUT_MINUTES} minutes and try again, or use "Forgot password". If it wasn't, change your password once you can sign in.</p>`));
  void alertAdmins(`plock:${e}`, `Account locked: ${e}`, `<p><b>${esc(e)}</b> was locked for ${LOCKOUT_MINUTES} minutes (${esc(reason)}).</p><p>Latest attempt: IP ${esc(ip)}, ${esc(describeUa(req.headers?.["user-agent"]))}.</p>`);
  return true;
}

async function ipBurstCheck(req: any, type: "login_failed" | "mfa_failed" | "reset_code_failed"): Promise<void> {
  try {
    const ip = clientIp(req);
    const r = await poolCA.query(
      `SELECT count(*)::int AS n, count(DISTINCT lower(email))::int AS accounts FROM crm.security_events
       WHERE type=$1 AND app='planning' AND ip=$2 AND created_at > now() - interval '10 minutes'`, [type, ip]);
    const { n, accounts } = r.rows[0] ?? { n: 0, accounts: 0 };
    const threshold = type === "login_failed" ? IP_ALERT_THRESHOLD : 5;
    if (n >= threshold) {
      await recordEvent("ip_burst_alert", req, { detail: { failures: n, accounts, kind: type } });
      const what = type === "login_failed" ? "failed sign-ins" : type === "mfa_failed" ? "failed MFA / recovery-code attempts" : "wrong password-reset codes";
      void alertAdmins(`pip:${type}:${ip}`, `Possible brute-force from ${ip}`,
        `<p>${n} ${what} from IP <b>${esc(ip)}</b> in the last 10 minutes, targeting ${accounts} account(s).</p><p>Browser: ${esc(describeUa(req.headers?.["user-agent"]))}.</p>
         <p>To block it, add the IP to your edge firewall (e.g. Cloudflare).</p>`);
    }
  } catch (err: any) { logger.error(`[security] burst check failed: ${err?.message}`); }
}

/** Wrong password. `user` is null when the email has no account (logged, but never creates lockout rows). */
export async function onLoginFailure(req: any, email: string, user: { firstName: string } | null): Promise<{ locked: boolean }> {
  await recordEvent("login_failed", req, { email: email.toLowerCase() });
  let locked = false;
  try { if (user) locked = await countFailure(req, email, user, "failed passwords"); }
  catch (err: any) { logger.error(`[security] countFailure failed: ${err?.message}`); }
  await ipBurstCheck(req, "login_failed");
  return { locked };
}

export async function onMfaFailure(req: any, email: string | undefined, user: { firstName: string } | null): Promise<{ locked: boolean }> {
  await recordEvent("mfa_failed", req, { email: email?.toLowerCase() ?? null });
  let locked = false;
  try { if (email && user) locked = await countFailure(req, email, user, "failed MFA codes"); }
  catch (err: any) { logger.error(`[security] mfa countFailure failed: ${err?.message}`); }
  await ipBurstCheck(req, "mfa_failed");
  return { locked };
}

/** Wrong password-reset code. After 5 wrong tries for an email in 15 minutes the caller should invalidate the code. */
export async function onResetCodeFailure(req: any, email: string): Promise<{ invalidate: boolean }> {
  await recordEvent("reset_code_failed", req, { email: email.toLowerCase() });
  await ipBurstCheck(req, "reset_code_failed");
  try {
    const r = await poolCA.query(`SELECT count(*)::int AS n FROM crm.security_events WHERE type='reset_code_failed' AND app='planning' AND lower(email)=$1 AND created_at > now() - interval '15 minutes'`, [email.toLowerCase()]);
    return { invalidate: (r.rows[0]?.n ?? 0) >= 5 };
  } catch { return { invalidate: false }; }
}

export async function onLoginSuccess(req: any, user: { email: string; firstName: string }): Promise<void> {
  try {
    await ensureTables();
    const email = user.email.toLowerCase();
    await poolCA.query(`UPDATE public.planning_lockouts SET failed_count = 0, locked_until = NULL WHERE email=$1`, [email]);
    await recordEvent("login_success", req, { email });
    const ua = req.headers?.["user-agent"]?.toString() ?? "";
    const device = crypto.createHash("sha256").update(describeUa(ua)).digest("hex").slice(0, 32);
    const ip = clientIp(req);
    const known = await poolCA.query(`SELECT 1 FROM public.planning_login_devices WHERE email=$1 LIMIT 1`, [email]);
    const ins = await poolCA.query(
      `INSERT INTO public.planning_login_devices (email, device_hash, label, ip, user_agent) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (email, device_hash) DO UPDATE SET last_seen = now(), ip = EXCLUDED.ip RETURNING (xmax = 0) AS inserted`,
      [email, device, describeUa(ua), ip, ua.slice(0, 300)]);
    if (ins.rows[0]?.inserted === true && known.rowCount) {
      await recordEvent("new_device_login", req, { email, detail: { device: describeUa(ua) } });
      void sendMail([email], "New sign-in to your Compass Planning account",
        wrap("New sign-in to your account",
          `<p>Hi ${esc(user.firstName)},</p><p>Your account was just used to sign in from a browser we haven't seen before:</p>
           <ul><li><b>Device:</b> ${esc(describeUa(ua))}</li><li><b>IP address:</b> ${esc(ip)}</li><li><b>Time:</b> ${esc(new Date().toUTCString())}</li></ul>
           <p>If this was you, no action is needed. If it wasn't, reset your password right away.</p>`));
    }
  } catch (err: any) { logger.error(`[security] onLoginSuccess failed: ${err?.message}`); }
}
