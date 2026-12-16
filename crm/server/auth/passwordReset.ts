/**
 * Self-service password reset by emailed code, for every active staff member.
 * (A General Manager / Office Admin can still set a temporary password from Team Management.)
 *
 *   POST /api/auth/forgot  { email }                      → always the same generic reply; emails a 6-digit code (15 min)
 *   POST /api/auth/reset   { email, code, newPassword }   → sets the password, clears any lockout, ends existing sessions
 *
 * Codes are stored hashed, expire after 15 minutes, allow 5 tries, and are single use. MFA (if enabled) still applies at sign-in.
 */
import crypto from "crypto";
import type { Express } from "express";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { db, pool } from "../db";
import { staff } from "@shared/schema";
import { logger } from "../logger";
import { validatePassword } from "./passwordPolicy";
import { sendMail, wrap, esc, recordEvent, clientIp, describeUa } from "../security";

const CODE_MINUTES = 15;
const MAX_TRIES = 5;
const RESEND_COOLDOWN_SECONDS = 60;
const GENERIC = { message: "If that email belongs to an account, a reset code has been sent. It expires in 15 minutes." };

const hashCode = (staffId: number, code: string) =>
  crypto.createHash("sha256").update(`${process.env.SESSION_SECRET ?? ""}:${staffId}:${code}`).digest("hex");

async function findEligible(email: string) {
  const [m] = await db.select().from(staff).where(eq(staff.email, email));
  if (!m || m.isActive === false) return null;
  return m;
}

export function registerPasswordResetRoutes(app: Express): void {
  app.post("/api/auth/forgot", async (req: any, res) => {
    const email = String(req.body?.email ?? "").toLowerCase().trim();
    try {
      if (!email || email.length > 254) return res.json(GENERIC);
      const m = await findEligible(email);
      if (m) {
        const recent = await pool.query(
          `SELECT 1 FROM staff_password_resets WHERE staff_id=$1 AND created_at > now() - ($2 || ' seconds')::interval`,
          [m.id, String(RESEND_COOLDOWN_SECONDS)]);
        if (!recent.rowCount) {
          const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
          await pool.query(
            `INSERT INTO staff_password_resets (staff_id, code_hash, expires_at, attempts, created_at)
             VALUES ($1, $2, now() + ($3 || ' minutes')::interval, 0, now())
             ON CONFLICT (staff_id) DO UPDATE SET code_hash=EXCLUDED.code_hash, expires_at=EXCLUDED.expires_at, attempts=0, created_at=now()`,
            [m.id, hashCode(m.id, code), String(CODE_MINUTES)]);
          await recordEvent("password_reset_requested", req, { email, staffId: m.id, companyId: m.companyId });
          void sendMail([m.email], "Your Compass CRM password reset code",
            wrap("Reset your password",
              `<p>Hi ${esc(m.firstName)},</p><p>Use this code to choose a new password. It expires in ${CODE_MINUTES} minutes.</p>
               <p style="font-size:28px;font-weight:700;letter-spacing:6px;margin:16px 0">${code}</p>
               <p>Requested from IP <b>${esc(clientIp(req))}</b> (${esc(describeUa(req.headers?.["user-agent"]))}). If you didn't ask for this, ignore this email — your password hasn't changed.</p>`));
        }
      }
    } catch (err: any) {
      logger.error(`[auth] forgot-password failed: ${err?.message}`);
    }
    return res.json(GENERIC); // identical whether or not the account exists / is eligible
  });

  app.post("/api/auth/reset", async (req: any, res) => {
    const email = String(req.body?.email ?? "").toLowerCase().trim();
    const code = String(req.body?.code ?? "").replace(/\s+/g, "");
    const newPassword = req.body?.newPassword;
    const bad = () => res.status(400).json({ message: "That code is invalid or has expired. Request a new one." });
    try {
      if (!email || !/^\d{6}$/.test(code)) return bad();
      const pwd = validatePassword(newPassword);
      if (!pwd.valid) return res.status(400).json({ message: pwd.message });

      const m = await findEligible(email);
      if (!m) return bad();
      const r = await pool.query(`SELECT code_hash, expires_at, attempts FROM staff_password_resets WHERE staff_id=$1`, [m.id]);
      const row = r.rows[0];
      if (!row || new Date(row.expires_at).getTime() < Date.now() || row.attempts >= MAX_TRIES) return bad();

      const given = Buffer.from(hashCode(m.id, code)), want = Buffer.from(row.code_hash);
      if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) {
        await pool.query(`UPDATE staff_password_resets SET attempts = attempts + 1 WHERE staff_id=$1`, [m.id]);
        await recordEvent("password_reset_failed", req, { email, staffId: m.id, companyId: m.companyId });
        return bad();
      }

      const hash = await bcrypt.hash(String(newPassword), 12);
      await db.update(staff).set({ passwordHash: hash, mustChangePassword: false }).where(eq(staff.id, m.id));
      await pool.query(`UPDATE staff SET failed_login_count = 0, locked_until = NULL WHERE id=$1`, [m.id]);
      await pool.query(`DELETE FROM staff_password_resets WHERE staff_id=$1`, [m.id]);
      await pool.query(`DELETE FROM sessions WHERE sess->>'staffId' = $1`, [String(m.id)]); // end any existing sessions
      await recordEvent("password_reset_done", req, { email, staffId: m.id, companyId: m.companyId });
      void sendMail([m.email], "Your Compass CRM password was changed",
        wrap("Your password was changed",
          `<p>Hi ${esc(m.firstName)},</p><p>Your password was just reset using an emailed code (IP <b>${esc(clientIp(req))}</b>). If this wasn't you, contact your administrator immediately.</p>`));
      return res.json({ message: "Password updated. You can sign in now." });
    } catch (err: any) {
      logger.error(`[auth] reset-password failed: ${err?.message}`);
      return res.status(500).json({ message: "Could not reset the password. Please try again." });
    }
  });
}
