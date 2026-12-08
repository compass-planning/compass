/**
 * POST /api/support/report — a signed-in Compass Planning user reports a problem.
 * Lands in support_tickets, which the corporate admin area reads (Issues page, app = Planning).
 */
import { Router, type Response } from "express";
import { z } from "zod";
import { db } from "../db/index.js";
import { users, supportTickets } from "../../shared/schema.js";
import { eq } from "drizzle-orm";
import { isAuthenticated, type AuthRequest } from "../auth/index.js";

const r = Router();
r.use(isAuthenticated);

r.post("/report", async (req: AuthRequest, res: Response) => {
  const body = z.object({
    subject: z.string().trim().min(3).max(200),
    body: z.string().trim().min(5).max(5000),
    priority: z.enum(["low", "normal", "high", "urgent"]).optional(),
    page: z.string().max(300).optional(),
  }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ message: body.error.errors[0].message });
  const [u] = await db.select({ email: users.email }).from(users).where(eq(users.id, req.userId!)).limit(1);
  const ctx = [body.data.page ? `Page: ${body.data.page}` : "", `Browser: ${String(req.headers["user-agent"] || "").slice(0, 200)}`].filter(Boolean).join("\n");
  const [t] = await db.insert(supportTickets).values({
    userId: req.userId!, userEmail: u?.email ?? null, subject: body.data.subject,
    body: `${body.data.body}\n\n---\n${ctx}`, priority: body.data.priority ?? "normal",
  } as any).returning({ id: supportTickets.id });
  res.status(201).json({ ok: true, id: t.id });
});

export default r;
