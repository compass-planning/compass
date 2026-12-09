import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Pencil, Trash2, X, Loader2, TrendingUp, Brain } from "lucide-react";
import { api } from "../lib/api";

// ── Income Sources Tab ────────────────────────────────────────────────────────
type IncomeSource = {
  id: number; clientId: number; owner: string; sourceType: string;
  label?: string; annualAmount: string; taxability: string;
  startAge?: number; endAge?: number; indexedToInflation: boolean;
  isSurvivorBenefit: boolean; survivorPercentage?: string; notes?: string;
  sourceAccountId?: number | null; sourceAccountName?: string | null;
};

const SOURCE_TYPE_LABELS: Record<string, { en: string; fr: string }> = {
  employment:                  { en: "Employment",               fr: "Emploi" },
  self_employment:             { en: "Self-Employment",          fr: "Travail autonome" },
  rental:                      { en: "Rental Income",            fr: "Revenu locatif" },
  corporate_dividend:          { en: "Corporate Dividends",      fr: "Dividendes corporatifs" },
  cpp:                         { en: "CPP / QPP",                fr: "RPC / RRQ" },
  oas:                         { en: "OAS",                      fr: "SV" },
  us_social_security:          { en: "US Social Security",       fr: "Sécurité sociale américaine" },
  defined_benefit_pension:     { en: "Defined Benefit Pension",  fr: "Retraite à prestations déterminées" },
  defined_contribution_pension:{ en: "Defined Contribution Pension", fr: "Retraite à cotisations déterminées" },
  annuity:                     { en: "Annuity",                  fr: "Rente" },
  us_registered:               { en: "US Registered Funds (401(k) / IRA)", fr: "Fonds enregistrés américains (401(k) / IRA)" },
  cash:                        { en: "Cash (from account)",      fr: "Encaisse (du compte)" },
  other:                       { en: "Other",                    fr: "Autre" },
};

const TAXABILITY_LABELS: Record<string, { en: string; fr: string }> = {
  fully_taxable:       { en: "Fully Taxable",       fr: "Entièrement imposable" },
  capital_gain:        { en: "Capital Gain",         fr: "Gain en capital" },
  eligible_dividend:   { en: "Eligible Dividend",    fr: "Dividende déterminé" },
  non_eligible_dividend: { en: "Non-Eligible Dividend", fr: "Dividende non déterminé" },
  non_taxable:         { en: "Non-Taxable",          fr: "Non imposable" },
};

const OWNER_LABELS: Record<string, { en: string; fr: string }> = {
  primary: { en: "Primary",  fr: "Titulaire principal" },
  spouse:  { en: "Spouse",   fr: "Conjoint(e)" },
  joint:   { en: "Joint",    fr: "Conjoint" },
};

const EMPTY_FORM = {
  owner: "primary", sourceType: "employment", label: "", annualAmount: "",
  taxability: "fully_taxable", startAge: "", endAge: "",
  indexedToInflation: false, isSurvivorBenefit: false, survivorPercentage: "", notes: "",
  sourceAccountId: "",
};

const US_REG_CATS = ["401(k)", "403(b)", "Traditional IRA", "Roth IRA", "Roth 401(k)", "SEP / SIMPLE IRA"];

