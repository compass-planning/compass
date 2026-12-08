/**
 * server/routes/income.ts — CRUD for structured income sources (mirrors the CRM).
 */
import { Router, type Response } from "express";
import { db } from "../db/index.js";
import { incomeSources, insertIncomeSourceSchema } from "../../shared/schema.js";
import { isAuthenticated, type AuthRequest } from "../auth/index.js";
import { ownsClient } from "../fpUtils.js";
import { eq, and } from "drizzle-orm";
import { syncProfileIncome, writeBackToProfile } from "../incomeSync.js";

const r = Router();
r.use(isAuthenticated);

r.get("/clients/:id/income-sources", async (req: AuthRequest, res: Response) => {
  const cid = +req.params.id;
  if (!(await ownsClient(cid, req.userId!))) return res.status(404).json({ message: "Not found" });
  try {
    await syncProfileIncome(cid); // profile income appears here automatically
    const rows = await db.select().from(incomeSources).where(eq(incomeSources.clientId, cid));
    return res.json(rows);
  } catch (e: any) {
    if (e?.code === "42P01") return res.json([]);
    return res.status(500).json({ message: e?.message ?? "Internal error" });
  }
});

r.post("/clients/:id/income-sources", async (req: AuthRequest, res: Response) => {
  const cid = +req.params.id;
  if (!(await ownsClient(cid, req.userId!))) return res.status(404).json({ message: "Not found" });
  const parsed = insertIncomeSourceSchema.safeParse({ ...req.body, clientId: cid });
  if (!parsed.success) return res.status(400).json({ message: "Validation error", errors: parsed.error.flatten() });
  try {
    const [row] = await db.insert(incomeSources).values(parsed.data).returning();
    return res.status(201).json(row);
  } catch (e: any) {
    return res.status(500).json({ message: e?.message ?? "Internal error" });
  }
});

r.put("/clients/:id/income-sources/:sourceId", async (req: AuthRequest, res: Response) => {
  const cid = +req.params.id;
  const sourceId = +req.params.sourceId;
  if (!(await ownsClient(cid, req.userId!))) return res.status(404).json({ message: "Not found" });
  const parsed = insertIncomeSourceSchema.partial().omit({ clientId: true }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: "Validation error", errors: parsed.error.flatten() });
  try {
    const [updated] = await db.update(incomeSources).set(parsed.data)
      .where(and(eq(incomeSources.id, sourceId), eq(incomeSources.clientId, cid))).returning();
    if (!updated) return res.status(404).json({ message: "Income source not found" });
    if ((updated as any).profileSynced && parsed.data.annualAmount !== undefined) {
      await writeBackToProfile(cid, (updated as any).profileSynced, Number(updated.annualAmount) || 0);
    }
    return res.json(updated);
  } catch (e: any) {
    return res.status(500).json({ message: e?.message ?? "Internal error" });
  }
});

r.delete("/clients/:id/income-sources/:sourceId", async (req: AuthRequest, res: Response) => {
  const cid = +req.params.id;
  const sourceId = +req.params.sourceId;
  if (!(await ownsClient(cid, req.userId!))) return res.status(404).json({ message: "Not found" });
  try {
    const [gone] = await db.delete(incomeSources)
      .where(and(eq(incomeSources.id, sourceId), eq(incomeSources.clientId, cid))).returning();
    if (gone && (gone as any).profileSynced) await writeBackToProfile(cid, (gone as any).profileSynced, null);
    return res.status(204).end();
  } catch (e: any) {
    return res.status(500).json({ message: e?.message ?? "Internal error" });
  }
});

export { r as incomeRouter };
