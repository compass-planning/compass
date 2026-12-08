import express, { Router } from "express";
import { z } from "zod";
import { storage } from "../storage";
import { db, pool } from "../db";
import { eq, inArray } from "drizzle-orm";
import { api } from "@shared/routes";
import { children, documents, activities, insertClientSchema, advisorAssignments } from "@shared/schema";
import { isAuthenticated } from "../auth";
import { syncProfileIncome } from "../incomeSync";
import { retainedByAfterAssign, getVisibleClients, canDeleteClients, canViewFinancial, redactClientForRole, stripFinancialClientFields } from "../access";
import { deleteClientCascade } from "../clientDelete";
import {
  getStaffFromSession, getCompanyId, denyHostUsers,
  verifyClientOwnership, verifyFpRecordOwnership, validateClientAdvisorAssignment,
} from "./middleware";

export const clientsRouter = Router();

/** When a client moves to a new advisor, their open tasks move with them (completed tasks stay as history). */
async function reassignClientTasks(clientId: number, newAdvisorId: number | null | undefined) {
  if (!newAdvisorId) return;
  await pool.query(
    `UPDATE tasks SET assigned_to_staff_id = $1, updated_at = now()
      WHERE client_id = $2 AND status <> 'completed' AND assigned_to_staff_id IS DISTINCT FROM $1`,
    [newAdvisorId, clientId],
  );
}


// ── Clients ───────────────────────────────────────────────────────────────────

clientsRouter.get("/api/clients", isAuthenticated, async (req: any, res) => {
  const currentStaff = await getStaffFromSession(req);
  const companyId = currentStaff?.companyId ?? undefined;

  // No staff session (host user) — return all company clients
  if (!currentStaff) {
    return res.json(await storage.getClients(companyId));
  }

  // Role scope lives in server/access.ts: GM / office admin = whole company; sales manager = own team;
  // advisor = own clients; advisor admin = advisors under their sales manager(s).
  return res.json((await getVisibleClients(currentStaff)).map(c => redactClientForRole(currentStaff.role, c)));
});

clientsRouter.get("/api/clients/:id", isAuthenticated, async (req: any, res) => {
  const clientId = Number(req.params.id);
  if (!(await verifyClientOwnership(req, res, clientId))) return;
  const client = await storage.getClient(clientId);
  if (!client) return res.status(404).json({ message: "Client not found" });
  res.json(redactClientForRole((await getStaffFromSession(req))?.role, client));
});

clientsRouter.post("/api/clients", isAuthenticated, async (req: any, res) => {
  try {
    const caller = await getStaffFromSession(req);
    const input = api.clients.create.input
      .extend({
        advisorId: z.coerce.number().optional().nullable(),
        spouseId: z.coerce.number().optional().nullable(),
      })
      .parse(stripFinancialClientFields(caller?.role, req.body));
    // New clients belong to whoever creates them unless they pick someone they're allowed to assign to.
    // Office admins aren't advisors, so theirs start unassigned. Advisors can only ever own their own.
    let advisorId = input.advisorId;
    if (advisorId === undefined || advisorId === null) {
      advisorId = caller && caller.role !== "office_admin" ? caller.id : null;
    }
    if (!(await validateClientAdvisorAssignment(req, res, advisorId))) return;
    const companyId = await getCompanyId(req);
    const client = await storage.createClient({ ...input, advisorId, companyId, retainedByStaffId: await retainedByAfterAssign(caller, advisorId) } as any);
    if (client.spouseId) {
      await storage.updateClient(client.spouseId, { spouseId: client.id });
    }
    await syncProfileIncome(client.id);
    res.status(201).json(redactClientForRole(caller?.role, client));
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({
        message: err.errors[0].message,
        field: err.errors[0].path.join("."),
      });
    }
    throw err;
  }
});

