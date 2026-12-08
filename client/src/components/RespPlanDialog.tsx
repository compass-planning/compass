import { useMemo, useState } from "react";
import { Plus, X, Save } from "lucide-react";
import { api } from "../lib/api";

/**
 * "Add RESP plan" dialog shared by the RESP tab and the Net Worth → Education sub-tab.
 * Top of the form is the Plan Type (Individual = one beneficiary, Family = several). Beneficiaries are added with the
 * "Add beneficiary" button and picked from the client's children (client.dependants), or typed in as "Other".
 * Each beneficiary is stored as one education_savings row sharing a planType + planGroup.
 */
type Dep = { name: string; dob: string };
type Row = { pick: string; name: string; dob: string; targetAge: string };

const OTHER = "__other__";
const newRow = (): Row => ({ pick: "", name: "", dob: "", targetAge: "18" });

// Split a plan total across n beneficiaries in cents so the rows add back up exactly.
function split(total: number, n: number): number[] {
  const cents = Math.round(total * 100);
  const base = Math.floor(cents / n);
  return Array.from({ length: n }, (_, i) => (base + (i === 0 ? cents - base * n : 0)) / 100);
}

function ageFromDob(dob: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dob || "");
  if (!m) return null;
  const t = new Date();
  let a = t.getFullYear() - +m[1];
  if (t.getMonth() + 1 < +m[2] || (t.getMonth() + 1 === +m[2] && t.getDate() < +m[3])) a--;
  return a >= 0 && a < 120 ? a : null;
}

