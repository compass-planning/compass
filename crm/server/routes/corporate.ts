import { Router } from "express";
import { storage } from "../storage";
import { pool } from "../db";
import { isAuthenticated } from "../auth";
import { getVisibleClients, canDeleteClients, retainedByAfterAssign } from "../access";
import { deleteClientCascade } from "../clientDelete";
import {
  getStaffFromSession, getCompanyId, denyHostUsers,
  verifyClientOwnership, validateClientAdvisorAssignment,
} from "./middleware";

/**
 * Corporate clients: rows in `clients` with client_type = 'corporate' (company name in first_name), so documents,
 * notes, tasks, role scoping and cascade delete all work as for personal clients. Kept out of every personal list.
 */
export const corporateRouter = Router();

const PROFILE_TEXT = ["legalName", "operatingName", "businessNumber", "incorporationDate", "province", "industry", "website", "address", "city", "postalCode", "status", "notes"] as const;
const PROFILE_COL: Record<string, string> = {
  legalName: "legal_name", operatingName: "operating_name", businessNumber: "business_number", incorporationDate: "incorporation_date",
  province: "province", industry: "industry", website: "website", address: "address", city: "city", postalCode: "postal_code", status: "status", notes: "notes",
};
const str = (v: any) => (v === undefined || v === null || String(v).trim() === "" ? null : String(v).trim());
const num = (v: any) => (v === undefined || v === null || v === "" || isNaN(Number(v)) ? null : Number(v));

async function loadCorporate(clientId: number) {
  const c = await storage.getClient(clientId);
  if (!c || (c as any).clientType !== "corporate") return null;
  const prof = await pool.query("SELECT * FROM corporate_profiles WHERE client_id = $1", [clientId]);
  return { client: c, profile: prof.rows[0] ? camel(prof.rows[0]) : { clientId } };
}

function camel(row: any) {
  const o: any = {};
  for (const k of Object.keys(row)) o[k.replace(/_([a-z])/g, (_, c) => c.toUpperCase())] = row[k];
  return o;
}

async function upsertProfile(clientId: number, body: any) {
  const cols: string[] = [];
  const vals: any[] = [];
  for (const k of PROFILE_TEXT) {
    if (body[k] !== undefined) { cols.push(PROFILE_COL[k]); vals.push(k === "status" ? (str(body[k]) ?? "active") : str(body[k])); }
  }
  if (body.employees !== undefined) { cols.push("employees"); vals.push(num(body.employees)); }
  await pool.query("INSERT INTO corporate_profiles (client_id) VALUES ($1) ON CONFLICT (client_id) DO NOTHING", [clientId]);
  if (cols.length) {
    const sets = cols.map((c, i) => `${c} = $${i + 2}`).join(", ");
    await pool.query(`UPDATE corporate_profiles SET ${sets}, updated_at = now() WHERE client_id = $1`, [clientId, ...vals]);
  }
}

// ── List ──────────────────────────────────────────────────────────────────────
corporateRouter.get("/", isAuthenticated, denyHostUsers, async (req: any, res) => {
  const staff = await getStaffFromSession(req);
  if (!staff) return res.json([]);
  const list = await getVisibleClients(staff, "corporate");
  if (!list.length) return res.json([]);
  const ids = list.map(c => c.id);
  const [profs, counts] = await Promise.all([
    pool.query("SELECT * FROM corporate_profiles WHERE client_id = ANY($1)", [ids]),
    pool.query("SELECT client_id, count(*)::int AS n FROM corporate_contacts WHERE client_id = ANY($1) GROUP BY client_id", [ids]),
  ]);
  const pById = new Map(profs.rows.map((r: any) => [r.client_id, camel(r)]));
  const nById = new Map(counts.rows.map((r: any) => [r.client_id, r.n]));
  res.json(list.map(c => ({
    id: c.id, name: c.firstName, email: c.email, phone: c.phone, advisorId: c.advisorId,
    ...(pById.get(c.id) ?? {}), contactCount: nById.get(c.id) ?? 0,
  })));
});

