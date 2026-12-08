import { Router } from "express";
import type { Response } from "express";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "../db/index.js";
import { clients, corporateProfiles, corporateContacts, corporatePolicies } from "../../shared/schema.js";
import { isAuthenticated, type AuthRequest } from "../auth/index.js";

/**
 * Corporate clients: rows in `clients` with client_type = 'corporate' (company name in first_name).
 * Kept out of the personal client list. Isolation is by owning user, same as personal clients.
 */
const r = Router();
r.use(isAuthenticated);

const str = (v: any) => (v === undefined || v === null || String(v).trim() === "" ? null : String(v).trim());
const num = (v: any) => (v === undefined || v === null || v === "" || isNaN(Number(v)) ? null : Number(v));
const numStr = (v: any) => (num(v) === null ? null : String(num(v)));

const PROFILE_TEXT = ["legalName", "operatingName", "businessNumber", "incorporationDate", "province", "industry", "website", "address", "city", "postalCode", "status", "notes"] as const;

function profileValues(body: any) {
  const v: Record<string, any> = {};
  for (const k of PROFILE_TEXT) if (body[k] !== undefined) v[k] = k === "status" ? (str(body[k]) ?? "active") : str(body[k]);
  if (body.employees !== undefined) { const n = num(body.employees); v.employees = n === null ? null : Math.trunc(n); }
  return v;
}

async function ownedCorporate(req: AuthRequest, res: Response, id: number) {
  if (!Number.isInteger(id)) { res.status(404).json({ message: "Not found" }); return null; }
  const [c] = await db.select().from(clients)
    .where(and(eq(clients.id, id), eq(clients.userId, req.userId!), eq(clients.clientType, "corporate")));
  if (!c) { res.status(404).json({ message: "Not found" }); return null; }
  return c;
}

async function upsertProfile(clientId: number, body: any) {
  const v = profileValues(body);
  const [existing] = await db.select({ id: corporateProfiles.clientId }).from(corporateProfiles).where(eq(corporateProfiles.clientId, clientId));
  if (!existing) await db.insert(corporateProfiles).values({ clientId, ...v });
  else if (Object.keys(v).length) await db.update(corporateProfiles).set({ ...v, updatedAt: new Date() }).where(eq(corporateProfiles.clientId, clientId));
}

r.get("/", async (req: AuthRequest, res: Response) => {
  const list = await db.select().from(clients).where(and(eq(clients.userId, req.userId!), eq(clients.clientType, "corporate")));
  if (!list.length) return res.json([]);
  const ids = list.map(c => c.id);
  const [profs, contacts] = await Promise.all([
    db.select().from(corporateProfiles).where(inArray(corporateProfiles.clientId, ids)),
    db.select({ clientId: corporateContacts.clientId }).from(corporateContacts).where(inArray(corporateContacts.clientId, ids)),
  ]);
  const pBy = new Map(profs.map(p => [p.clientId, p]));
  res.json(list.map(c => ({
    id: c.id, name: c.firstName, email: c.email, phone: c.phone, ...(pBy.get(c.id) ?? {}),
    contactCount: contacts.filter(k => k.clientId === c.id).length,
  })));
});

r.post("/", async (req: AuthRequest, res: Response) => {
  const name = str(req.body.name);
  if (!name) return res.status(400).json({ message: "Company name is required" });
  const [c] = await db.insert(clients).values({
    userId: req.userId!, firstName: name, lastName: "", email: str(req.body.email), phone: str(req.body.phone), clientType: "corporate",
  } as any).returning();
  await upsertProfile(c.id, { legalName: name, ...req.body });
  res.status(201).json({ id: c.id });
});

r.get("/:id", async (req: AuthRequest, res: Response) => {
  const id = +req.params.id;
  const c = await ownedCorporate(req, res, id); if (!c) return;
  const [prof] = await db.select().from(corporateProfiles).where(eq(corporateProfiles.clientId, id));
  const contacts = await db.select().from(corporateContacts).where(eq(corporateContacts.clientId, id));
  const policies = await db.select().from(corporatePolicies).where(eq(corporatePolicies.clientId, id));
  res.json({
    id, name: c.firstName, email: c.email ?? "", phone: c.phone, profile: prof ?? { clientId: id },
    contacts: contacts.sort((a, b) => a.id - b.id), policies: policies.sort((a, b) => a.id - b.id),
  });
});