export function IncomeSourcesTab({ clientId, isFr = false }: { clientId?: number; isFr?: boolean }) {
  const qc = useQueryClient();
  const lbl = (o: Record<string, { en: string; fr: string }>, k: string) => isFr ? (o[k]?.fr ?? k) : (o[k]?.en ?? k);

  const { data: sources = [], isLoading } = useQuery<IncomeSource[]>({
    queryKey: ["/api/clients/:id/income-sources", clientId],
    queryFn: () => api.get<IncomeSource[]>(`/api/clients/${clientId}/income-sources`).catch(() => [] as IncomeSource[]),
    enabled: !!clientId,
  });

  const { data: clientRec } = useQuery<any>({
    queryKey: ["/api/clients", clientId, "income-names"],
    queryFn: () => api.get<any>(`/api/clients/${clientId}`).catch(() => null),
    enabled: !!clientId,
  });
  const { data: nwAll = [] } = useQuery<any[]>({
    queryKey: ["/api/clients", clientId, "income-nw"],
    queryFn: () => api.get<any[]>(`/api/clients/${clientId}/net-worth`).catch(() => [] as any[]),
    enabled: !!clientId,
  });
  const primaryName = (clientRec?.firstName ?? "").trim() || (isFr ? "Titulaire principal" : "Primary");
  const spouseName = (clientRec?.spouseFirstName ?? "").trim() || (isFr ? "Conjoint(e)" : "Spouse");
  const ownerName = (o: string) => o === "primary" ? primaryName : o === "spouse" ? spouseName : (isFr ? `Conjoint (${primaryName} & ${spouseName})` : `Joint (${primaryName} & ${spouseName})`);
  // Accounts a withdrawal can come from. Cash → any asset account; US registered → US plan accounts.
  const accountOptions = (type: string, owner: string) =>
    nwAll.filter((e: any) => e.type === "asset" &&
      (type === "us_registered" ? US_REG_CATS.includes(e.category) : !["Principal Residence", "Real Estate (other)", "Vehicle", "Business"].includes(e.category)) &&
      (owner === "joint" || (e.owner ?? "primary").toLowerCase() === owner || (e.owner ?? "").toLowerCase() === "joint"));

  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [saving, setSaving] = useState(false);

  const openNew = () => { setForm({ ...EMPTY_FORM }); setEditId(null); setShowForm(true); };
  const openEdit = (s: IncomeSource) => {
    setForm({
      owner: s.owner, sourceType: s.sourceType, label: s.label ?? "",
      annualAmount: s.annualAmount, taxability: s.taxability,
      startAge: s.startAge?.toString() ?? "", endAge: s.endAge?.toString() ?? "",
      indexedToInflation: s.indexedToInflation, isSurvivorBenefit: s.isSurvivorBenefit,
      survivorPercentage: s.survivorPercentage ?? "", notes: s.notes ?? "",
      sourceAccountId: s.sourceAccountId ? String(s.sourceAccountId) : "",
    });
    setEditId(s.id);
    setShowForm(true);
  };

  const needsAccount = form.sourceType === "cash" || form.sourceType === "us_registered";
  const handleSave = async () => {
    if (!clientId || !form.annualAmount) return;
    setSaving(true);
    const body = {
      owner: form.owner, sourceType: form.sourceType,
      label: form.label || null, annualAmount: form.annualAmount,
      taxability: form.taxability,
      startAge: form.startAge ? +form.startAge : null,
      endAge: form.endAge ? +form.endAge : null,
      indexedToInflation: form.indexedToInflation,
      isSurvivorBenefit: form.isSurvivorBenefit,
      survivorPercentage: form.survivorPercentage || null,
      notes: form.notes || null,
      sourceAccountId: needsAccount && form.sourceAccountId ? +form.sourceAccountId : null,
      sourceAccountName: needsAccount && form.sourceAccountId
        ? (nwAll.find((e: any) => String(e.id) === form.sourceAccountId)?.name ?? null) : null,
    };
    try {
      if (editId) await api.put(`/api/clients/${clientId}/income-sources/${editId}`, body);
      else await api.post(`/api/clients/${clientId}/income-sources`, body);
      await qc.invalidateQueries({ queryKey: ["/api/clients/:id/income-sources", clientId] });
      setShowForm(false);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: number) => {
    if (!clientId) return;
    if (!confirm(isFr ? "Supprimer cette source de revenu ?" : "Delete this income source?")) return;
    await api.delete(`/api/clients/${clientId}/income-sources/${id}`);
    await qc.invalidateQueries({ queryKey: ["/api/clients/:id/income-sources", clientId] });
  };

  const totalPrimary = sources.filter(s => s.owner === "primary").reduce((sum, s) => sum + +s.annualAmount, 0);
  const totalSpouse  = sources.filter(s => s.owner === "spouse").reduce((sum, s) => sum + +s.annualAmount, 0);
  const totalAll     = totalPrimary + totalSpouse + sources.filter(s => s.owner === "joint").reduce((sum, s) => sum + +s.annualAmount, 0);

  const fmt = (n: number) => `$${Math.round(n).toLocaleString()}`;

  if (!clientId) return <p className="text-sm text-muted-foreground p-6">{isFr ? "Sélectionnez un client." : "Select a client."}</p>;

  return (
    <div className="space-y-6">
      {/* Summary bar */}
      <div className="grid grid-cols-3 gap-3">
        {[
          { label: isFr ? "Revenu total" : "Total Income", value: fmt(totalAll), tone: "blue" },
          { label: primaryName, value: fmt(totalPrimary), tone: "emerald" },
          { label: spouseName, value: fmt(totalSpouse), tone: "violet" },
        ].map(card => (
          <div key={card.label} className={`rounded-xl border p-4 bg-${card.tone}-50 border-${card.tone}-200`}>
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{card.label}</p>
            <p className="text-xl font-bold text-slate-800 mt-1">{card.value}</p>
            <p className="text-[10px] text-muted-foreground mt-0.5">{isFr ? "annuel brut" : "annual gross"}</p>
          </div>
        ))}
      </div>

      {/* Header + add button */}
      <div className="flex items-center justify-between">
        <h3 className="font-semibold text-slate-800">{isFr ? "Sources de revenu" : "Income Sources"}</h3>
        <button onClick={openNew} className="flex items-center gap-1.5 text-sm font-medium text-primary border border-primary/30 bg-primary/5 hover:bg-primary/10 rounded-lg px-3 py-1.5 transition-colors">
          <Plus className="w-3.5 h-3.5" />{isFr ? "Ajouter" : "Add Source"}
        </button>
      </div>

      {/* Table */}
      {isLoading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground p-4"><Loader2 className="w-4 h-4 animate-spin" />{isFr ? "Chargement..." : "Loading..."}</div>
      ) : sources.length === 0 ? (
        <div className="rounded-xl border border-dashed p-8 text-center">
          <TrendingUp className="w-8 h-8 text-muted-foreground/40 mx-auto mb-2" />
          <p className="text-sm text-muted-foreground">{isFr ? "Aucune source de revenu. Ajoutez des revenus pour améliorer les recommandations IA." : "No income sources yet. Add sources to improve AI recommendations."}</p>
        </div>
      ) : (
        <div className="rounded-xl border overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-muted/30">
              <tr>
                {[
                  isFr ? "Source" : "Source",
                  isFr ? "Titulaire" : "Owner",
                  isFr ? "Montant annuel" : "Annual Amount",
                  isFr ? "Imposition" : "Taxability",
                  isFr ? "Période" : "Period",
                  "",
                ].map((h, i) => (
                  <th key={i} className="text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground px-4 py-2.5">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {sources.map(s => (
                <tr key={s.id} className="hover:bg-muted/20">
                  <td className="px-4 py-3">
                    <p className="font-medium text-slate-800">{s.label || lbl(SOURCE_TYPE_LABELS, s.sourceType)}</p>
                    {s.label && <p className="text-xs text-muted-foreground">{lbl(SOURCE_TYPE_LABELS, s.sourceType)}</p>}
                    {s.sourceAccountName && <p className="text-xs text-blue-600">{isFr ? "Du compte : " : "From: "}{s.sourceAccountName}</p>}
                    {s.indexedToInflation && <span className="text-[10px] text-emerald-600 font-medium">{isFr ? "Indexé" : "Indexed"}</span>}
                  </td>
                  <td className="px-4 py-3 text-muted-foreground" data-testid={`income-owner-${s.id}`}>{ownerName(s.owner)}</td>
                  <td className="px-4 py-3 font-semibold text-slate-800">{fmt(+s.annualAmount)}</td>
                  <td className="px-4 py-3 text-muted-foreground text-xs">{lbl(TAXABILITY_LABELS, s.taxability)}</td>
                  <td className="px-4 py-3 text-muted-foreground text-xs">
                    {s.startAge || s.endAge ? `${isFr ? "Âge" : "Age"} ${s.startAge ?? "—"} → ${s.endAge ?? "∞"}` : (isFr ? "En cours" : "Ongoing")}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1 justify-end">
                      <button onClick={() => openEdit(s)} className="p-1.5 rounded hover:bg-muted"><Pencil className="w-3.5 h-3.5 text-muted-foreground" /></button>
                      <button onClick={() => handleDelete(s.id)} className="p-1.5 rounded hover:bg-red-50"><Trash2 className="w-3.5 h-3.5 text-red-400" /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Add / Edit form */}
      {showForm && (
        <div className="rounded-xl border bg-card p-5 space-y-4 shadow-sm">
          <div className="flex items-center justify-between">
            <h4 className="font-semibold">{editId ? (isFr ? "Modifier la source" : "Edit Source") : (isFr ? "Ajouter une source de revenu" : "Add Income Source")}</h4>
            <button onClick={() => setShowForm(false)} className="p-1 hover:bg-muted rounded"><X className="w-4 h-4" /></button>
          </div>

          <div className="grid grid-cols-2 gap-3">
            {/* Owner */}
            <div>
              <label className="text-xs font-medium text-muted-foreground block mb-1">{isFr ? "Titulaire" : "Owner"}</label>
              <select value={form.owner} onChange={e => setForm(f => ({ ...f, owner: e.target.value }))} className="w-full border rounded-lg px-3 py-2 text-sm bg-background">
                {["primary","spouse","joint"].map(o => <option key={o} value={o}>{ownerName(o)}</option>)}
              </select>
            </div>
            {/* Source Type */}
            <div>
              <label className="text-xs font-medium text-muted-foreground block mb-1">{isFr ? "Type de revenu" : "Income Type"}</label>
              <select value={form.sourceType} onChange={e => setForm(f => ({ ...f, sourceType: e.target.value, sourceAccountId: "" }))} className="w-full border rounded-lg px-3 py-2 text-sm bg-background" data-testid="income-type">
                {Object.entries(SOURCE_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{isFr ? v.fr : v.en}</option>)}
              </select>
            </div>
            {/* Source account (Cash / US registered) */}
            {needsAccount && (
              <div className="col-span-2">
                <label className="text-xs font-medium text-muted-foreground block mb-1">
                  {form.sourceType === "cash" ? (isFr ? "Compte d'origine de l'encaisse" : "Account the cash came from") : (isFr ? "Compte enregistré américain" : "US registered account")}
                </label>
                <select value={form.sourceAccountId} onChange={e => setForm(f => ({ ...f, sourceAccountId: e.target.value }))} className="w-full border rounded-lg px-3 py-2 text-sm bg-background" data-testid="income-source-account">
                  <option value="">{isFr ? "— Sélectionner un compte —" : "— Select an account —"}</option>
                  {accountOptions(form.sourceType, form.owner).map((a: any) => (
                    <option key={a.id} value={a.id}>{a.name} — {a.category}{a.owner ? ` (${a.owner})` : ""} · ${Math.round(Number(a.value || 0)).toLocaleString()}</option>
                  ))}
                </select>
                {accountOptions(form.sourceType, form.owner).length === 0 && (
                  <p className="text-[11px] text-amber-600 mt-1">{isFr ? "Aucun compte correspondant dans la valeur nette." : "No matching accounts in Net Worth yet — add them there first."}</p>
                )}
              </div>
            )}
            {/* Label */}
            <div className="col-span-2">
              <label className="text-xs font-medium text-muted-foreground block mb-1">{isFr ? "Nom personnalisé (optionnel)" : "Custom Label (optional)"}</label>
              <input type="text" value={form.label} onChange={e => setForm(f => ({ ...f, label: e.target.value }))} placeholder={isFr ? "ex. Emploi chez ABC inc." : "e.g. Employment at ABC Inc."} className="w-full border rounded-lg px-3 py-2 text-sm bg-background" />
            </div>
            {/* Amount */}
            <div>
              <label className="text-xs font-medium text-muted-foreground block mb-1">{isFr ? "Montant annuel brut ($)" : "Annual Gross Amount ($)"}</label>
              <input type="number" min="0" value={form.annualAmount} onChange={e => setForm(f => ({ ...f, annualAmount: e.target.value }))} placeholder="0" className="w-full border rounded-lg px-3 py-2 text-sm bg-background" />
            </div>
            {/* Taxability */}
            <div>
              <label className="text-xs font-medium text-muted-foreground block mb-1">{isFr ? "Type d'imposition" : "Taxability"}</label>
              <select value={form.taxability} onChange={e => setForm(f => ({ ...f, taxability: e.target.value }))} className="w-full border rounded-lg px-3 py-2 text-sm bg-background">
                {Object.entries(TAXABILITY_LABELS).map(([k, v]) => <option key={k} value={k}>{isFr ? v.fr : v.en}</option>)}
              </select>
            </div>
            {/* Start Age */}
            <div>
              <label className="text-xs font-medium text-muted-foreground block mb-1">{isFr ? "Âge de début (vide = en cours)" : "Start Age (blank = already active)"}</label>
              <input type="number" min="18" max="100" value={form.startAge} onChange={e => setForm(f => ({ ...f, startAge: e.target.value }))} placeholder="—" className="w-full border rounded-lg px-3 py-2 text-sm bg-background" />
            </div>
            {/* End Age */}
            <div>
              <label className="text-xs font-medium text-muted-foreground block mb-1">{isFr ? "Âge de fin (vide = à vie)" : "End Age (blank = lifetime)"}</label>
              <input type="number" min="18" max="120" value={form.endAge} onChange={e => setForm(f => ({ ...f, endAge: e.target.value }))} placeholder="∞" className="w-full border rounded-lg px-3 py-2 text-sm bg-background" />
            </div>
            {/* Checkboxes */}
            <div className="flex items-center gap-4 col-span-2">
              <label className="flex items-center gap-2 text-sm cursor-pointer">
                <input type="checkbox" checked={form.indexedToInflation} onChange={e => setForm(f => ({ ...f, indexedToInflation: e.target.checked }))} className="rounded" />
                {isFr ? "Indexé à l'inflation" : "Indexed to inflation"}
              </label>
              <label className="flex items-center gap-2 text-sm cursor-pointer">
                <input type="checkbox" checked={form.isSurvivorBenefit} onChange={e => setForm(f => ({ ...f, isSurvivorBenefit: e.target.checked }))} className="rounded" />
                {isFr ? "Prestation de survivant" : "Survivor benefit"}
              </label>
            </div>
            {/* Survivor % (conditional) */}
            {form.isSurvivorBenefit && (
              <div>
                <label className="text-xs font-medium text-muted-foreground block mb-1">{isFr ? "% prestation de survivant" : "Survivor Benefit %"}</label>
                <input type="number" min="0" max="100" value={form.survivorPercentage} onChange={e => setForm(f => ({ ...f, survivorPercentage: e.target.value }))} placeholder="60" className="w-full border rounded-lg px-3 py-2 text-sm bg-background" />
              </div>
            )}
            {/* Notes */}
            <div className="col-span-2">
              <label className="text-xs font-medium text-muted-foreground block mb-1">{isFr ? "Notes (optionnel)" : "Notes (optional)"}</label>
              <textarea rows={2} value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} className="w-full border rounded-lg px-3 py-2 text-sm bg-background resize-none" />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button onClick={() => setShowForm(false)} className="text-sm px-4 py-2 rounded-lg border hover:bg-muted">{isFr ? "Annuler" : "Cancel"}</button>
            <button onClick={handleSave} disabled={saving || !form.annualAmount} className="text-sm px-4 py-2 rounded-lg bg-primary text-primary-foreground font-medium hover:bg-primary/90 disabled:opacity-50 flex items-center gap-1.5">
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {isFr ? "Enregistrer" : "Save"}
            </button>
          </div>
        </div>
      )}

      {/* AI context hint */}
      <div className="rounded-xl border border-violet-200 bg-violet-50 p-4 flex items-start gap-3">
        <Brain className="w-4 h-4 text-violet-500 mt-0.5 flex-shrink-0" />
        <p className="text-sm text-violet-700">
          {isFr
            ? "Ces données sont transmises à l'IA lors de la génération de recommandations — permettant des conseils précis sur l'optimisation fiscale, le fractionnement du revenu, et le report de la RPC/SV."
            : "This data is passed to AI when generating recommendations — enabling precise advice on tax efficiency, income splitting, and CPP/OAS deferral."}
        </p>
      </div>
    </div>
  );
}
