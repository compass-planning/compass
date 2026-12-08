/**
 * Uptime monitor — writes a heartbeat every minute and tracks incidents for the corporate admin area.
 * Tables live in the crm schema (crm.uptime_checks, crm.incidents) so the admin portal can read them.
 *
 * What it can and cannot see: it detects database/self-check failures while the process is running, and detects
 * full outages/restarts retroactively (a gap between the last heartbeat and boot). For outside-in monitoring
 * point an external pinger (e.g. UptimeRobot) at /api/health — this log then confirms what it reports.
 */
import { poolCA, poolUS } from "../db/index.js";
import { logger } from "../logger.js";

const INTERVAL_MS = Number(process.env.MONITOR_INTERVAL_MS) || 60_000;
const GAP_MS = Number(process.env.MONITOR_GAP_MS) || 3 * 60_000;
const FAILS_TO_OPEN = 2;

let failStreak = 0;
let openIncident: number | null = null;
let timer: NodeJS.Timeout | null = null;

async function ensure() {
  const ddl = [
    `CREATE SCHEMA IF NOT EXISTS crm`,
    `CREATE TABLE IF NOT EXISTS crm.uptime_checks (id serial PRIMARY KEY, checked_at timestamp NOT NULL DEFAULT now(), ok boolean NOT NULL, latency_ms integer, detail jsonb NOT NULL DEFAULT '{}'::jsonb)`,
    `CREATE INDEX IF NOT EXISTS uptime_checks_at_idx ON crm.uptime_checks (checked_at)`,
    `CREATE TABLE IF NOT EXISTS crm.incidents (id serial PRIMARY KEY, started_at timestamp NOT NULL, ended_at timestamp, kind text NOT NULL, source text NOT NULL DEFAULT 'monitor', detail jsonb NOT NULL DEFAULT '{}'::jsonb, note text)`,
  ];
  for (const q of ddl) { try { await poolCA.query(q); } catch { try { await poolCA.query(q); } catch (e: any) { logger.error(`[monitor] DDL: ${e?.message}`); } } }
}

async function timed(fn: () => Promise<unknown>): Promise<{ ok: boolean; ms: number; err?: string }> {
  const t = Date.now();
  try { await fn(); return { ok: true, ms: Date.now() - t }; } catch (e: any) { return { ok: false, ms: Date.now() - t, err: String(e?.message ?? e).slice(0, 200) }; }
}

async function alert(subject: string, html: string) {
  const key = process.env.RESEND_API_KEY;
  let to = (process.env.SECURITY_ALERT_EMAIL || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!to.length) { try { to = (await poolCA.query(`SELECT email FROM crm.host_users WHERE is_active = true AND email IS NOT NULL`)).rows.map((r: any) => r.email); } catch { /* none */ } }
  if (!key || !to.length) return;
  try {
    await fetch(process.env.RESEND_API_URL || "https://api.resend.com/emails", {
      method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: process.env.EMAIL_FROM || "Compass Planning <noreply@compassplanning.app>", to, subject, html }),
    });
  } catch (e: any) { logger.error(`[monitor] alert failed: ${e?.message}`); }
}

async function tick(port: number) {
  const checks = {
    db_ca: await timed(() => poolCA.query("SELECT 1")),
    db_us: await timed(() => poolUS.query("SELECT 1")),
    app: await timed(async () => { const r = await fetch(`http://127.0.0.1:${port}/api/health`); if (!r.ok) throw new Error(`HTTP ${r.status}`); }),
  };
  const ok = Object.values(checks).every((c) => c.ok);
  const latency = Math.max(...Object.values(checks).map((c) => c.ms));
  try {
    await poolCA.query(`INSERT INTO crm.uptime_checks (ok, latency_ms, detail) VALUES ($1,$2,$3)`, [ok, latency, JSON.stringify(checks)]);
    await poolCA.query(`DELETE FROM crm.uptime_checks WHERE checked_at < now() - interval '35 days'`);
  } catch (e: any) { logger.error(`[monitor] could not record check: ${e?.message}`); }
  if (!ok) {
    failStreak++;
    if (failStreak >= FAILS_TO_OPEN && openIncident == null) {
      try {
        const failed = Object.entries(checks).filter(([, c]) => !c.ok).map(([k]) => k);
        const r = await poolCA.query(`INSERT INTO crm.incidents (started_at, kind, detail) VALUES (now() - interval '1 minute', 'check_failed', $1) RETURNING id`, [JSON.stringify({ failed, checks })]);
        openIncident = r.rows[0].id;
        void alert("Compass is having problems", `<p>Health checks failing: <b>${failed.join(", ")}</b>.</p>`);
      } catch { /* DB may be the thing that is down */ }
    }
  } else {
    failStreak = 0;
    if (openIncident != null) {
      try {
        await poolCA.query(`UPDATE crm.incidents SET ended_at = now() WHERE id = $1`, [openIncident]);
        void alert("Compass recovered", `<p>All health checks are passing again.</p>`);
      } catch { return; }
      openIncident = null;
    }
  }
}

export async function startMonitor(port: number): Promise<void> {
  try {
    await ensure();
    // Boot gap = the app was not running (deploy, crash, machine stop). Record it as downtime retroactively.
    const last = await poolCA.query(`SELECT max(checked_at) AS t FROM crm.uptime_checks`);
    const t: Date | null = last.rows[0]?.t ?? null;
    if (t && Date.now() - new Date(t).getTime() > GAP_MS) {
      await poolCA.query(`INSERT INTO crm.incidents (started_at, ended_at, kind, source, detail) VALUES ($1, now(), 'downtime_gap', 'boot', $2)`,
        [t, JSON.stringify({ note: "App was not running (restart, deploy or crash)" })]);
    }
    // close any incident left open by a previous process
    await poolCA.query(`UPDATE crm.incidents SET ended_at = now() WHERE ended_at IS NULL AND kind = 'check_failed'`);
  } catch (e: any) { logger.error(`[monitor] startup failed: ${e?.message}`); }
  if (timer) clearInterval(timer);
  setTimeout(() => void tick(port), 5_000);
  timer = setInterval(() => void tick(port), INTERVAL_MS);
  timer.unref?.();
}