clientsRouter.put("/api/clients/:id", isAuthenticated, async (req: any, res) => {
  try {
    const clientId = Number(req.params.id);
    if (!(await verifyClientOwnership(req, res, clientId))) return;
    const existing = await storage.getClient(clientId);
    if (!existing) return res.status(404).json({ message: "Client not found" });
    const callerRole = (await getStaffFromSession(req))?.role;
    const input = api.clients.update.input.parse(stripFinancialClientFields(callerRole, req.body));
    if ((input as any).advisorId !== undefined && (input as any).advisorId !== existing.advisorId && !(await validateClientAdvisorAssignment(req, res, (input as any).advisorId))) return;
    const oldSpouseId = existing.spouseId;
    const newSpouseId = input.spouseId !== undefined ? input.spouseId : oldSpouseId;
    const putUpdate: any = { ...input };
    if ((input as any).advisorId !== undefined && (input as any).advisorId !== existing.advisorId) {
      putUpdate.retainedByStaffId = await retainedByAfterAssign(await getStaffFromSession(req), (input as any).advisorId);
    }
    const client = await storage.updateClient(clientId, putUpdate);
    if ((input as any).advisorId !== undefined && (input as any).advisorId !== existing.advisorId) await reassignClientTasks(clientId, (input as any).advisorId);
    if (oldSpouseId !== newSpouseId) {
      if (oldSpouseId) await storage.updateClient(oldSpouseId, { spouseId: null });
      if (newSpouseId) {
        const newSpouse = await storage.getClient(newSpouseId);
        if (newSpouse?.spouseId && newSpouse.spouseId !== clientId) {
          await storage.updateClient(newSpouse.spouseId, { spouseId: null });
        }
        await storage.updateClient(newSpouseId, { spouseId: clientId });
      }
    }
    await syncProfileIncome(clientId);
    res.json(redactClientForRole(callerRole, client));
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({
        message: err.errors[0].message,
        field: err.errors[0].path.join("."),
      });
    }
    throw err;
  }
});

// PATCH is an alias for PUT — ClientProfileSection uses PATCH
clientsRouter.patch("/api/clients/:id", isAuthenticated, async (req: any, res) => {
  try {
    const clientId = Number(req.params.id);
    if (!(await verifyClientOwnership(req, res, clientId))) return;
    const existing = await storage.getClient(clientId);
    if (!existing) return res.status(404).json({ message: "Client not found" });
    const callerRole = (await getStaffFromSession(req))?.role;
    const input = insertClientSchema.partial().parse(stripFinancialClientFields(callerRole, req.body));
    if (input.advisorId !== undefined && input.advisorId !== existing.advisorId && !(await validateClientAdvisorAssignment(req, res, input.advisorId))) return;
    const patchUpdate: any = { ...input };
    if (input.advisorId !== undefined && input.advisorId !== existing.advisorId) {
      patchUpdate.retainedByStaffId = await retainedByAfterAssign(await getStaffFromSession(req), input.advisorId);
    }
    const client = await storage.updateClient(clientId, patchUpdate);
    if (input.advisorId !== undefined && input.advisorId !== existing.advisorId) await reassignClientTasks(clientId, input.advisorId);
    await syncProfileIncome(clientId);
    res.json(redactClientForRole(callerRole, client));
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({
        message: err.errors[0].message,
        field: err.errors[0].path.join("."),
      });
    }
    throw err;
  }
});

// Deleting a client is limited to the General Manager and Sales Managers (Sales Managers: their own team's clients, enforced by verifyClientOwnership).
clientsRouter.delete("/api/clients/:id", isAuthenticated, denyHostUsers, async (req: any, res) => {
  const caller = await getStaffFromSession(req);
  if (!caller || !canDeleteClients(caller.role)) {
    return res.status(403).json({ message: "Only the General Manager or a Sales Manager can delete clients" });
  }
  const clientId = Number(req.params.id);
  if (!Number.isInteger(clientId) || !(await verifyClientOwnership(req, res, clientId))) return;
  await deleteClientCascade(clientId);
  console.info(`[clients] client ${clientId} deleted by staff ${caller.id}`);
  res.status(204).send();
});