// ── Create ────────────────────────────────────────────────────────────────────
corporateRouter.post("/", isAuthenticated, denyHostUsers, async (req: any, res) => {
  const caller = await getStaffFromSession(req);
  const name = str(req.body.name);
  if (!name) return res.status(400).json({ message: "Company name is required", field: "name" });
  let advisorId = req.body.advisorId === undefined || req.body.advisorId === null || req.body.advisorId === "" ? null : Number(req.body.advisorId);
  if (advisorId === null) advisorId = caller && caller.role !== "office_admin" ? caller.id : null;
  if (!(await validateClientAdvisorAssignment(req, res, advisorId))) return;
  const companyId = await getCompanyId(req);
  const client = await storage.createClient({
    firstName: name, lastName: "", email: str(req.body.email) ?? "", phone: str(req.body.phone),
    advisorId, companyId, clientType: "corporate", retainedByStaffId: await retainedByAfterAssign(caller, advisorId),
  } as any);
  await upsertProfile(client.id, { legalName: name, ...req.body });
  res.status(201).json({ id: client.id });
});

// ── Detail ────────────────────────────────────────────────────────────────────
corporateRouter.get("/:id", isAuthenticated, denyHostUsers, async (req: any, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || !(await verifyClientOwnership(req, res, id))) return;
  const base = await loadCorporate(id);
  if (!base) return res.status(404).json({ message: "Corporate client not found" });
  const [contacts, policies] = await Promise.all([
    pool.query("SELECT * FROM corporate_contacts WHERE client_id = $1 ORDER BY id", [id]),
    pool.query("SELECT * FROM corporate_policies WHERE client_id = $1 ORDER BY id", [id]),
  ]);
  const c = base.client;
  res.json({
    id, name: c.firstName, email: c.email, phone: c.phone, advisorId: c.advisorId,
    profile: base.profile, contacts: contacts.rows.map(camel), policies: policies.rows.map(camel),
  });
});

// ── Update ────────────────────────────────────────────────────────────────────
async function updateCorporate(req: any, res: any) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || !(await verifyClientOwnership(req, res, id))) return;
  const base = await loadCorporate(id);
  if (!base) return res.status(404).json({ message: "Corporate client not found" });
  const upd: any = {};
  if (req.body.name !== undefined) {
    const n = str(req.body.name);
    if (!n) return res.status(400).json({ message: "Company name is required", field: "name" });
    upd.firstName = n;
  }
  if (req.body.email !== undefined) upd.email = str(req.body.email) ?? "";
  if (req.body.phone !== undefined) upd.phone = str(req.body.phone);
  if (req.body.advisorId !== undefined) {
    const adv = req.body.advisorId === null || req.body.advisorId === "" ? null : Number(req.body.advisorId);
    if (adv !== base.client.advisorId) {
      if (!(await validateClientAdvisorAssignment(req, res, adv))) return;
      upd.advisorId = adv;
      upd.retainedByStaffId = await retainedByAfterAssign(await getStaffFromSession(req), adv);
      if (adv) {
        await pool.query(
          `UPDATE tasks SET assigned_to_staff_id = $1, updated_at = now()
            WHERE client_id = $2 AND status <> 'completed' AND assigned_to_staff_id IS DISTINCT FROM $1`, [adv, id]);
      }
    }
  }
  if (Object.keys(upd).length) await storage.updateClient(id, upd);
  await upsertProfile(id, req.body);
  res.json({ id });
}
corporateRouter.put("/:id", isAuthenticated, denyHostUsers, updateCorporate);
corporateRouter.patch("/:id", isAuthenticated, denyHostUsers, updateCorporate);