export function RespPlanDialog({ clientId, client, apiBase, isFr = false, onClose, onSaved }: {
  clientId: number; client?: any; apiBase: string; isFr?: boolean; onClose: () => void; onSaved: () => void;
}) {
  const L = (en: string, fr: string) => (isFr ? fr : en);
  const kids: Dep[] = useMemo(() => {
    const d: any[] = Array.isArray(client?.dependants) ? client.dependants : [];
    return d.filter(x => x && String(x.name || "").trim()).map(x => ({ name: String(x.name).trim(), dob: String(x.dob || "") }));
  }, [client]);

  const [planType, setPlanType] = useState<"individual" | "family">("individual");
  const [accountType, setAccountType] = useState("RESP");
  const [expectedReturn, setExpectedReturn] = useState("5");
  const [notes, setNotes] = useState("");
  const [planOwner, setPlanOwner] = useState<"primary" | "spouse">("primary");
  const [balance, setBalance] = useState("0");
  const [annual, setAnnual] = useState("2500");
  const [cost, setCost] = useState("80000");
  const [rows, setRows] = useState<Row[]>([newRow()]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const patch = (i: number, p: Partial<Row>) => setRows(r => r.map((x, idx) => (idx === i ? { ...x, ...p } : x)));
  const chosen = (i: number) => new Set(rows.filter((_, idx) => idx !== i).map(r => r.pick).filter(p => p && p !== OTHER));

  const pickKid = (i: number, v: string) => {
    if (v === OTHER) return patch(i, { pick: OTHER, name: "", dob: "" });
    const k = kids.find(x => x.name === v);
    patch(i, { pick: v, name: k?.name ?? "", dob: k?.dob ?? "" });
  };

  const changeType = (v: "individual" | "family") => {
    setPlanType(v);
    if (v === "individual") setRows(r => r.slice(0, 1));
  };

  const canAdd = planType === "family";
  const label = "text-xs font-semibold text-gray-600 mb-1 block";
  const input = "w-full px-3 py-2 rounded-xl border border-gray-300 bg-white text-sm text-gray-900";

  async function save() {
    setError(null);
    const valid = rows.filter(r => r.name.trim());
    if (!valid.length) { setError(L("Choose or enter at least one beneficiary", "Choisissez ou saisissez au moins un bénéficiaire")); return; }
    setBusy(true);
    try {
      const group = `resp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      // Balance, contribution and cost are entered once for the whole plan; each beneficiary's row carries an equal share
      // so every total elsewhere in the app still adds up to what was entered.
      const n = valid.length;
      const bal = split(Number(balance || 0), n), ann = split(Number(annual || 0), n), cst = split(Number(cost || 0), n);
      for (let i = 0; i < n; i++) {
        const r = valid[i];
        const age = ageFromDob(r.dob);
        await api.post(`${apiBase}/clients/${clientId}/education`, {
          childName: r.name.trim(), childDob: r.dob || null, childAge: age ?? 0, targetAge: Number(r.targetAge || 18),
          currentBalance: String(bal[i]), currentRespBalance: String(bal[i]),
          annualContribution: String(ann[i]), monthlyContribution: String(Math.round((ann[i] / 12) * 100) / 100),
          expectedReturn: expectedReturn || "5", estimatedCost: String(cst[i]), targetAmount: String(cst[i]),
          accountType, notes: notes || null, planType, planGroup: group, planOwner,
        });
      }
      onSaved();
      onClose();
    } catch (e: any) {
      setError(e?.message || L("Could not save the plan", "Impossible d'enregistrer le régime"));
    } finally { setBusy(false); }
  }

  return (
    <div className="fixed inset-0 bg-black/40 backdrop-blur-sm z-50 flex items-center justify-center p-4" data-testid="dialog-resp-plan">
      <div className="bg-white text-gray-900 rounded-3xl w-full max-w-2xl shadow-2xl p-6 max-h-[90vh] overflow-y-auto">
        <div className="flex items-start justify-between mb-5">
          <h2 className="text-2xl font-bold">{L("Add Education Savings Plan", "Ajouter un régime d'épargne-études")}</h2>
          <button onClick={onClose} className="p-1 rounded-lg hover:bg-gray-100" aria-label="Close"><X className="w-5 h-5" /></button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className={label}>{L("Plan Type", "Type de régime")}</label>
            <select value={planType} onChange={e => changeType(e.target.value as any)} data-testid="select-resp-plan-type" className={input}>
              <option value="individual">{L("Individual", "Individuel")}</option>
              <option value="family">{L("Family", "Familial")}</option>
            </select>
          </div>
          <div>
            <label className={label}>{L("Account Type", "Type de compte")}</label>
            <select value={accountType} onChange={e => setAccountType(e.target.value)} data-testid="select-resp-account-type" className={input}>
              <option value="RESP">RESP</option><option value="RDSP">RDSP</option><option value="Other">{L("Other", "Autre")}</option>
            </select>
          </div>
          <div>
            <label className={label}>{L("Expected return (%)", "Rendement prévu (%)")}</label>
            <input type="number" step="0.1" value={expectedReturn} onChange={e => setExpectedReturn(e.target.value)} data-testid="input-resp-return" className={input} />
          </div>
        </div>
        <p className="text-xs text-gray-500 mt-2">
          {planType === "individual"
            ? L("Individual plan: one beneficiary.", "Régime individuel : un seul bénéficiaire.")
            : L("Family plan: several beneficiaries (e.g. siblings) can share the plan.", "Régime familial : plusieurs bénéficiaires (p. ex. frères et sœurs) partagent le régime.")}
        </p>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-4">
          <div>
            <label className={label}>{L("Current balance ($)", "Solde actuel ($)")}</label>
            <input type="number" value={balance} onChange={e => setBalance(e.target.value)} data-testid="input-resp-balance" className={input} />
          </div>
          <div>
            <label className={label}>{L("Annual contribution ($)", "Cotisation annuelle ($)")}</label>
            <input type="number" value={annual} onChange={e => setAnnual(e.target.value)} data-testid="input-resp-annual" className={input} />
          </div>
          <div>
            <label className={label}>{L("Estimated cost ($)", "Coût estimé ($)")}</label>
            <input type="number" value={cost} onChange={e => setCost(e.target.value)} data-testid="input-resp-cost" className={input} />
          </div>
        </div>
        {planType === "family" && <p className="text-xs text-gray-500 mt-1">{L("Entered once for the whole plan — split equally across the beneficiaries.", "Saisi une seule fois pour tout le régime — réparti également entre les bénéficiaires.")}</p>}

        <div className="mt-4 md:w-1/3">
          <label className={label}>{L("Owner of the plan (subscriber)", "Propriétaire du régime (souscripteur)")}</label>
          <select value={planOwner} onChange={e => setPlanOwner(e.target.value as any)} data-testid="select-resp-owner" className={input}>
            <option value="primary">{client?.firstName || L("Primary", "Principal")}</option>
            {client?.spouseFirstName && <option value="spouse">{client.spouseFirstName}</option>}
          </select>
        </div>

        <div className="mt-5 flex items-center justify-between">
          <h3 className="text-sm font-bold">{L("Beneficiaries", "Bénéficiaires")}</h3>
          {canAdd && (
            <button type="button" onClick={() => setRows(r => [...r, newRow()])} data-testid="button-add-beneficiary"
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-violet-600 text-white text-xs font-semibold hover:bg-violet-700">
              <Plus className="w-3.5 h-3.5" /> {L("Add beneficiary", "Ajouter un bénéficiaire")}
            </button>
          )}
        </div>

        <div className="space-y-3 mt-3">
          {rows.map((r, i) => {
            const taken = chosen(i);
            return (
              <div key={i} className="border border-gray-200 rounded-2xl p-4 bg-gray-50/60" data-testid={`beneficiary-row-${i}`}>
                <div className="flex items-start gap-3">
                  <div className="flex-1 grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div>
                      <label className={label}>{L("Beneficiary name", "Nom du bénéficiaire")}</label>
                      <select value={r.pick} onChange={e => pickKid(i, e.target.value)} data-testid={`select-beneficiary-${i}`} className={input}>
                        <option value="">{L("— Select —", "— Choisir —")}</option>
                        {kids.map(k => <option key={k.name} value={k.name} disabled={taken.has(k.name)}>{k.name}</option>)}
                        <option value={OTHER}>{L("Other (type a name)…", "Autre (saisir un nom)…")}</option>
                      </select>
                      {r.pick === OTHER && (
                        <input value={r.name} onChange={e => patch(i, { name: e.target.value })} placeholder={L("Beneficiary name", "Nom du bénéficiaire")} data-testid={`input-beneficiary-name-${i}`} className={input + " mt-2"} />
                      )}
                      {kids.length === 0 && <p className="text-[11px] text-gray-500 mt-1">{L("No children on the client profile — add them there to pick from the list.", "Aucun enfant au profil — ajoutez-les pour les choisir dans la liste.")}</p>}
                    </div>
                    <div>
                      <label className={label}>{L("Date of birth", "Date de naissance")}</label>
                      <input type="date" value={r.dob} onChange={e => patch(i, { dob: e.target.value })} data-testid={`input-beneficiary-dob-${i}`} className={input} />
                    </div>
                    <div>
                      <label className={label}>{L("Target age", "Âge cible")}</label>
                      <input type="number" value={r.targetAge} onChange={e => patch(i, { targetAge: e.target.value })} className={input} />
                    </div>
                  </div>
                  {rows.length > 1 && (
                    <button type="button" onClick={() => setRows(x => x.filter((_, idx) => idx !== i))} title={L("Remove", "Retirer")} className="p-1.5 rounded-lg text-gray-400 hover:text-red-500 hover:bg-red-50"><X className="w-4 h-4" /></button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <div className="mt-4">
          <label className={label}>{L("Notes", "Notes")}</label>
          <textarea value={notes} onChange={e => setNotes(e.target.value)} className={input + " min-h-[70px]"} />
        </div>

        {error && <p className="text-sm text-red-600 mt-3" data-testid="text-resp-error">{error}</p>}
        <div className="pt-5 flex justify-end gap-3">
          <button type="button" onClick={onClose} className="px-5 py-2.5 rounded-xl font-semibold text-gray-500 hover:bg-gray-100">{L("Cancel", "Annuler")}</button>
          <button type="button" onClick={save} disabled={busy} data-testid="button-save-resp-plan" className="flex items-center gap-2 px-6 py-2.5 rounded-xl font-semibold bg-violet-600 text-white hover:bg-violet-700 disabled:opacity-50">
            <Save className="w-4 h-4" /> {busy ? L("Saving…", "Enregistrement…") : L("Save plan", "Enregistrer le régime")}
          </button>
        </div>
      </div>
    </div>
  );
}