async function update(req: AuthRequest, res: Response) {
  const id = +req.params.id;
  const c = await ownedCorporate(req, res, id); if (!c) return;
  const upd: any = {};
  if (req.body.name !== undefined) {
    const n = str(req.body.name);
    if (!n) return res.status(400).json({ message: "Company name is required" });
    upd.firstName = n;
  }
  if (req.body.email !== undefined) upd.email = str(req.body.email);
  if (req.body.phone !== undefined) upd.phone = str(req.body.phone);
  if (Object.keys(upd).length) await db.update(clients).set(upd).where(eq(clients.id, id));
  await upsertProfile(id, req.body);
  res.json({ id });
}
r.put("/:id", update);
r.patch("/:id", update);

r.delete("/:id", async (req: AuthRequest, res: Response) => {
  const id = +req.params.id;
  const c = await ownedCorporate(req, res, id); if (!c) return;
  await db.delete(clients).where(eq(clients.id, id)); // profile / contacts / policies cascade
  res.json({ ok: true });
});

// ── Contacts & policies ───────────────────────────────────────────────────────
type Kind = "text" | "num" | "int";
function childCrud(path: string, table: any, fields: [string, Kind][], required: string) {
  const pick = (body: any, partial: boolean) => {
    const v: Record<string, any> = {};
    for (const [k, kind] of fields) {
      if (partial && body[k] === undefined) continue;
      const val = kind === "text" ? str(body[k]) : kind === "int" ? (num(body[k]) === null ? null : Math.trunc(num(body[k])!)) : numStr(body[k]);
      if (val === null && !partial && ["role", "policyType", "status", "premiumFrequency"].includes(k)) continue; // column defaults
      v[k] = val;
    }
    return v;
  };
  r.post(`/:id/${path}`, async (req: AuthRequest, res: Response) => {
    const id = +req.params.id;
    if (!(await ownedCorporate(req, res, id))) return;
    if (!str(req.body[required])) return res.status(400).json({ message: `${required} is required` });
    const [row] = await (db.insert(table) as any).values({ ...pick(req.body, false), clientId: id }).returning();
    res.status(201).json(row);
  });
  const edit = async (req: AuthRequest, res: Response) => {
    const id = +req.params.id; const rid = +req.params.rid;
    if (!(await ownedCorporate(req, res, id))) return;
    const v = pick(req.body, true);
    if (!Object.keys(v).length) return res.status(400).json({ message: "Nothing to update" });
    const [row] = await (db.update(table) as any).set(v).where(and(eq(table.id, rid), eq(table.clientId, id))).returning();
    if (!row) return res.status(404).json({ message: "Not found" });
    res.json(row);
  };
  r.put(`/:id/${path}/:rid`, edit);
  r.patch(`/:id/${path}/:rid`, edit);
  r.delete(`/:id/${path}/:rid`, async (req: AuthRequest, res: Response) => {
    const id = +req.params.id; const rid = +req.params.rid;
    if (!(await ownedCorporate(req, res, id))) return;
    await db.delete(table).where(and(eq(table.id, rid), eq(table.clientId, id)));
    res.json({ ok: true });
  });
}

childCrud("contacts", corporateContacts, [
  ["name", "text"], ["role", "text"], ["title", "text"], ["email", "text"], ["phone", "text"],
  ["ownershipPct", "num"], ["linkedClientId", "int"], ["notes", "text"],
], "name");

childCrud("policies", corporatePolicies, [
  ["policyType", "text"], ["carrier", "text"], ["policyNumber", "text"], ["insuredName", "text"],
  ["coverageAmount", "num"], ["premium", "num"], ["premiumFrequency", "text"], ["policyOwner", "text"],
  ["beneficiary", "text"], ["startDate", "text"], ["renewalDate", "text"], ["status", "text"], ["notes", "text"],
], "policyType");

export { r as corporateRouter };