// ── Children ──────────────────────────────────────────────────────────────────

clientsRouter.get("/api/clients/:clientId/children", isAuthenticated, async (req: any, res) => {
  const clientId = Number(req.params.clientId);
  if (!(await verifyClientOwnership(req, res, clientId))) return;
  res.json(await storage.getChildrenByClient(clientId));
});

clientsRouter.post("/api/clients/:clientId/children", isAuthenticated, async (req: any, res) => {
  try {
    const clientId = Number(req.params.clientId);
    if (!(await verifyClientOwnership(req, res, clientId))) return;
    const input = api.children.create.input.parse(req.body);
    res.status(201).json(await storage.createChild({ ...input, clientId }));
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({
        message: err.errors[0].message,
        field: err.errors[0].path.join("."),
      });
    }
    throw err;
  }
});

clientsRouter.put("/api/children/:id", isAuthenticated, denyHostUsers, async (req: any, res) => {
  try {
    const id = Number(req.params.id);
    if (!(await verifyFpRecordOwnership(req, res, children, id))) return;
    const input = api.children.update.input.parse(req.body);
    const child = await storage.updateChild(id, input);
    if (!child) return res.status(404).json({ message: "Child not found" });
    res.json(child);
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({
        message: err.errors[0].message,
        field: err.errors[0].path.join("."),
      });
    }
    throw err;
  }
});

clientsRouter.delete("/api/children/:id", isAuthenticated, denyHostUsers, async (req: any, res) => {
  const id = Number(req.params.id);
  if (!(await verifyFpRecordOwnership(req, res, children, id))) return;
  await storage.deleteChild(id);
  res.status(204).send();
});

// ── Documents ─────────────────────────────────────────────────────────────────

clientsRouter.get("/api/clients/:clientId/documents", isAuthenticated, async (req: any, res) => {
  const clientId = Number(req.params.clientId);
  if (!(await verifyClientOwnership(req, res, clientId))) return;
  const docs = await storage.getDocumentsByClient(clientId);
  const f = await pool.query("SELECT document_id, size_bytes, original_name FROM document_files WHERE client_id = $1", [clientId]);
  const byDoc = new Map<number, { size: number; name: string }>(f.rows.map((r: any) => [r.document_id, { size: r.size_bytes, name: r.original_name }]));
  res.json(docs.map(d => ({ ...d, hasFile: byDoc.has(d.id), fileSize: byDoc.get(d.id)?.size ?? null, uploadedName: byDoc.get(d.id)?.name ?? null })));
});

// File upload: raw bytes in the body (no multipart), metadata in the query string. Stored in Postgres (bytea) so it
// persists across deploys without a Fly volume.
const MAX_UPLOAD = 20 * 1024 * 1024;
const ALLOWED_EXT = new Set(["pdf", "doc", "docx", "xls", "xlsx", "csv", "txt", "rtf", "ppt", "pptx", "png", "jpg", "jpeg", "gif", "webp", "heic", "tif", "tiff", "zip", "msg", "eml"]);
const MIME_BY_EXT: Record<string, string> = {
  pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
  csv: "text/csv", txt: "text/plain", zip: "application/zip",
};
const safeName = (n: string) => n.replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").replace(/^\.+/, "").slice(0, 180) || "file";