corporateRouter.delete("/:id", isAuthenticated, denyHostUsers, async (req: any, res) => {
  const caller = await getStaffFromSession(req);
  if (!caller || !canDeleteClients(caller.role)) {
    return res.status(403).json({ message: "Only the General Manager or a Sales Manager can delete clients" });
  }
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || !(await verifyClientOwnership(req, res, id))) return;
  if (!(await loadCorporate(id))) return res.status(404).json({ message: "Corporate client not found" });
  await deleteClientCascade(id);
  await pool.query("DELETE FROM corporate_profiles WHERE client_id = $1", [id]);
  res.status(204).send();
});

// ── Contacts & owners / policies (generic child CRUD) ─────────────────────────
function childCrud(path: string, table: string, fields: { key: string; col: string; kind: "text" | "num" | "int" }[], required: string) {
  const read = (body: any, partial: boolean) => {
    const cols: string[] = []; const vals: any[] = [];
    for (const f of fields) {
      if (partial && body[f.key] === undefined) continue;
      cols.push(f.col);
      vals.push(f.kind === "text" ? str(body[f.key]) : f.kind === "int" ? (num(body[f.key]) === null ? null : Math.trunc(num(body[f.key])!)) : num(body[f.key]));
    }
    return { cols, vals };
  };
  corporateRouter.post(`/:id/${path}`, isAuthenticated, denyHostUsers, async (req: any, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || !(await verifyClientOwnership(req, res, id))) return;
    if (!(await loadCorporate(id))) return res.status(404).json({ message: "Corporate client not found" });
    if (!str(req.body[required])) return res.status(400).json({ message: `${required} is required`, field: required });
    const { cols, vals } = read(req.body, false);
    // blank role/type/status fall back to column defaults
    const keep = cols.map((c, i) => ({ c, v: vals[i] })).filter(x => x.v !== null);
    const q = `INSERT INTO ${table} (client_id${keep.map(k => ", " + k.c).join("")}) VALUES ($1${keep.map((_, i) => `, $${i + 2}`).join("")}) RETURNING *`;
    const r = await pool.query(q, [id, ...keep.map(k => k.v)]);
    res.status(201).json(camel(r.rows[0]));
  });
  const edit = async (req: any, res: any) => {
    const id = Number(req.params.id); const rid = Number(req.params.rid);
    if (!Number.isInteger(id) || !Number.isInteger(rid) || !(await verifyClientOwnership(req, res, id))) return;
    const { cols, vals } = read(req.body, true);
    if (!cols.length) return res.status(400).json({ message: "Nothing to update" });
    const sets = cols.map((c, i) => `${c} = $${i + 3}`).join(", ");
    const r = await pool.query(`UPDATE ${table} SET ${sets} WHERE id = $1 AND client_id = $2 RETURNING *`, [rid, id, ...vals]);
    if (!r.rows[0]) return res.status(404).json({ message: "Not found" });
    res.json(camel(r.rows[0]));
  };
  corporateRouter.put(`/:id/${path}/:rid`, isAuthenticated, denyHostUsers, edit);
  corporateRouter.patch(`/:id/${path}/:rid`, isAuthenticated, denyHostUsers, edit);
  corporateRouter.delete(`/:id/${path}/:rid`, isAuthenticated, denyHostUsers, async (req: any, res) => {
    const id = Number(req.params.id); const rid = Number(req.params.rid);
    if (!Number.isInteger(id) || !Number.isInteger(rid) || !(await verifyClientOwnership(req, res, id))) return;
    await pool.query(`DELETE FROM ${table} WHERE id = $1 AND client_id = $2`, [rid, id]);
    res.status(204).send();
  });
}

childCrud("contacts", "corporate_contacts", [
  { key: "name", col: "name", kind: "text" }, { key: "role", col: "role", kind: "text" }, { key: "title", col: "title", kind: "text" },
  { key: "email", col: "email", kind: "text" }, { key: "phone", col: "phone", kind: "text" },
  { key: "ownershipPct", col: "ownership_pct", kind: "num" }, { key: "linkedClientId", col: "linked_client_id", kind: "int" },
  { key: "notes", col: "notes", kind: "text" },
], "name");

