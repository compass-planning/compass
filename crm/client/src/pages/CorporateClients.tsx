import { useState } from "react";
import { useLocation } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Search, Building2, X } from "lucide-react";
import { AppLayout } from "@/components/AppLayout";
import { useT } from "@/hooks/useT";
import { useCurrentStaff } from "@/hooks/use-users";

export type CorpRow = {
  id: number; name: string; email: string | null; phone: string | null; advisorId: number | null;
  legalName?: string; operatingName?: string; businessNumber?: string; province?: string; industry?: string; status?: string; contactCount: number;
};

export const PROVINCES = ["AB", "BC", "MB", "NB", "NL", "NS", "NT", "NU", "ON", "PE", "QC", "SK", "YT"];
export const inputCls = "w-full px-3 py-2 rounded-xl border border-border bg-background text-sm focus:ring-2 focus:ring-violet-400/30 focus:border-violet-400";
export const labelCls = "text-xs font-semibold text-foreground mb-1 block";

export function useAdvisors() {
  return useQuery<{ id: number; firstName: string; lastName: string; role: string }[]>({ queryKey: ["/api/crm/staff/assignable-advisors"] });
}

export default function CorporateClients() {
  const { isFr } = useT();
  const L = (en: string, fr: string) => (isFr ? fr : en);
  const [, navigate] = useLocation();
  const qc = useQueryClient();
  const { data: rows = [], isLoading } = useQuery<CorpRow[]>({ queryKey: ["/api/crm/corporate"] });
  const { data: advisors = [] } = useAdvisors();
  const { data: me } = useCurrentStaff();
  const [term, setTerm] = useState("");
  const [open, setOpen] = useState(false);
  const [f, setF] = useState<any>({ name: "", businessNumber: "", province: "", industry: "", email: "", phone: "", advisorId: "" });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const advById = new Map(advisors.map(a => [a.id, `${a.firstName} ${a.lastName}`]));

  const shown = rows.filter(r => `${r.name} ${r.operatingName ?? ""} ${r.businessNumber ?? ""} ${r.industry ?? ""} ${r.email ?? ""}`.toLowerCase().includes(term.toLowerCase()));

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      const r = await fetch("/api/crm/corporate", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...f, advisorId: f.advisorId === "" ? undefined : Number(f.advisorId) }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setErr(j.message || L("Could not create", "Création impossible")); return; }
      qc.invalidateQueries({ queryKey: ["/api/crm/corporate"] });
      navigate(`/corporate/${j.id}`);
    } finally { setBusy(false); }
  };

  return (
    <AppLayout>
      <div className="space-y-6" data-testid="page-corporate-clients">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div>
            <h1 className="text-2xl font-display font-bold">{L("Corporate Clients", "Clients corporatifs")}</h1>
            <p className="text-sm text-muted-foreground">{L("Businesses and their owners — a separate list from personal clients.", "Entreprises et leurs propriétaires — une liste distincte des clients personnels.")}</p>
          </div>
          <button onClick={() => setOpen(true)} data-testid="button-add-corporate" className="flex items-center gap-2 px-4 py-2 rounded-xl font-semibold bg-primary text-primary-foreground hover:bg-primary/90">
            <Plus className="w-4 h-4" />{L("Add corporate client", "Ajouter un client corporatif")}
          </button>
        </div>
        <div className="relative max-w-md">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input value={term} onChange={e => setTerm(e.target.value)} placeholder={L("Search companies…", "Rechercher une entreprise…")} data-testid="input-search-corporate" className={`${inputCls} pl-9`} />
        </div>
        <div className="rounded-2xl border border-border overflow-hidden bg-card">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-4 py-3">{L("Company", "Entreprise")}</th>
                <th className="px-4 py-3">{L("Industry", "Secteur")}</th>
                <th className="px-4 py-3">{L("Province", "Province")}</th>
                <th className="px-4 py-3">{L("Contacts", "Contacts")}</th>
                <th className="px-4 py-3">{L("Advisor", "Conseiller")}</th>
                <th className="px-4 py-3">{L("Status", "Statut")}</th>
              </tr>
            </thead>
            <tbody>
              {isLoading && <tr><td colSpan={6} className="px-4 py-6 text-center text-muted-foreground">…</td></tr>}
              {!isLoading && shown.length === 0 && (
                <tr><td colSpan={6} className="px-4 py-10 text-center text-muted-foreground" data-testid="text-no-corporate">
                  <Building2 className="w-8 h-8 mx-auto mb-2 opacity-40" />{L("No corporate clients yet.", "Aucun client corporatif pour l'instant.")}
                </td></tr>
              )}
              {shown.map(r => (
                <tr key={r.id} onClick={() => navigate(`/corporate/${r.id}`)} data-testid={`row-corporate-${r.id}`} className="border-t border-border hover:bg-muted/30 cursor-pointer">
                  <td className="px-4 py-3 font-semibold">{r.name}{r.operatingName && r.operatingName !== r.name && <span className="block text-xs font-normal text-muted-foreground">{r.operatingName}</span>}</td>
                  <td className="px-4 py-3">{r.industry || "—"}</td>
                  <td className="px-4 py-3">{r.province || "—"}</td>
                  <td className="px-4 py-3">{r.contactCount}</td>
                  <td className="px-4 py-3">{r.advisorId ? (advById.get(r.advisorId) ?? (me?.id === r.advisorId ? `${me.firstName} ${me.lastName}` : "—")) : "—"}</td>
                  <td className="px-4 py-3 capitalize">{r.status || "active"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {open && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={() => setOpen(false)}>
          <form onSubmit={create} onClick={e => e.stopPropagation()} className="bg-background rounded-2xl shadow-xl w-full max-w-lg p-6 space-y-3" data-testid="form-add-corporate">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-display font-bold">{L("New corporate client", "Nouveau client corporatif")}</h2>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close"><X className="w-5 h-5" /></button>
            </div>
            <div><label className={labelCls}>{L("Company name", "Nom de l'entreprise")} *</label>
              <input autoFocus value={f.name} onChange={e => setF({ ...f, name: e.target.value })} data-testid="input-corp-name" className={inputCls} /></div>
            <div className="grid grid-cols-2 gap-3">
              <div><label className={labelCls}>{L("Business number", "Numéro d'entreprise")}</label>
                <input value={f.businessNumber} onChange={e => setF({ ...f, businessNumber: e.target.value })} data-testid="input-corp-bn" className={inputCls} /></div>
              <div><label className={labelCls}>{L("Province", "Province")}</label>
                <select value={f.province} onChange={e => setF({ ...f, province: e.target.value })} data-testid="select-corp-province" className={inputCls}>
                  <option value="">—</option>{PROVINCES.map(p => <option key={p} value={p}>{p}</option>)}
                </select></div>
              <div><label className={labelCls}>{L("Industry", "Secteur")}</label>
                <input value={f.industry} onChange={e => setF({ ...f, industry: e.target.value })} data-testid="input-corp-industry" className={inputCls} /></div>
              <div><label className={labelCls}>{L("Assigned advisor", "Conseiller assigné")}</label>
                <select value={f.advisorId} onChange={e => setF({ ...f, advisorId: e.target.value })} data-testid="select-corp-advisor" className={inputCls}>
                  <option value="">{L("Me / unassigned", "Moi / non assigné")}</option>
                  {advisors.map(a => <option key={a.id} value={a.id}>{a.firstName} {a.lastName}</option>)}
                </select></div>
              <div><label className={labelCls}>{L("Email", "Courriel")}</label>
                <input type="email" value={f.email} onChange={e => setF({ ...f, email: e.target.value })} className={inputCls} /></div>
              <div><label className={labelCls}>{L("Phone", "Téléphone")}</label>
                <input value={f.phone} onChange={e => setF({ ...f, phone: e.target.value })} className={inputCls} /></div>
            </div>
            {err && <p className="text-sm text-red-600" data-testid="text-corp-error">{err}</p>}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setOpen(false)} className="px-4 py-2 rounded-xl border border-border">{L("Cancel", "Annuler")}</button>
              <button type="submit" disabled={busy || !f.name.trim()} data-testid="button-save-corporate" className="px-4 py-2 rounded-xl font-semibold bg-primary text-primary-foreground disabled:opacity-50">{L("Create", "Créer")}</button>
            </div>
          </form>
        </div>
      )}
    </AppLayout>
  );
}
