import { useEffect, useState } from "react";
import { Link, useLocation, useRoute } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Plus, Trash2, Pencil, Building2, Check } from "lucide-react";
import { AppLayout } from "@/components/AppLayout";
import { ClientDocumentsTab } from "@/components/ClientDocumentsTab";
import { useT } from "@/hooks/useT";
import { useCurrentStaff } from "@/hooks/use-users";
import { PROVINCES, inputCls, labelCls, useAdvisors } from "./CorporateClients";

type Contact = { id: number; name: string; role: string; title?: string; email?: string; phone?: string; ownershipPct?: string | null; linkedClientId?: number | null; notes?: string };
type Policy = { id: number; policyType: string; carrier?: string; policyNumber?: string; insuredName?: string; coverageAmount?: string | null; premium?: string | null; premiumFrequency?: string; policyOwner?: string; beneficiary?: string; startDate?: string; renewalDate?: string; status: string; notes?: string };
type Detail = { id: number; name: string; email: string; phone: string | null; advisorId: number | null; profile: any; contacts: Contact[]; policies: Policy[] };

const ROLES: [string, string, string][] = [["owner", "Owner", "Propriétaire"], ["shareholder", "Shareholder", "Actionnaire"], ["key_person", "Key person", "Personne clé"], ["officer", "Officer / Director", "Dirigeant / Administrateur"], ["other", "Other", "Autre"]];
const POLICY_TYPES: [string, string, string][] = [["key_person", "Key person insurance", "Assurance personne clé"], ["group_benefits", "Group benefits", "Avantages collectifs"], ["buy_sell", "Buy-sell insurance", "Assurance achat-vente"], ["other", "Other", "Autre"]];
const FREQ: [string, string, string][] = [["monthly", "Monthly", "Mensuel"], ["quarterly", "Quarterly", "Trimestriel"], ["annual", "Annual", "Annuel"]];
const money = (v?: string | null) => (v == null || v === "" ? "—" : Number(v).toLocaleString("en-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 0 }));

type TabKey = "overview" | "contacts" | "policies" | "documents" | "notes" | "tasks";

export default function CorporateDetail() {
  const [, params] = useRoute("/corporate/:id");
  const id = Number(params?.id);
  const { isFr } = useT();
  const L = (en: string, fr: string) => (isFr ? fr : en);
  const [, navigate] = useLocation();
  const qc = useQueryClient();
  const { data: me } = useCurrentStaff();
  const key = [`/api/crm/corporate/${id}`];
  const { data, isLoading, error } = useQuery<Detail>({ queryKey: key, enabled: !!id });
  const [tab, setTab] = useState<TabKey>("overview");
  const refresh = () => qc.invalidateQueries({ queryKey: key });

  const tabs: [TabKey, string][] = [
    ["overview", L("Overview", "Aperçu")], ["contacts", L("Contacts & Owners", "Contacts et propriétaires")], ["policies", L("Business Policies", "Polices d'entreprise")],
    ["documents", L("Documents", "Documents")], ["notes", L("Notes", "Notes")], ["tasks", L("Tasks", "Tâches")],
  ];

  const del = async () => {
    if (!data || !window.confirm(L(`Permanently delete ${data.name} and all its records?`, `Supprimer définitivement ${data.name} et tous ses dossiers ?`))) return;
    const r = await fetch(`/api/crm/corporate/${id}`, { method: "DELETE", credentials: "include" });
    if (r.ok) { qc.invalidateQueries({ queryKey: ["/api/crm/corporate"] }); navigate("/corporate"); }
    else alert((await r.json().catch(() => ({}))).message || "Failed");
  };
  const canDelete = me?.role === "general_manager" || me?.role === "sales_manager";

  return (
    <AppLayout>
      <div className="space-y-5" data-testid="page-corporate-detail">
        <Link href="/corporate" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="w-4 h-4" />{L("Corporate Clients", "Clients corporatifs")}</Link>
        {isLoading && <p className="text-muted-foreground">…</p>}
        {error && <p className="text-red-600" data-testid="text-corp-load-error">{L("Could not load this company.", "Impossible de charger cette entreprise.")}</p>}
        {data && (
          <>
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-xl bg-primary/10 text-primary flex items-center justify-center"><Building2 className="w-6 h-6" /></div>
                <div>
                  <h1 className="text-2xl font-display font-bold" data-testid="text-corp-title">{data.name}</h1>
                  <p className="text-sm text-muted-foreground">{[data.profile.industry, data.profile.province].filter(Boolean).join(" · ") || L("Corporate client", "Client corporatif")}</p>
                </div>
              </div>
              {canDelete && <button onClick={del} data-testid="button-delete-corporate" className="flex items-center gap-2 px-3 py-2 rounded-xl border border-red-300 text-red-600 hover:bg-red-50 text-sm"><Trash2 className="w-4 h-4" />{L("Delete", "Supprimer")}</button>}
            </div>
            <div className="flex gap-1 border-b border-border overflow-x-auto">
              {tabs.map(([k, label]) => (
                <button key={k} onClick={() => setTab(k)} data-testid={`tab-corp-${k}`}
                  className={`px-4 py-2 text-sm font-semibold whitespace-nowrap border-b-2 -mb-px ${tab === k ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground"}`}>{label}</button>
              ))}
            </div>
            {tab === "overview" && <Overview data={data} id={id} L={L} onSaved={refresh} />}
            {tab === "contacts" && <Contacts data={data} id={id} L={L} isFr={isFr} onChange={refresh} />}
            {tab === "policies" && <Policies data={data} id={id} L={L} isFr={isFr} onChange={refresh} />}
            {tab === "documents" && <ClientDocumentsTab clientId={id} isFr={isFr} />}
            {tab === "notes" && <Notes id={id} L={L} />}
            {tab === "tasks" && <Tasks id={id} L={L} />}
          </>
        )}
      </div>
    </AppLayout>
  );
}

type LFn = (en: string, fr: string) => string;

function Overview({ data, id, L, onSaved }: { data: Detail; id: number; L: LFn; onSaved: () => void }) {
  const { data: advisors = [] } = useAdvisors();
  const init = () => ({
    name: data.name, email: data.email ?? "", phone: data.phone ?? "", advisorId: data.advisorId ?? "",
    legalName: data.profile.legalName ?? "", operatingName: data.profile.operatingName ?? "", businessNumber: data.profile.businessNumber ?? "",
    incorporationDate: data.profile.incorporationDate ?? "", province: data.profile.province ?? "", industry: data.profile.industry ?? "",
    employees: data.profile.employees ?? "", website: data.profile.website ?? "", address: data.profile.address ?? "", city: data.profile.city ?? "",
    postalCode: data.profile.postalCode ?? "", status: data.profile.status ?? "active", notes: data.profile.notes ?? "",
  });
  const [f, setF] = useState<any>(init);
  useEffect(() => setF(init()), [data]); // eslint-disable-line react-hooks/exhaustive-deps
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setMsg(null);
    try {
      const body = { ...f, advisorId: f.advisorId === "" ? null : Number(f.advisorId), employees: f.employees === "" ? null : Number(f.employees) };
      const r = await fetch(`/api/crm/corporate/${id}`, { method: "PUT", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!r.ok) { setMsg((await r.json().catch(() => ({}))).message || L("Save failed", "Échec de l'enregistrement")); return; }
      setMsg(L("Saved", "Enregistré")); onSaved();
    } finally { setBusy(false); }
  };
  const fld = (k: string, en: string, fr: string, type = "text") => (
    <div><label className={labelCls}>{L(en, fr)}</label><input type={type} value={f[k]} onChange={set(k)} data-testid={`input-corp-${k}`} className={inputCls} /></div>
  );
  return (
    <form onSubmit={save} className="space-y-5" data-testid="form-corp-overview">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {fld("name", "Company name", "Nom de l'entreprise")}
        {fld("legalName", "Legal name", "Dénomination sociale")}
        {fld("operatingName", "Operating name", "Nom commercial")}
        {fld("businessNumber", "Business number (BN)", "Numéro d'entreprise (NE)")}
        {fld("incorporationDate", "Incorporation date", "Date de constitution", "date")}
        <div><label className={labelCls}>{L("Province", "Province")}</label>
          <select value={f.province} onChange={set("province")} data-testid="select-corp-province" className={inputCls}><option value="">—</option>{PROVINCES.map(p => <option key={p} value={p}>{p}</option>)}</select></div>
        {fld("industry", "Industry", "Secteur d'activité")}
        {fld("employees", "Employees", "Employés", "number")}
        {fld("website", "Website", "Site Web")}
        {fld("address", "Address", "Adresse")}
        {fld("city", "City", "Ville")}
        {fld("postalCode", "Postal code", "Code postal")}
        {fld("email", "Email", "Courriel", "email")}
        {fld("phone", "Phone", "Téléphone")}
        <div><label className={labelCls}>{L("Assigned advisor", "Conseiller assigné")}</label>
          <select value={f.advisorId} onChange={set("advisorId")} data-testid="select-corp-advisor" className={inputCls}>
            <option value="">{L("Unassigned", "Non assigné")}</option>
            {advisors.map(a => <option key={a.id} value={a.id}>{a.firstName} {a.lastName}</option>)}
            {data.advisorId && !advisors.some(a => a.id === data.advisorId) && <option value={data.advisorId}>#{data.advisorId}</option>}
          </select></div>
        <div><label className={labelCls}>{L("Status", "Statut")}</label>
          <select value={f.status} onChange={set("status")} data-testid="select-corp-status" className={inputCls}>
            <option value="prospect">{L("Prospect", "Prospect")}</option><option value="active">{L("Active", "Actif")}</option><option value="inactive">{L("Inactive", "Inactif")}</option>
          </select></div>
      </div>
      <div><label className={labelCls}>{L("Notes", "Notes")}</label><textarea value={f.notes} onChange={set("notes")} rows={3} className={inputCls} /></div>
      <div className="flex items-center gap-3">
        <button type="submit" disabled={busy} data-testid="button-save-overview" className="px-4 py-2 rounded-xl font-semibold bg-primary text-primary-foreground disabled:opacity-50">{L("Save", "Enregistrer")}</button>
        {msg && <span className="text-sm flex items-center gap-1 text-muted-foreground" data-testid="text-overview-msg"><Check className="w-4 h-4" />{msg}</span>}
      </div>
    </form>
  );
}

function Contacts({ data, id, L, isFr, onChange }: { data: Detail; id: number; L: LFn; isFr: boolean; onChange: () => void }) {
  const { data: personal = [] } = useQuery<{ id: number; firstName: string; lastName: string }[]>({ queryKey: ["/api/crm/clients"] });
  const blank = { name: "", role: "owner", title: "", email: "", phone: "", ownershipPct: "", linkedClientId: "", notes: "" };
  const [f, setF] = useState<any>(blank);
  const [editing, setEditing] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const roleLabel = (k: string) => { const r = ROLES.find(x => x[0] === k); return r ? (isFr ? r[2] : r[1]) : k; };
  const totalPct = data.contacts.reduce((a, c) => a + (Number(c.ownershipPct) || 0), 0);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(null);
    const body = { ...f, linkedClientId: f.linkedClientId === "" ? null : Number(f.linkedClientId), ownershipPct: f.ownershipPct === "" ? null : Number(f.ownershipPct) };
    const r = await fetch(`/api/crm/corporate/${id}/contacts${editing ? "/" + editing : ""}`, { method: editing ? "PUT" : "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!r.ok) { setErr((await r.json().catch(() => ({}))).message || "Failed"); return; }
    setF(blank); setEditing(null); onChange();
  };
  const edit = (c: Contact) => { setEditing(c.id); setF({ name: c.name, role: c.role, title: c.title ?? "", email: c.email ?? "", phone: c.phone ?? "", ownershipPct: c.ownershipPct ?? "", linkedClientId: c.linkedClientId ?? "", notes: c.notes ?? "" }); };
  const remove = async (c: Contact) => {
    if (!window.confirm(L(`Remove ${c.name}?`, `Retirer ${c.name} ?`))) return;
    await fetch(`/api/crm/corporate/${id}/contacts/${c.id}`, { method: "DELETE", credentials: "include" }); onChange();
  };
  return (
    <div className="space-y-5" data-testid="corp-contacts">
      <div className="rounded-2xl border border-border overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-left text-xs uppercase tracking-wide text-muted-foreground"><tr>
            <th className="px-4 py-2">{L("Name", "Nom")}</th><th className="px-4 py-2">{L("Role", "Rôle")}</th><th className="px-4 py-2">{L("Ownership", "Participation")}</th>
            <th className="px-4 py-2">{L("Contact", "Coordonnées")}</th><th className="px-4 py-2">{L("Client file", "Dossier client")}</th><th />
          </tr></thead>
          <tbody>
            {data.contacts.length === 0 && <tr><td colSpan={6} className="px-4 py-6 text-center text-muted-foreground">{L("No contacts yet.", "Aucun contact.")}</td></tr>}
            {data.contacts.map(c => (
              <tr key={c.id} className="border-t border-border" data-testid={`row-contact-${c.id}`}>
                <td className="px-4 py-2 font-semibold">{c.name}{c.title && <span className="block text-xs font-normal text-muted-foreground">{c.title}</span>}</td>
                <td className="px-4 py-2">{roleLabel(c.role)}</td>
                <td className="px-4 py-2">{c.ownershipPct != null && c.ownershipPct !== "" ? `${Number(c.ownershipPct)}%` : "—"}</td>
                <td className="px-4 py-2">{[c.email, c.phone].filter(Boolean).join(" · ") || "—"}</td>
                <td className="px-4 py-2">{c.linkedClientId ? <Link href={`/clients/${c.linkedClientId}`} className="text-primary underline">{personal.find(p => p.id === c.linkedClientId) ? `${personal.find(p => p.id === c.linkedClientId)!.firstName} ${personal.find(p => p.id === c.linkedClientId)!.lastName}` : `#${c.linkedClientId}`}</Link> : "—"}</td>
                <td className="px-4 py-2 text-right whitespace-nowrap">
                  <button onClick={() => edit(c)} aria-label="Edit" className="p-1 text-muted-foreground hover:text-foreground"><Pencil className="w-4 h-4" /></button>
                  <button onClick={() => remove(c)} aria-label="Delete" data-testid={`button-delete-contact-${c.id}`} className="p-1 text-muted-foreground hover:text-red-600"><Trash2 className="w-4 h-4" /></button>
                </td>
              </tr>
            ))}
          </tbody>
          {data.contacts.some(c => c.ownershipPct) && (
            <tfoot><tr className="border-t border-border bg-muted/20"><td className="px-4 py-2 font-semibold" colSpan={2}>{L("Total ownership listed", "Participation totale indiquée")}</td>
              <td className={`px-4 py-2 font-semibold ${totalPct > 100 ? "text-red-600" : ""}`} data-testid="text-total-ownership">{Math.round(totalPct * 100) / 100}%</td><td colSpan={3} className="px-4 py-2 text-xs text-muted-foreground">{totalPct > 100 ? L("Exceeds 100%", "Dépasse 100 %") : ""}</td></tr></tfoot>
          )}
        </table>
      </div>
      <form onSubmit={submit} className="rounded-2xl border border-border bg-muted/20 p-4 space-y-3" data-testid="form-contact">
        <h3 className="font-semibold">{editing ? L("Edit contact", "Modifier le contact") : L("Add a person", "Ajouter une personne")}</h3>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div><label className={labelCls}>{L("Name", "Nom")} *</label><input value={f.name} onChange={set("name")} data-testid="input-contact-name" className={inputCls} /></div>
          <div><label className={labelCls}>{L("Role", "Rôle")}</label><select value={f.role} onChange={set("role")} data-testid="select-contact-role" className={inputCls}>{ROLES.map(r => <option key={r[0]} value={r[0]}>{isFr ? r[2] : r[1]}</option>)}</select></div>
          <div><label className={labelCls}>{L("Title", "Titre")}</label><input value={f.title} onChange={set("title")} className={inputCls} /></div>
          <div><label className={labelCls}>{L("Ownership %", "Participation %")}</label><input type="number" step="0.01" min="0" max="100" value={f.ownershipPct} onChange={set("ownershipPct")} data-testid="input-contact-pct" className={inputCls} /></div>
          <div><label className={labelCls}>{L("Email", "Courriel")}</label><input type="email" value={f.email} onChange={set("email")} className={inputCls} /></div>
          <div><label className={labelCls}>{L("Phone", "Téléphone")}</label><input value={f.phone} onChange={set("phone")} className={inputCls} /></div>
          <div className="md:col-span-2"><label className={labelCls}>{L("Link to personal client file (optional)", "Lier à un dossier client personnel (facultatif)")}</label>
            <select value={f.linkedClientId} onChange={set("linkedClientId")} data-testid="select-contact-link" className={inputCls}><option value="">—</option>{personal.map(p => <option key={p.id} value={p.id}>{p.firstName} {p.lastName}</option>)}</select></div>
        </div>
        {err && <p className="text-sm text-red-600">{err}</p>}
        <div className="flex gap-2 justify-end">
          {editing && <button type="button" onClick={() => { setEditing(null); setF(blank); }} className="px-4 py-2 rounded-xl border border-border">{L("Cancel", "Annuler")}</button>}
          <button type="submit" disabled={!f.name.trim()} data-testid="button-save-contact" className="flex items-center gap-2 px-4 py-2 rounded-xl font-semibold bg-primary text-primary-foreground disabled:opacity-50"><Plus className="w-4 h-4" />{editing ? L("Save", "Enregistrer") : L("Add", "Ajouter")}</button>
        </div>
      </form>
    </div>
  );
}

function Policies({ data, id, L, isFr, onChange }: { data: Detail; id: number; L: LFn; isFr: boolean; onChange: () => void }) {
  const blank = { policyType: "key_person", carrier: "", policyNumber: "", insuredName: "", coverageAmount: "", premium: "", premiumFrequency: "monthly", policyOwner: "", beneficiary: "", startDate: "", renewalDate: "", status: "active", notes: "" };
  const [f, setF] = useState<any>(blank);
  const [editing, setEditing] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const typeLabel = (k: string) => { const r = POLICY_TYPES.find(x => x[0] === k); return r ? (isFr ? r[2] : r[1]) : k; };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(null);
    const r = await fetch(`/api/crm/corporate/${id}/policies${editing ? "/" + editing : ""}`, { method: editing ? "PUT" : "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(f) });
    if (!r.ok) { setErr((await r.json().catch(() => ({}))).message || "Failed"); return; }
    setF(blank); setEditing(null); onChange();
  };
  const edit = (p: Policy) => { setEditing(p.id); const o: any = { ...blank }; for (const k of Object.keys(blank)) o[k] = (p as any)[k] ?? ""; setF(o); };
  const remove = async (p: Policy) => {
    if (!window.confirm(L("Delete this policy record?", "Supprimer cette police ?"))) return;
    await fetch(`/api/crm/corporate/${id}/policies/${p.id}`, { method: "DELETE", credentials: "include" }); onChange();
  };
  return (
    <div className="space-y-5" data-testid="corp-policies">
      <div className="rounded-2xl border border-border overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-left text-xs uppercase tracking-wide text-muted-foreground"><tr>
            <th className="px-4 py-2">{L("Type", "Type")}</th><th className="px-4 py-2">{L("Carrier / Policy #", "Assureur / Police n°")}</th><th className="px-4 py-2">{L("Insured / Group", "Assuré / Groupe")}</th>
            <th className="px-4 py-2">{L("Coverage", "Protection")}</th><th className="px-4 py-2">{L("Premium", "Prime")}</th><th className="px-4 py-2">{L("Renewal", "Renouvellement")}</th><th className="px-4 py-2">{L("Status", "Statut")}</th><th />
          </tr></thead>
          <tbody>
            {data.policies.length === 0 && <tr><td colSpan={8} className="px-4 py-6 text-center text-muted-foreground">{L("No business policies recorded.", "Aucune police d'entreprise.")}</td></tr>}
            {data.policies.map(p => (
              <tr key={p.id} className="border-t border-border" data-testid={`row-policy-${p.id}`}>
                <td className="px-4 py-2 font-semibold">{typeLabel(p.policyType)}</td>
                <td className="px-4 py-2">{p.carrier || "—"}{p.policyNumber && <span className="block text-xs text-muted-foreground">{p.policyNumber}</span>}</td>
                <td className="px-4 py-2">{p.insuredName || "—"}</td>
                <td className="px-4 py-2">{money(p.coverageAmount)}</td>
                <td className="px-4 py-2">{money(p.premium)}{p.premium ? <span className="text-xs text-muted-foreground"> /{(FREQ.find(x => x[0] === p.premiumFrequency)?.[isFr ? 2 : 1] ?? "").toLowerCase()}</span> : null}</td>
                <td className="px-4 py-2">{p.renewalDate || "—"}</td>
                <td className="px-4 py-2 capitalize">{p.status}</td>
                <td className="px-4 py-2 text-right whitespace-nowrap">
                  <button onClick={() => edit(p)} aria-label="Edit" className="p-1 text-muted-foreground hover:text-foreground"><Pencil className="w-4 h-4" /></button>
                  <button onClick={() => remove(p)} aria-label="Delete" data-testid={`button-delete-policy-${p.id}`} className="p-1 text-muted-foreground hover:text-red-600"><Trash2 className="w-4 h-4" /></button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <form onSubmit={submit} className="rounded-2xl border border-border bg-muted/20 p-4 space-y-3" data-testid="form-policy">
        <h3 className="font-semibold">{editing ? L("Edit policy", "Modifier la police") : L("Add a business policy", "Ajouter une police d'entreprise")}</h3>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div><label className={labelCls}>{L("Type", "Type")}</label><select value={f.policyType} onChange={set("policyType")} data-testid="select-policy-type" className={inputCls}>{POLICY_TYPES.map(r => <option key={r[0]} value={r[0]}>{isFr ? r[2] : r[1]}</option>)}</select></div>
          <div><label className={labelCls}>{L("Carrier", "Assureur")}</label><input value={f.carrier} onChange={set("carrier")} data-testid="input-policy-carrier" className={inputCls} /></div>
          <div><label className={labelCls}>{L("Policy number", "Numéro de police")}</label><input value={f.policyNumber} onChange={set("policyNumber")} className={inputCls} /></div>
          <div><label className={labelCls}>{f.policyType === "group_benefits" ? L("Group / plan name", "Groupe / régime") : L("Insured person", "Personne assurée")}</label><input value={f.insuredName} onChange={set("insuredName")} className={inputCls} /></div>
          <div><label className={labelCls}>{L("Coverage amount", "Montant de protection")}</label><input type="number" min="0" value={f.coverageAmount} onChange={set("coverageAmount")} data-testid="input-policy-coverage" className={inputCls} /></div>
          <div><label className={labelCls}>{L("Premium", "Prime")}</label><input type="number" min="0" step="0.01" value={f.premium} onChange={set("premium")} className={inputCls} /></div>
          <div><label className={labelCls}>{L("Premium frequency", "Fréquence")}</label><select value={f.premiumFrequency} onChange={set("premiumFrequency")} className={inputCls}>{FREQ.map(r => <option key={r[0]} value={r[0]}>{isFr ? r[2] : r[1]}</option>)}</select></div>
          <div><label className={labelCls}>{L("Status", "Statut")}</label><select value={f.status} onChange={set("status")} className={inputCls}><option value="active">{L("Active", "Active")}</option><option value="pending">{L("Pending", "En attente")}</option><option value="lapsed">{L("Lapsed", "Échue")}</option><option value="terminated">{L("Terminated", "Résiliée")}</option></select></div>
          <div><label className={labelCls}>{L("Policy owner", "Titulaire")}</label><input value={f.policyOwner} onChange={set("policyOwner")} className={inputCls} /></div>
          <div><label className={labelCls}>{L("Beneficiary", "Bénéficiaire")}</label><input value={f.beneficiary} onChange={set("beneficiary")} className={inputCls} /></div>
          <div><label className={labelCls}>{L("Start date", "Date d'effet")}</label><input type="date" value={f.startDate} onChange={set("startDate")} className={inputCls} /></div>
          <div><label className={labelCls}>{L("Renewal date", "Date de renouvellement")}</label><input type="date" value={f.renewalDate} onChange={set("renewalDate")} className={inputCls} /></div>
        </div>
        <div><label className={labelCls}>{L("Notes", "Notes")}</label><input value={f.notes} onChange={set("notes")} className={inputCls} /></div>
        {err && <p className="text-sm text-red-600">{err}</p>}
        <div className="flex gap-2 justify-end">
          {editing && <button type="button" onClick={() => { setEditing(null); setF(blank); }} className="px-4 py-2 rounded-xl border border-border">{L("Cancel", "Annuler")}</button>}
          <button type="submit" data-testid="button-save-policy" className="flex items-center gap-2 px-4 py-2 rounded-xl font-semibold bg-primary text-primary-foreground"><Plus className="w-4 h-4" />{editing ? L("Save", "Enregistrer") : L("Add", "Ajouter")}</button>
        </div>
      </form>
    </div>
  );
}

function Notes({ id, L }: { id: number; L: LFn }) {
  const qc = useQueryClient();
  const k = [`/api/crm/clients/${id}/activities`];
  const { data: acts = [] } = useQuery<{ id: number; title: string; description: string | null; date: string; activityType: string }[]>({ queryKey: k });
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = await fetch(`/api/crm/clients/${id}/activities`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ activityType: "note", title, description: body || null, date: new Date().toISOString() }) });
    if (r.ok) { setTitle(""); setBody(""); qc.invalidateQueries({ queryKey: k }); }
  };
  const del = async (aid: number) => { await fetch(`/api/crm/activities/${aid}`, { method: "DELETE", credentials: "include" }); qc.invalidateQueries({ queryKey: k }); };
  const sorted = [...acts].sort((a, b) => +new Date(b.date) - +new Date(a.date));
  return (
    <div className="space-y-4" data-testid="corp-notes">
      <form onSubmit={add} className="rounded-2xl border border-border bg-muted/20 p-4 space-y-3">
        <input value={title} onChange={e => setTitle(e.target.value)} placeholder={L("Note title (e.g. Meeting with owner)", "Titre de la note")} data-testid="input-note-title" className={inputCls} />
        <textarea value={body} onChange={e => setBody(e.target.value)} rows={3} placeholder={L("Details…", "Détails…")} data-testid="input-note-body" className={inputCls} />
        <div className="flex justify-end"><button type="submit" disabled={!title.trim()} data-testid="button-add-note" className="px-4 py-2 rounded-xl font-semibold bg-primary text-primary-foreground disabled:opacity-50">{L("Add note", "Ajouter la note")}</button></div>
      </form>
      {sorted.length === 0 && <p className="text-sm text-muted-foreground">{L("No notes yet.", "Aucune note.")}</p>}
      {sorted.map(a => (
        <div key={a.id} className="rounded-xl border border-border p-4" data-testid={`note-${a.id}`}>
          <div className="flex items-start justify-between gap-3">
            <div><p className="font-semibold">{a.title}</p><p className="text-xs text-muted-foreground">{new Date(a.date).toLocaleString()}</p></div>
            <button onClick={() => del(a.id)} aria-label="Delete" className="p-1 text-muted-foreground hover:text-red-600"><Trash2 className="w-4 h-4" /></button>
          </div>
          {a.description && <p className="text-sm mt-2 whitespace-pre-wrap">{a.description}</p>}
        </div>
      ))}
    </div>
  );
}

function Tasks({ id, L }: { id: number; L: LFn }) {
  const qc = useQueryClient();
  const k = [`/api/crm/corporate/${id}/tasks`];
  const { data: tasks = [] } = useQuery<{ id: number; title: string; dueDate: string | null; priority: string; status: string; assigneeFirst?: string; assigneeLast?: string }[]>({ queryKey: k });
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [priority, setPriority] = useState("medium");
  const refresh = () => qc.invalidateQueries({ queryKey: k });
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = await fetch(`/api/crm/corporate/${id}/tasks`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title, dueDate: due, priority }) });
    if (r.ok) { setTitle(""); setDue(""); refresh(); }
  };
  const toggle = async (t: { id: number; status: string }) => {
    await fetch(`/api/crm/corporate/${id}/tasks/${t.id}`, { method: "PATCH", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: t.status === "completed" ? "pending" : "completed" }) }); refresh();
  };
  const del = async (tid: number) => { await fetch(`/api/crm/corporate/${id}/tasks/${tid}`, { method: "DELETE", credentials: "include" }); refresh(); };
  return (
    <div className="space-y-4" data-testid="corp-tasks">
      <form onSubmit={add} className="rounded-2xl border border-border bg-muted/20 p-4 grid grid-cols-1 md:grid-cols-[1fr_160px_130px_auto] gap-3 items-end">
        <div><label className={labelCls}>{L("New task", "Nouvelle tâche")}</label><input value={title} onChange={e => setTitle(e.target.value)} data-testid="input-task-title" className={inputCls} /></div>
        <div><label className={labelCls}>{L("Due", "Échéance")}</label><input type="date" value={due} onChange={e => setDue(e.target.value)} className={inputCls} /></div>
        <div><label className={labelCls}>{L("Priority", "Priorité")}</label><select value={priority} onChange={e => setPriority(e.target.value)} className={inputCls}><option value="low">{L("Low", "Basse")}</option><option value="medium">{L("Medium", "Moyenne")}</option><option value="high">{L("High", "Haute")}</option></select></div>
        <button type="submit" disabled={!title.trim()} data-testid="button-add-task" className="px-4 py-2 rounded-xl font-semibold bg-primary text-primary-foreground disabled:opacity-50">{L("Add", "Ajouter")}</button>
      </form>
      {tasks.length === 0 && <p className="text-sm text-muted-foreground">{L("No tasks for this company.", "Aucune tâche pour cette entreprise.")}</p>}
      {tasks.map(t => (
        <div key={t.id} className="flex items-center gap-3 rounded-xl border border-border px-4 py-3" data-testid={`task-${t.id}`}>
          <input type="checkbox" checked={t.status === "completed"} onChange={() => toggle(t)} data-testid={`checkbox-task-${t.id}`} className="w-4 h-4" />
          <div className="flex-1">
            <p className={`font-semibold ${t.status === "completed" ? "line-through text-muted-foreground" : ""}`}>{t.title}</p>
            <p className="text-xs text-muted-foreground">{[t.dueDate && String(t.dueDate).slice(0, 10), t.priority, t.assigneeFirst && `${t.assigneeFirst} ${t.assigneeLast ?? ""}`].filter(Boolean).join(" · ")}</p>
          </div>
          <button onClick={() => del(t.id)} aria-label="Delete" className="p-1 text-muted-foreground hover:text-red-600"><Trash2 className="w-4 h-4" /></button>
        </div>
      ))}
    </div>
  );
}