childCrud("policies", "corporate_policies", [
  { key: "policyType", col: "policy_type", kind: "text" }, { key: "carrier", col: "carrier", kind: "text" },
  { key: "policyNumber", col: "policy_number", kind: "text" }, { key: "insuredName", col: "insured_name", kind: "text" },
  { key: "coverageAmount", col: "coverage_amount", kind: "num" }, { key: "premium", col: "premium", kind: "num" },
  { key: "premiumFrequency", col: "premium_frequency", kind: "text" }, { key: "policyOwner", col: "policy_owner", kind: "text" },
  { key: "beneficiary", col: "beneficiary", kind: "text" }, { key: "startDate", col: "start_date", kind: "text" },
  { key: "renewalDate", col: "renewal_date", kind: "text" }, { key: "status", col: "status", kind: "text" },
  { key: "notes", col: "notes", kind: "text" },
], "policyType");

// ── Tasks for this company ────────────────────────────────────────────────────
corporateRouter.get("/:id/tasks", isAuthenticated, denyHostUsers, async (req: any, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || !(await verifyClientOwnership(req, res, id))) return;
  const r = await pool.query(
    `SELECT t.id, t.title, t.description, t.due_date, t.priority, t.status, t.assigned_to_staff_id,
            s.first_name AS assignee_first, s.last_name AS assignee_last
       FROM tasks t LEFT JOIN staff s ON s.id = t.assigned_to_staff_id
      WHERE t.client_id = $1 ORDER BY (t.status = 'completed'), t.due_date NULLS LAST, t.id`, [id]);
  res.json(r.rows.map(camel));
});

corporateRouter.post("/:id/tasks", isAuthenticated, denyHostUsers, async (req: any, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || !(await verifyClientOwnership(req, res, id))) return;
  const caller = await getStaffFromSession(req);
  const base = await loadCorporate(id);
  if (!caller?.companyId || !base) return res.status(404).json({ message: "Corporate client not found" });
  const title = str(req.body.title);
  if (!title) return res.status(400).json({ message: "Title is required", field: "title" });
  const priority = ["low", "medium", "high"].includes(req.body.priority) ? req.body.priority : "medium";
  const r = await pool.query(
    `INSERT INTO tasks (company_id, created_by_staff_id, assigned_to_staff_id, client_id, title, description, due_date, priority, status, visibility)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'pending','private') RETURNING id`,
    [caller.companyId, caller.id, base.client.advisorId ?? caller.id, id, title, str(req.body.description), str(req.body.dueDate), priority]);
  res.status(201).json({ id: r.rows[0].id });
});

corporateRouter.patch("/:id/tasks/:rid", isAuthenticated, denyHostUsers, async (req: any, res) => {
  const id = Number(req.params.id); const rid = Number(req.params.rid);
  if (!Number.isInteger(id) || !Number.isInteger(rid) || !(await verifyClientOwnership(req, res, id))) return;
  const done = req.body.status === "completed";
  const r = await pool.query(
    `UPDATE tasks SET status = $3, completed_at = $4, updated_at = now() WHERE id = $1 AND client_id = $2 RETURNING id`,
    [rid, id, done ? "completed" : "pending", done ? new Date() : null]);
  if (!r.rows[0]) return res.status(404).json({ message: "Not found" });
  res.json({ id: rid });
});

corporateRouter.delete("/:id/tasks/:rid", isAuthenticated, denyHostUsers, async (req: any, res) => {
  const id = Number(req.params.id); const rid = Number(req.params.rid);
  if (!Number.isInteger(id) || !Number.isInteger(rid) || !(await verifyClientOwnership(req, res, id))) return;
  await pool.query("DELETE FROM tasks WHERE id = $1 AND client_id = $2", [rid, id]);
  res.status(204).send();
});