clientsRouter.post(
  "/api/clients/:clientId/documents/upload",
  isAuthenticated, denyHostUsers,
  express.raw({ type: () => true, limit: MAX_UPLOAD }),
  async (req: any, res) => {
    try {
      const clientId = Number(req.params.clientId);
      if (!(await verifyClientOwnership(req, res, clientId))) return;
      const body = req.body as Buffer;
      if (!Buffer.isBuffer(body) || body.length === 0) return res.status(400).json({ message: "No file received" });
      if (body.length > MAX_UPLOAD) return res.status(413).json({ message: "File is larger than 20 MB" });
      const original = safeName(decodeURIComponent(String(req.query.name || "file")));
      const ext = (original.split(".").pop() || "").toLowerCase();
      if (!ALLOWED_EXT.has(ext)) return res.status(400).json({ message: `.${ext} files are not allowed` });
      const types = ["beneficiary_change", "initial_intake", "kyc_form", "policy_application", "disclosure", "consent_form", "carrier_download", "other"];
      const documentType = types.includes(String(req.query.documentType)) ? String(req.query.documentType) : "other";
      const status = ["pending", "signed", "expired", "draft"].includes(String(req.query.status)) ? String(req.query.status) : "pending";
      const title = String(req.query.title || "").trim().slice(0, 200) || original;
      const description = String(req.query.description || "").trim().slice(0, 1000) || null;
      const signedDate = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.signedDate || "")) ? String(req.query.signedDate) : null;
      const staff = await getStaffFromSession(req);
      const doc = await storage.createDocument({ clientId, title, documentType, description, signedDate, fileName: original, status } as any);
      await pool.query(
        `INSERT INTO document_files (document_id, client_id, original_name, mime_type, size_bytes, data, uploaded_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [doc.id, clientId, original, MIME_BY_EXT[ext] || "application/octet-stream", body.length, body, staff?.id ?? null],
      );
      res.status(201).json({ ...doc, hasFile: true, fileSize: body.length, uploadedName: original });
    } catch (err: any) {
      if (err?.type === "entity.too.large") return res.status(413).json({ message: "File is larger than 20 MB" });
      console.error("[documents/upload]", err);
      res.status(500).json({ message: "Upload failed" });
    }
  },
);

clientsRouter.get("/api/documents/:id/file", isAuthenticated, async (req: any, res) => {
  const id = Number(req.params.id);
  if (!(await verifyFpRecordOwnership(req, res, documents, id))) return;
  const r = await pool.query("SELECT original_name, mime_type, data FROM document_files WHERE document_id = $1", [id]);
  if (!r.rows[0]) return res.status(404).json({ message: "No file attached to this document" });
  const { original_name, mime_type, data } = r.rows[0];
  res.setHeader("Content-Type", mime_type);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(original_name)}`);
  res.send(data);
});

clientsRouter.post("/api/clients/:clientId/documents", isAuthenticated, async (req: any, res) => {
  try {
    const clientId = Number(req.params.clientId);
    if (!(await verifyClientOwnership(req, res, clientId))) return;
    const input = api.documents.create.input.parse(req.body);
    res.status(201).json(await storage.createDocument({ ...input, clientId }));
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({
        message: err.errors[0].message,
        field: err.errors[0].path.join("."),
      });
    }
    throw err;
  }
});

clientsRouter.put("/api/documents/:id", isAuthenticated, denyHostUsers, async (req: any, res) => {
  try {
    const id = Number(req.params.id);
    if (!(await verifyFpRecordOwnership(req, res, documents, id))) return;
    const input = api.documents.update.input.parse(req.body);
    const doc = await storage.updateDocument(id, input);
    if (!doc) return res.status(404).json({ message: "Document not found" });
    res.json(doc);
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({
        message: err.errors[0].message,
        field: err.errors[0].path.join("."),
      });
    }
    throw err;
  }
});

clientsRouter.delete("/api/documents/:id", isAuthenticated, denyHostUsers, async (req: any, res) => {
  const id = Number(req.params.id);
  if (!(await verifyFpRecordOwnership(req, res, documents, id))) return;
  await pool.query("DELETE FROM document_files WHERE document_id = $1", [id]);
  await storage.deleteDocument(id);
  res.status(204).send();
});

// ── Activities ────────────────────────────────────────────────────────────────

