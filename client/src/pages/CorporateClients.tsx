/**
 * CorporateClients — Compass Planning advisor edition.
 * Separate list of business clients: company details, contacts & owners, business policies.
 */
import { useEffect, useState, useCallback } from "react";
import { Building2, Plus, Trash2, Pencil, ArrowLeft, Search } from "lucide-react";
import { api } from "../lib/api";

type Row = { id: number; name: string; industry?: string; province?: string; status?: string; contactCount: number; operatingName?: string; businessNumber?: string };
type Contact = { id: number; name: string; role: string; title?: string; email?: string; phone?: string; ownershipPct?: string | null; linkedClientId?: number | null };
type Policy = { id: number; policyType: string; carrier?: string; policyNumber?: string; insuredName?: string; coverageAmount?: string | null; premium?: string | null; premiumFrequency?: string; policyOwner?: string; beneficiary?: string; startDate?: string; renewalDate?: string; status: string; notes?: string };
type Detail = { id: number; name: string; email: string; phone: string | null; profile: any; contacts: Contact[]; policies: Policy[] };

const PROVINCES = ["AB", "BC", "MB", "NB", "NL", "NS", "NT", "NU", "ON", "PE", "QC", "SK", "YT"];
const ROLES: [string, string, string][] = [["owner", "Owner", "Propriétaire"], ["shareholder", "Shareholder", "Actionnaire"], ["key_person", "Key person", "Personne clé"], ["officer", "Officer / Director", "Dirigeant / Administrateur"], ["other", "Other", "Autre"]];
const POLICY_TYPES: [string, string, string][] = [["key_person", "Key person insurance", "Assurance personne clé"], ["group_benefits", "Group benefits", "Avantages collectifs"], ["buy_sell", "Buy-sell insurance", "Assurance achat-vente"], ["other", "Other", "Autre"]];
const FREQ: [string, string, string][] = [["monthly", "Monthly", "Mensuel"], ["quarterly", "Quarterly", "Trimestriel"], ["annual", "Annual", "Annuel"]];
const money = (v?: string | null) => (v == null || v === "" ? "—" : Number(v).toLocaleString("en-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 0 }));

const inp = "w-full px-3 py-2 rounded-lg text-sm text-white placeholder-white/30 bg-white/5 border border-white/10 focus:outline-none focus:border-violet-400";
const lbl = "block text-[11px] font-semibold text-white/60 mb-1";
const panel = "rounded-xl border border-white/10 bg-white/[0.03]";
const btn = "px-4 py-2 rounded-lg text-sm font-semibold text-white bg-violet-600 hover:bg-violet-500 disabled:opacity-50";
const ghost = "px-4 py-2 rounded-lg text-sm border border-white/15 text-white/80 hover:bg-white/5";

export default function CorporateClients({ locale = "en" }: { locale?: "en" | "fr" }) {
  const fr = locale === "fr";
  const L = (en: string, f: string) => (fr ? f : en);
  const [openId, setOpenId] = useState<number | null>(null);
  return (
    <div className="flex-1 h-full overflow-y-auto p-6 text-white" style={{ background: "#0f0a1e" }} data-testid="page-corporate">
      {openId == null ? <List L={L} onOpen={setOpenId} /> : <DetailView id={openId} L={L} fr={fr} onBack={() => setOpenId(null)} />}
    </div>
  );
}
type LFn = (en: string, f: string) => string;

function List({ L, onOpen }: { L: LFn; onOpen: (id: number) => void }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [term, setTerm] = useState("");
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState({ name: "", businessNumber: "", province: "", industry: "", email: "", phone: "" });
  const [err, setErr] = useState("");
  useEffect(() => { api.get<Row[]>("/api/corporate").then(setRows).finally(() => setLoading(false)); }, []);
  const create = async (e: React.FormEvent) => {
    e.preventDefault(); setErr("");
    try { const r = await api.post<{ id: number }>("/api/corporate", f); onOpen(r.id); } catch (x: any) { setErr(x.message); }
  };
  const shown = rows.filter(r => `${r.name} ${r.operatingName ?? ""} ${r.businessNumber ?? ""} ${r.industry ?? ""}`.toLowerCase().includes(term.toLowerCase()));
  return (
    <div className="space-y-5 max-w-6xl">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold">{L("Corporate Clients", "Clients corporatifs")}</h1>
          <p className="text-sm text-white/50">{L("Businesses and their owners — separate from personal clients.", "Entreprises et leurs propriétaires — distinct des clients personnels.")}</p>
        </div>
        <button className={`${btn} flex items-center gap-2`} onClick={() => setAdding(true)} data-testid="button-add-corporate"><Plus className="w-4 h-4" />{L("Add corporate client", "Ajouter un client corporatif")}</button>
      </div>
      <div className="relative max-w-sm">
        <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-white/40" />
        <input className={`${inp} pl-9`} value={term} onChange={e => setTerm(e.target.value)} placeholder={L("Search companies…", "Rechercher…")} data-testid="input-search-corporate" />
      </div>
      <div className={`${panel} overflow-hidden`}>
        <table className="w-full text-sm">
          <thead className="text-left text-[11px] uppercase tracking-wide text-white/40 bg-white/5"><tr>
            <th className="px-4 py-3">{L("Company", "Entreprise")}</th><th className="px-4 py-3">{L("Industry", "Secteur")}</th><th className="px-4 py-3">{L("Province", "Province")}</th><th className="px-4 py-3">{L("Contacts", "Contacts")}</th><th className="px-4 py-3">{L("Status", "Statut")}</th>
          </tr></thead>
          <tbody>
            {loading && <tr><td colSpan={5} className="px-4 py-6 text-center text-white/40">…</td></tr>}
            {!loading && shown.length === 0 && <tr><td colSpan={5} className="px-4 py-10 text-center text-white/40" data-testid="text-no-corporate"><Building2 className="w-8 h-8 mx-auto mb-2 opacity-40" />{L("No corporate clients yet.", "Aucun client corporatif.")}</td></tr>}
            {shown.map(r => (
              <tr key={r.id} className="border-t border-white/10 hover:bg-white/5 cursor-pointer" onClick={() => onOpen(r.id)} data-testid={`row-corporate-${r.id}`}>
                <td className="px-4 py-3 font-semibold">{r.name}</td><td className="px-4 py-3">{r.industry || "—"}</td><td className="px-4 py-3">{r.province || "—"}</td><td className="px-4 py-3">{r.contactCount}</td><td className="px-4 py-3 capitalize">{r.status || "active"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {adding && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4" onClick={() => setAdding(false)}>
          <form onSubmit={create} onClick={e => e.stopPropagation()} className="w-full max-w-lg rounded-2xl p-6 space-y-3 border border-white/10" style={{ background: "#16102b" }} data-testid="form-add-corporate">
            <h2 className="text-lg font-bold">{L("New corporate client", "Nouveau client corporatif")}</h2>
            <div><label className={lbl}>{L("Company name", "Nom de l'entreprise")} *</label><input autoFocus className={inp} value={f.name} onChange={e => setF({ ...f, name: e.target.value })} data-testid="input-corp-name" /></div>
            <div className="grid grid-cols-2 gap-3">
              <div><label className={lbl}>{L("Business number", "Numéro d'entreprise")}</label><input className={inp} value={f.businessNumber} onChange={e => setF({ ...f, businessNumber: e.target.value })} /></div>
              <div><label className={lbl}>{L("Province", "Province")}</label><select className={inp} value={f.province} onChange={e => setF({ ...f, province: e.target.value })} data-testid="select-corp-province"><option value="">—</option>{PROVINCES.map(p => <option key={p}>{p}</option>)}</select></div>
              <div><label className={lbl}>{L("Industry", "Secteur")}</label><input className={inp} value={f.industry} onChange={e => setF({ ...f, industry: e.target.value })} /></div>
              <div><label className={lbl}>{L("Email", "Courriel")}</label><input className={inp} value={f.email} onChange={e => setF({ ...f, email: e.target.value })} /></div>
            </div>
            {err && <p className="text-sm text-red-400">{err}</p>}
            <div className="flex justify-end gap-2"><button type="button" className={ghost} onClick={() => setAdding(false)}>{L("Cancel", "Annuler")}</button><button className={btn} disabled={!f.name.trim()} data-testid="button-save-corporate">{L("Create", "Créer")}</button></div>
          </form>
        </div>
      )}
    </div>
  );
}

function DetailView({ id, L, fr, onBack }: { id: number; L: LFn; fr: boolean; onBack: () => void }) {
  const [d, setD] = useState<Detail | null>(null);
  const [tab, setTab] = useState<"overview" | "contacts" | "policies">("overview");
  const load = useCallback(() => api.get<Detail>(`/api/corporate/${id}`).then(setD), [id]);
  useEffect(() => { load(); }, [load]);
  const del = async () => {
    if (!d || !window.confirm(L(`Permanently delete ${d.name}?`, `Supprimer définitivement ${d.name} ?`))) return;
    await api.delete(`/api/corporate/${id}`); onBack();
  };
  if (!d) return <p className="text-white/50">…</p>;
  const tabs: ["overview" | "contacts" | "policies", string][] = [["overview", L("Company Details", "Détails de l'entreprise")], ["contacts", L("Contacts & Owners", "Contacts et propriétaires")], ["policies", L("Business Policies", "Polices d'entreprise")]];
  return (
    <div className="space-y-5 max-w-6xl" data-testid="page-corporate-detail">
      <button onClick={onBack} className="flex items-center gap-1 text-sm text-white/60 hover:text-white" data-testid="button-back-corporate"><ArrowLeft className="w-4 h-4" />{L("Corporate Clients", "Clients corporatifs")}</button>
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3"><div className="w-11 h-11 rounded-xl bg-violet-500/20 text-violet-300 flex items-center justify-center"><Building2 className="w-6 h-6" /></div>
          <div><h1 className="text-2xl font-bold" data-testid="text-corp-title">{d.name}</h1><p className="text-sm text-white/50">{[d.profile.industry, d.profile.province].filter(Boolean).join(" · ") || L("Corporate client", "Client corporatif")}</p></div></div>
        <button onClick={del} className="flex items-center gap-2 px-3 py-2 rounded-lg border border-red-400/40 text-red-300 hover:bg-red-500/10 text-sm" data-testid="button-delete-corporate"><Trash2 className="w-4 h-4" />{L("Delete", "Supprimer")}</button>
      </div>
      <div className="flex gap-1 border-b border-white/10">
        {tabs.map(([k, t]) => <button key={k} onClick={() => setTab(k)} data-testid={`tab-corp-${k}`} className={`px-4 py-2 text-sm font-semibold border-b-2 -mb-px ${tab === k ? "border-violet-400 text-violet-300" : "border-transparent text-white/50 hover:text-white"}`}>{t}</button>)}
      </div>
      {tab === "overview" && <Overview d={d} L={L} onSaved={load} />}
      {tab === "contacts" && <Contacts d={d} L={L} fr={fr} onChange={load} />}
      {tab === "policies" && <Policies d={d} L={L} fr={fr} onChange={load} />}
    </div>
  );
}

function Overview({ d, L, onSaved }: { d: Detail; L: LFn; onSaved: () => void }) {
  const init = () => ({ name: d.name, email: d.email ?? "", phone: d.phone ?? "", legalName: d.profile.legalName ?? "", operatingName: d.profile.operatingName ?? "", businessNumber: d.profile.businessNumber ?? "", incorporationDate: d.profile.incorporationDate ?? "", province: d.profile.province ?? "", industry: d.profile.industry ?? "", employees: d.profile.employees ?? "", website: d.profile.website ?? "", address: d.profile.address ?? "", city: d.profile.city ?? "", postalCode: d.profile.postalCode ?? "", status: d.profile.status ?? "active", notes: d.profile.notes ?? "" });
  const [f, setF] = useState<any>(init);
  const [msg, setMsg] = useState("");
  useEffect(() => setF(init()), [d]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setMsg("");
    try { await api.put(`/api/corporate/${d.id}`, { ...f, employees: f.employees === "" ? null : Number(f.employees) }); setMsg(L("Saved", "Enregistré")); onSaved(); } catch (x: any) { setMsg(x.message); }
  };
  const fld = (k: string, en: string, fr: string, type = "text") => <div><label className={lbl}>{L(en, fr)}</label><input type={type} className={inp} value={f[k]} onChange={set(k)} data-testid={`input-corp-${k}`} /></div>;
  return (
    <form onSubmit={save} className="space-y-4" data-testid="form-corp-overview">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {fld("name", "Company name", "Nom de l'entreprise")}{fld("legalName", "Legal name", "Dénomination sociale")}{fld("operatingName", "Operating name", "Nom commercial")}
        {fld("businessNumber", "Business number (BN)", "Numéro d'entreprise (NE)")}{fld("incorporationDate", "Incorporation date", "Date de constitution", "date")}
        <div><label className={lbl}>{L("Province", "Province")}</label><select className={inp} value={f.province} onChange={set("province")} data-testid="select-corp-province"><option value="">—</option>{PROVINCES.map(p => <option key={p}>{p}</option>)}</select></div>
        {fld("industry", "Industry", "Secteur d'activité")}{fld("employees", "Employees", "Employés", "number")}{fld("website", "Website", "Site Web")}
        {fld("address", "Address", "Adresse")}{fld("city", "City", "Ville")}{fld("postalCode", "Postal code", "Code postal")}
        {fld("email", "Email", "Courriel")}{fld("phone", "Phone", "Téléphone")}
        <div><label className={lbl}>{L("Status", "Statut")}</label><select className={inp} value={f.status} onChange={set("status")}><option value="prospect">{L("Prospect", "Prospect")}</option><option value="active">{L("Active", "Actif")}</option><option value="inactive">{L("Inactive", "Inactif")}</option></select></div>
      </div>
      <div><label className={lbl}>{L("Notes", "Notes")}</label><textarea rows={4} className={inp} value={f.notes} onChange={set("notes")} data-testid="input-corp-notes" /></div>
      <div className="flex items-center gap-3"><button className={btn} data-testid="button-save-overview">{L("Save", "Enregistrer")}</button>{msg && <span className="text-sm text-white/60" data-testid="text-overview-msg">{msg}</span>}</div>
    </form>
  );
}

function Contacts({ d, L, fr, onChange }: { d: Detail; L: LFn; fr: boolean; onChange: () => void }) {
  const [personal, setPersonal] = useState<{ id: number; firstName: string; lastName: string }[]>([]);
  useEffect(() => { api.get<any[]>("/api/clients").then(setPersonal).catch(() => {}); }, []);
  const blank = { name: "", role: "owner", title: "", email: "", phone: "", ownershipPct: "", linkedClientId: "" };
  const [f, setF] = useState<any>(blank);
  const [editing, setEditing] = useState<number | null>(null);
  const [err, setErr] = useState("");
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const roleLabel = (k: string) => { const r = ROLES.find(x => x[0] === k); return r ? (fr ? r[2] : r[1]) : k; };
  const total = d.contacts.reduce((a, c) => a + (Number(c.ownershipPct) || 0), 0);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr("");
    const body = { ...f, ownershipPct: f.ownershipPct === "" ? null : Number(f.ownershipPct), linkedClientId: f.linkedClientId === "" ? null : Number(f.linkedClientId) };
    try { editing ? await api.put(`/api/corporate/${d.id}/contacts/${editing}`, body) : await api.post(`/api/corporate/${d.id}/contacts`, body); setF(blank); setEditing(null); onChange(); } catch (x: any) { setErr(x.message); }
  };
  const edit = (c: Contact) => { setEditing(c.id); setF({ name: c.name, role: c.role, title: c.title ?? "", email: c.email ?? "", phone: c.phone ?? "", ownershipPct: c.ownershipPct ?? "", linkedClientId: c.linkedClientId ?? "" }); };
  const remove = async (c: Contact) => { if (window.confirm(L(`Remove ${c.name}?`, `Retirer ${c.name} ?`))) { await api.delete(`/api/corporate/${d.id}/contacts/${c.id}`); onChange(); } };
  const pName = (id?: number | null) => { const p = personal.find(x => x.id === id); return p ? `${p.firstName} ${p.lastName}` : id ? `#${id}` : "—"; };
  return (
    <div className="space-y-5" data-testid="corp-contacts">
      <div className={`${panel} overflow-hidden`}><table className="w-full text-sm">
        <thead className="text-left text-[11px] uppercase tracking-wide text-white/40 bg-white/5"><tr><th className="px-4 py-2">{L("Name", "Nom")}</th><th className="px-4 py-2">{L("Role", "Rôle")}</th><th className="px-4 py-2">{L("Ownership", "Participation")}</th><th className="px-4 py-2">{L("Contact", "Coordonnées")}</th><th className="px-4 py-2">{L("Client file", "Dossier client")}</th><th /></tr></thead>
        <tbody>
          {d.contacts.length === 0 && <tr><td colSpan={6} className="px-4 py-6 text-center text-white/40">{L("No contacts yet.", "Aucun contact.")}</td></tr>}
          {d.contacts.map(c => (
            <tr key={c.id} className="border-t border-white/10" data-testid={`row-contact-${c.id}`}>
              <td className="px-4 py-2 font-semibold">{c.name}{c.title && <span className="block text-xs font-normal text-white/50">{c.title}</span>}</td><td className="px-4 py-2">{roleLabel(c.role)}</td>
              <td className="px-4 py-2">{c.ownershipPct != null && c.ownershipPct !== "" ? `${Number(c.ownershipPct)}%` : "—"}</td><td className="px-4 py-2">{[c.email, c.phone].filter(Boolean).join(" · ") || "—"}</td><td className="px-4 py-2">{pName(c.linkedClientId)}</td>
              <td className="px-4 py-2 text-right whitespace-nowrap"><button onClick={() => edit(c)} aria-label="Edit" className="p-1 text-white/50 hover:text-white"><Pencil className="w-4 h-4" /></button><button onClick={() => remove(c)} aria-label="Delete" className="p-1 text-white/50 hover:text-red-400" data-testid={`button-delete-contact-${c.id}`}><Trash2 className="w-4 h-4" /></button></td>
            </tr>
          ))}
        </tbody>
        {d.contacts.some(c => c.ownershipPct) && <tfoot><tr className="border-t border-white/10 bg-white/5"><td className="px-4 py-2 font-semibold" colSpan={2}>{L("Total ownership listed", "Participation totale indiquée")}</td><td className={`px-4 py-2 font-semibold ${total > 100 ? "text-red-400" : ""}`} data-testid="text-total-ownership">{Math.round(total * 100) / 100}%</td><td colSpan={3} className="px-4 py-2 text-xs text-white/50">{total > 100 ? L("Exceeds 100%", "Dépasse 100 %") : ""}</td></tr></tfoot>}
      </table></div>
      <form onSubmit={submit} className={`${panel} p-4 space-y-3`} data-testid="form-contact">
        <h3 className="font-semibold">{editing ? L("Edit contact", "Modifier le contact") : L("Add a person", "Ajouter une personne")}</h3>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div><label className={lbl}>{L("Name", "Nom")} *</label><input className={inp} value={f.name} onChange={set("name")} data-testid="input-contact-name" /></div>
          <div><label className={lbl}>{L("Role", "Rôle")}</label><select className={inp} value={f.role} onChange={set("role")} data-testid="select-contact-role">{ROLES.map(r => <option key={r[0]} value={r[0]}>{fr ? r[2] : r[1]}</option>)}</select></div>
          <div><label className={lbl}>{L("Title", "Titre")}</label><input className={inp} value={f.title} onChange={set("title")} /></div>
          <div><label className={lbl}>{L("Ownership %", "Participation %")}</label><input type="number" step="0.01" min="0" max="100" className={inp} value={f.ownershipPct} onChange={set("ownershipPct")} data-testid="input-contact-pct" /></div>
          <div><label className={lbl}>{L("Email", "Courriel")}</label><input className={inp} value={f.email} onChange={set("email")} /></div>
          <div><label className={lbl}>{L("Phone", "Téléphone")}</label><input className={inp} value={f.phone} onChange={set("phone")} /></div>
          <div className="md:col-span-2"><label className={lbl}>{L("Link to personal client (optional)", "Lier à un client personnel (facultatif)")}</label><select className={inp} value={f.linkedClientId} onChange={set("linkedClientId")} data-testid="select-contact-link"><option value="">—</option>{personal.map(p => <option key={p.id} value={p.id}>{p.firstName} {p.lastName}</option>)}</select></div>
        </div>
        {err && <p className="text-sm text-red-400">{err}</p>}
        <div className="flex justify-end gap-2">{editing && <button type="button" className={ghost} onClick={() => { setEditing(null); setF(blank); }}>{L("Cancel", "Annuler")}</button>}<button className={btn} disabled={!f.name.trim()} data-testid="button-save-contact">{editing ? L("Save", "Enregistrer") : L("Add", "Ajouter")}</button></div>
      </form>
    </div>
  );
}

function Policies({ d, L, fr, onChange }: { d: Detail; L: LFn; fr: boolean; onChange: () => void }) {
  const blank = { policyType: "key_person", carrier: "", policyNumber: "", insuredName: "", coverageAmount: "", premium: "", premiumFrequency: "monthly", policyOwner: "", beneficiary: "", startDate: "", renewalDate: "", status: "active", notes: "" };
  const [f, setF] = useState<any>(blank);
  const [editing, setEditing] = useState<number | null>(null);
  const [err, setErr] = useState("");
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const typeLabel = (k: string) => { const r = POLICY_TYPES.find(x => x[0] === k); return r ? (fr ? r[2] : r[1]) : k; };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr("");
    try { editing ? await api.put(`/api/corporate/${d.id}/policies/${editing}`, f) : await api.post(`/api/corporate/${d.id}/policies`, f); setF(blank); setEditing(null); onChange(); } catch (x: any) { setErr(x.message); }
  };
  const edit = (p: Policy) => { setEditing(p.id); const o: any = { ...blank }; for (const k of Object.keys(blank)) o[k] = (p as any)[k] ?? ""; setF(o); };
  const remove = async (p: Policy) => { if (window.confirm(L("Delete this policy record?", "Supprimer cette police ?"))) { await api.delete(`/api/corporate/${d.id}/policies/${p.id}`); onChange(); } };
  return (
    <div className="space-y-5" data-testid="corp-policies">
      <div className={`${panel} overflow-hidden`}><table className="w-full text-sm">
        <thead className="text-left text-[11px] uppercase tracking-wide text-white/40 bg-white/5"><tr><th className="px-4 py-2">{L("Type", "Type")}</th><th className="px-4 py-2">{L("Carrier / Policy #", "Assureur / Police n°")}</th><th className="px-4 py-2">{L("Insured / Group", "Assuré / Groupe")}</th><th className="px-4 py-2">{L("Coverage", "Protection")}</th><th className="px-4 py-2">{L("Premium", "Prime")}</th><th className="px-4 py-2">{L("Renewal", "Renouvellement")}</th><th className="px-4 py-2">{L("Status", "Statut")}</th><th /></tr></thead>
        <tbody>
          {d.policies.length === 0 && <tr><td colSpan={8} className="px-4 py-6 text-center text-white/40">{L("No business policies recorded.", "Aucune police d'entreprise.")}</td></tr>}
          {d.policies.map(p => (
            <tr key={p.id} className="border-t border-white/10" data-testid={`row-policy-${p.id}`}>
              <td className="px-4 py-2 font-semibold">{typeLabel(p.policyType)}</td><td className="px-4 py-2">{p.carrier || "—"}{p.policyNumber && <span className="block text-xs text-white/50">{p.policyNumber}</span>}</td>
              <td className="px-4 py-2">{p.insuredName || "—"}</td><td className="px-4 py-2">{money(p.coverageAmount)}</td><td className="px-4 py-2">{money(p.premium)}</td><td className="px-4 py-2">{p.renewalDate || "—"}</td><td className="px-4 py-2 capitalize">{p.status}</td>
              <td className="px-4 py-2 text-right whitespace-nowrap"><button onClick={() => edit(p)} aria-label="Edit" className="p-1 text-white/50 hover:text-white"><Pencil className="w-4 h-4" /></button><button onClick={() => remove(p)} aria-label="Delete" className="p-1 text-white/50 hover:text-red-400" data-testid={`button-delete-policy-${p.id}`}><Trash2 className="w-4 h-4" /></button></td>
            </tr>
          ))}
        </tbody>
      </table></div>
      <form onSubmit={submit} className={`${panel} p-4 space-y-3`} data-testid="form-policy">
        <h3 className="font-semibold">{editing ? L("Edit policy", "Modifier la police") : L("Add a business policy", "Ajouter une police d'entreprise")}</h3>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div><label className={lbl}>{L("Type", "Type")}</label><select className={inp} value={f.policyType} onChange={set("policyType")} data-testid="select-policy-type">{POLICY_TYPES.map(r => <option key={r[0]} value={r[0]}>{fr ? r[2] : r[1]}</option>)}</select></div>
          <div><label className={lbl}>{L("Carrier", "Assureur")}</label><input className={inp} value={f.carrier} onChange={set("carrier")} data-testid="input-policy-carrier" /></div>
          <div><label className={lbl}>{L("Policy number", "Numéro de police")}</label><input className={inp} value={f.policyNumber} onChange={set("policyNumber")} /></div>
          <div><label className={lbl}>{f.policyType === "group_benefits" ? L("Group / plan name", "Groupe / régime") : L("Insured person", "Personne assurée")}</label><input className={inp} value={f.insuredName} onChange={set("insuredName")} /></div>
          <div><label className={lbl}>{L("Coverage amount", "Montant de protection")}</label><input type="number" min="0" className={inp} value={f.coverageAmount} onChange={set("coverageAmount")} data-testid="input-policy-coverage" /></div>
          <div><label className={lbl}>{L("Premium", "Prime")}</label><input type="number" min="0" step="0.01" className={inp} value={f.premium} onChange={set("premium")} /></div>
          <div><label className={lbl}>{L("Premium frequency", "Fréquence")}</label><select className={inp} value={f.premiumFrequency} onChange={set("premiumFrequency")}>{FREQ.map(r => <option key={r[0]} value={r[0]}>{fr ? r[2] : r[1]}</option>)}</select></div>
          <div><label className={lbl}>{L("Status", "Statut")}</label><select className={inp} value={f.status} onChange={set("status")}><option value="active">{L("Active", "Active")}</option><option value="pending">{L("Pending", "En attente")}</option><option value="lapsed">{L("Lapsed", "Échue")}</option><option value="terminated">{L("Terminated", "Résiliée")}</option></select></div>
          <div><label className={lbl}>{L("Policy owner", "Titulaire")}</label><input className={inp} value={f.policyOwner} onChange={set("policyOwner")} /></div>
          <div><label className={lbl}>{L("Beneficiary", "Bénéficiaire")}</label><input className={inp} value={f.beneficiary} onChange={set("beneficiary")} /></div>
          <div><label className={lbl}>{L("Start date", "Date d'effet")}</label><input type="date" className={inp} value={f.startDate} onChange={set("startDate")} /></div>
          <div><label className={lbl}>{L("Renewal date", "Date de renouvellement")}</label><input type="date" className={inp} value={f.renewalDate} onChange={set("renewalDate")} /></div>
        </div>
        <div><label className={lbl}>{L("Notes", "Notes")}</label><input className={inp} value={f.notes} onChange={set("notes")} /></div>
        {err && <p className="text-sm text-red-400">{err}</p>}
        <div className="flex justify-end gap-2">{editing && <button type="button" className={ghost} onClick={() => { setEditing(null); setF(blank); }}>{L("Cancel", "Annuler")}</button>}<button className={btn} data-testid="button-save-policy">{editing ? L("Save", "Enregistrer") : L("Add", "Ajouter")}</button></div>
      </form>
    </div>
  );
}