clientsRouter.get("/api/clients/:clientId/activities", isAuthenticated, async (req: any, res) => {
  const clientId = Number(req.params.clientId);
  if (!(await verifyClientOwnership(req, res, clientId))) return;
  res.json(await storage.getActivitiesByClient(clientId));
});

clientsRouter.post("/api/clients/:clientId/activities", isAuthenticated, async (req: any, res) => {
  try {
    const clientId = Number(req.params.clientId);
    if (!(await verifyClientOwnership(req, res, clientId))) return;
    const input = api.activities.create.input
      .extend({ date: z.coerce.date() })
      .parse(req.body);
    res.status(201).json(await storage.createActivity({ ...input, clientId }));
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({
        message: err.errors[0].message,
        field: err.errors[0].path.join("."),
      });
    }
    throw err;
  }
});

clientsRouter.delete("/api/activities/:id", isAuthenticated, denyHostUsers, async (req: any, res) => {
  const id = Number(req.params.id);
  if (!(await verifyFpRecordOwnership(req, res, activities, id))) return;
  await storage.deleteActivity(id);
  res.status(204).send();
});

// ── Products ──────────────────────────────────────────────────────────────────

clientsRouter.get("/api/clients/:clientId/products", isAuthenticated, async (req: any, res) => {
  const clientId = Number(req.params.clientId);
  if (!(await verifyClientOwnership(req, res, clientId))) return;
  if (!canViewFinancial((await getStaffFromSession(req))?.role)) return res.status(403).json({ message: "Your role cannot view financial information" });
  res.json(await storage.getProductsByClient(clientId));
});

clientsRouter.post("/api/clients/:clientId/products", isAuthenticated, async (req: any, res) => {
  try {
    const clientId = Number(req.params.clientId);
    if (!(await verifyClientOwnership(req, res, clientId))) return;
    if (!canViewFinancial((await getStaffFromSession(req))?.role)) return res.status(403).json({ message: "Your role cannot view financial information" });
    const input = api.products.create.input
      .extend({ value: z.coerce.string() })
      .parse(req.body);
    const caller = await getStaffFromSession(req);
    if (caller?.companyId) {
      const company = await storage.getCompany(caller.companyId);
      if (company) {
        const typeModuleMap: Record<
          string,
          "moduleInsurance" | "moduleMutualFund" | "moduleSegFund"
        > = {
          insurance: "moduleInsurance",
          mutual_fund: "moduleMutualFund",
          segregated_fund: "moduleSegFund",
        };
        const moduleKey = typeModuleMap[input.type];
        if (moduleKey && company[moduleKey] === false) {
          return res.status(403).json({
            message: `The ${input.type.replace("_", " ")} module is disabled for your company. Contact your General Manager to enable it.`,
          });
        }
      }
    }
    const allCarriers = await storage.getCarriers();
    const matchedCarrier = allCarriers.find(
      c => c.name.toLowerCase() === input.provider.toLowerCase()
    );
    if (!matchedCarrier) {
      return res.status(400).json({
        message: `Unknown carrier "${input.provider}". Must match a carrier in the system.`,
      });
    }
    if (matchedCarrier.type !== input.type) {
      return res.status(400).json({
        message: `Carrier "${input.provider}" is a ${matchedCarrier.type.replace("_", " ")} carrier, not ${input.type.replace("_", " ")}`,
      });
    }
    if (caller) {
      const advisorCarriers = await storage.getAdvisorCarriers(caller.id);
      if (!advisorCarriers.some(ac => ac.carrierId === matchedCarrier.id)) {
        return res.status(400).json({
          message: `Carrier "${input.provider}" is not in your selected carriers. Add it in Settings first.`,
        });
      }
    }
    res.status(201).json(await storage.createProduct({ ...input, clientId }));
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({
        message: err.errors[0].message,
        field: err.errors[0].path.join("."),
      });
    }
    throw err;
  }
});
