import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import {
  FREQUENCIES, INCOME_LINES, EXPENSE_GROUPS, SAVINGS_LINES, perMonth, isPeriodicFreq, monthlyOf,
  type BudgetData, type BudgetLine, type BudgetFreq, type BudgetLineDef,
} from "@/lib/budgetTemplate";

/**
 * Household budget worksheet (income, expenses by category, savings, and a "balance your budget" summary),
 * adapted from the Office of the Superintendent of Bankruptcy Canada Budgeting Template v1.1.
 * Saves automatically (debounced) as one document per household.
 */
export function BudgetTab({ clientId, basePath, isFr = false }: { clientId: number; basePath: string; isFr?: boolean }) {
  const L = (o: { en: string; fr: string }) => (isFr ? o.fr : o.en);
  const [data, setData] = useState<BudgetData>({ period: "monthly", lines: {} });
  const [loaded, setLoaded] = useState(false);
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef<BudgetData>(data);

  useEffect(() => {
    let alive = true;
    setLoaded(false);
    api.get<{ data: BudgetData | null }>(`${basePath}/${clientId}/budget`)
      .then(r => { if (alive) { setData({ period: "monthly", lines: {}, ...(r?.data ?? {}) }); setLoaded(true); } })
      .catch(() => { if (alive) setLoaded(true); });
    return () => { alive = false; };
  }, [clientId, basePath]);

  function save(next: BudgetData) {
    dirty.current = true;
    latest.current = next;
    setStatus("saving");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      try { await api.put(`${basePath}/${clientId}/budget`, { data: next }); dirty.current = false; setStatus("saved"); }
      catch { setStatus("error"); }
    }, 700);
  }
  // flush a pending save when leaving the tab
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
    if (dirty.current) api.put(`${basePath}/${clientId}/budget`, { data: latest.current }).catch(() => {});
  }, [clientId, basePath]);

  const [sync, setSync] = useState<{ busy: boolean; msg: string; err: boolean }>({ busy: false, msg: "", err: false });
  async function syncToExpenses() {
    if (!window.confirm(isFr
      ? "Mettre à jour l'onglet Dépenses avec ce budget ? Les lignes créées par une synchronisation précédente seront remplacées; vos saisies manuelles sont conservées."
      : "Update the Expenses tab from this budget? Rows created by a previous sync are replaced; your manually entered expenses are kept.")) return;
    setSync({ busy: true, msg: "", err: false });
    try {
      if (timer.current) { clearTimeout(timer.current); timer.current = null; }
      await api.put(`${basePath}/${clientId}/budget`, { data: latest.current }); dirty.current = false; setStatus("saved");
      const r = await api.post<{ created: number; manualKept: number; monthlyTotal: number }>(`${basePath}/${clientId}/budget/sync-expenses`, {});
      const tot = fmt(r.monthlyTotal);
      setSync({ busy: false, err: false, msg: isFr
        ? `${r.created} catégorie(s) synchronisée(s) (${tot}/mois).${r.manualKept ? ` ${r.manualKept} dépense(s) manuelle(s) conservée(s) — vérifiez les doublons.` : ""}`
        : `${r.created} categor${r.created === 1 ? "y" : "ies"} synced to Expenses (${tot}/mo).${r.manualKept ? ` ${r.manualKept} manual expense${r.manualKept === 1 ? "" : "s"} kept — check for duplicates.` : ""}` });
    } catch { setSync({ busy: false, err: true, msg: isFr ? "Échec de la synchronisation" : "Sync failed" }); }
  }

  const setLine = (key: string, patch: Partial<BudgetLine>) => {
    setData(d => {
      const cur = d.lines[key] ?? {};
      const next: BudgetData = { ...d, lines: { ...d.lines, [key]: { ...cur, ...patch } } };
      save(next);
      return next;
    });
  };
  const setPeriod = (p: BudgetFreq) => setData(d => { const next = { ...d, period: p }; save(next); return next; });

  const fmt = (n: number) => n.toLocaleString(isFr ? "fr-CA" : "en-CA", { style: "currency", currency: "CAD" });
  const sumLines = (defs: BudgetLineDef[]) => defs.reduce((s, l) => s + monthlyOf(data.lines[l.key]), 0);

  const totals = useMemo(() => {
    const income = sumLines(INCOME_LINES);
    const savings = sumLines(SAVINGS_LINES);
    const groups = EXPENSE_GROUPS.map(g => ({ key: g.key, total: sumLines(g.lines) }));
    const expenses = groups.reduce((s, g) => s + g.total, 0);
    return { income, savings, expenses, groups };
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  const period = data.period ?? "monthly";
  const inPeriod = (monthly: number) => monthly / (perMonth(period) || 1);
  const diffMonthly = totals.income - totals.savings - totals.expenses;
  const tol = totals.income * 0.05;
  const balanced = totals.income > 0 && Math.abs(diffMonthly) <= tol;
  const surplus = diffMonthly > tol;
  const periodicSetAside = EXPENSE_GROUPS.flatMap(g => g.lines).reduce((s, l) => { const ln = data.lines[l.key]; return s + (isPeriodicFreq(ln?.freq) ? monthlyOf(ln) : 0); }, 0);

  const input = "w-full px-2 py-1 text-sm border border-slate-200 rounded-md bg-white text-slate-900 focus:outline-none focus:border-violet-400 focus:ring-1 focus:ring-violet-200";

  const renderRow = (def: BudgetLineDef, periodicCol?: boolean) => {
    const ln = data.lines[def.key] ?? {};
    const freq = (ln.freq ?? def.defaultFreq ?? "") as BudgetFreq | "";
    const monthly = monthlyOf({ ...ln, freq });
    const periodic = periodicCol && isPeriodicFreq(freq) && monthly > 0;
    return (
      <tr className="border-b border-dashed border-slate-200 align-middle" data-testid={`budget-row-${def.key}`}>
        <td className="py-1 pl-6 pr-2 text-sm text-slate-800">
          {L(def)}{def.hint && <span className="text-[11px] text-slate-400"> ({L(def.hint)})</span>}
          {def.other && (
            <input className={`${input} mt-1`} placeholder={isFr ? "Précisez…" : "Provide details…"} value={ln.detail ?? ""} maxLength={120}
              onChange={e => setLine(def.key, { detail: e.target.value })} data-testid={`budget-detail-${def.key}`} />
          )}
        </td>
        <td className="py-1 px-2 w-32">
          <input type="number" min={0} step="0.01" inputMode="decimal" className={`${input} text-right`} value={ln.amount ?? ""} placeholder="0.00"
            onChange={e => setLine(def.key, { amount: e.target.value === "" ? null : Math.max(0, Number(e.target.value)), freq: ln.freq || def.defaultFreq || "monthly" })}
            data-testid={`budget-amount-${def.key}`} />
        </td>
        <td className="py-1 px-2 w-44">
          <select className={input} value={freq} onChange={e => setLine(def.key, { freq: e.target.value as BudgetFreq })} data-testid={`budget-freq-${def.key}`}>
            <option value="">{isFr ? "Choisir…" : "Please select"}</option>
            {FREQUENCIES.map(f => <option key={f.value} value={f.value}>{L(f)}</option>)}
          </select>
        </td>
        <td className="py-1 px-2 w-32 text-right text-sm font-semibold bg-slate-50 text-slate-800" data-testid={`budget-monthly-${def.key}`}>{fmt(monthly)}</td>
        {periodicCol !== undefined && (
          <td className="py-1 px-2 w-40 text-[11px] text-amber-700 bg-amber-50/60">
            {periodic ? (isFr ? `Mettre de côté ${fmt(monthly)}/mois` : `Set aside ${fmt(monthly)}/mo`) : ""}
          </td>
        )}
      </tr>
    );
  };

  const renderHead = (title: string, freqLabel: string, periodicCol?: boolean) => (
    <thead>
      <tr className="bg-slate-100 text-slate-700 text-xs uppercase tracking-wide">
        <th className="text-left py-2 pl-3 pr-2 font-bold">{title}</th>
        <th className="py-2 px-2 text-right font-bold">{isFr ? "Montant" : "Amount"}</th>
        <th className="py-2 px-2 text-left font-bold">{freqLabel}</th>
        <th className="py-2 px-2 text-right font-bold">{isFr ? "Équivalent mensuel" : "Monthly equivalent"}</th>
        {periodicCol && <th className="py-2 px-2 text-left font-bold normal-case">{isFr ? "Dépense périodique?" : "Periodic expense?"}<div className="text-[10px] font-normal text-slate-500">{isFr ? "mettez de l'argent de côté chaque mois" : "set money aside every month"}</div></th>}
      </tr>
    </thead>
  );
  const renderTotal = (label: string, value: number, cols: number) => (
    <tr key="total" className="border-t-2 border-slate-300 bg-slate-50 font-bold text-slate-900">
      <td className="py-2 pl-3" colSpan={3}>{label}</td>
      <td className="py-2 px-2 text-right" data-testid={`budget-total-${label}`}>{fmt(value)}</td>
      {cols > 4 && <td />}
    </tr>
  );

  function printBudget() {
    const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));
    const rows = (defs: BudgetLineDef[], periodic: boolean) => defs.map(d => {
      const ln = data.lines[d.key] ?? {}; const freq = ln.freq || d.defaultFreq || ""; const m = monthlyOf({ ...ln, freq });
      if (!(Number(ln.amount) > 0)) return "";
      const fl = FREQUENCIES.find(f => f.value === freq);
      return `<tr><td>${esc(L(d))}${ln.detail ? ` — ${esc(ln.detail)}` : ""}</td><td class="r">${fmt(Number(ln.amount))}</td><td>${fl ? esc(L(fl)) : ""}</td><td class="r">${fmt(m)}</td>${periodic ? `<td>${isPeriodicFreq(freq) ? (isFr ? "Périodique" : "Periodic") : ""}</td>` : ""}</tr>`;
    }).join("");
    const sec = (title: string, body: string, total: string, periodic = false) => body ? `<h2>${esc(title)}</h2><table><tr><th>${isFr ? "Poste" : "Item"}</th><th class="r">${isFr ? "Montant" : "Amount"}</th><th>${isFr ? "Fréquence" : "Frequency"}</th><th class="r">${isFr ? "Équiv. mensuel" : "Monthly equiv."}</th>${periodic ? `<th>${isFr ? "Périodique" : "Periodic"}</th>` : ""}</tr>${body}<tr class="t"><td colspan="3">${esc(total)}</td><td class="r"></td></tr></table>` : "";
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${isFr ? "Budget" : "Budget"}</title><style>
      body{font-family:Arial,Helvetica,sans-serif;color:#111;margin:28px}h1{font-size:20px;margin:0 0 4px}h2{font-size:14px;margin:18px 0 6px;background:#e5e7eb;padding:4px 8px}
      table{width:100%;border-collapse:collapse;font-size:12px}td,th{padding:4px 8px;border-bottom:1px dotted #999;text-align:left}th{font-size:11px;color:#555}.r{text-align:right}.t td{font-weight:bold;border-top:2px solid #333}
      .sum td{font-size:13px}.foot{margin-top:18px;font-size:10px;color:#666}</style></head><body>
      <h1>${isFr ? "Modèle de budget" : "Budgeting Template"}</h1>
      ${sec(isFr ? "Revenus (après impôts et retenues)" : "Income (after taxes & deductions)", rows(INCOME_LINES, false), `${isFr ? "Revenu total" : "Total income"}  ${fmt(totals.income)}`)}
      ${EXPENSE_GROUPS.map(g => sec(`${isFr ? "Dépenses" : "Expenses"} — ${L(g)}`, rows(g.lines, true), `${isFr ? "Total" : "Total"}  ${fmt(totals.groups.find(x => x.key === g.key)?.total ?? 0)}`, true)).join("")}
      ${sec(isFr ? "Épargne" : "Savings", rows(SAVINGS_LINES, false), `${isFr ? "Épargne totale" : "Total savings"}  ${fmt(totals.savings)}`)}
      <h2>${isFr ? "Équilibrer votre budget" : "Balancing your budget"} (${esc(L(FREQUENCIES.find(f => f.value === period)!))})</h2>
      <table class="sum"><tr><td>${isFr ? "Revenu total" : "Total income"}</td><td class="r">${fmt(inPeriod(totals.income))}</td></tr>
      <tr><td>${isFr ? "Épargne totale" : "Total savings"}</td><td class="r">${fmt(inPeriod(totals.savings))}</td></tr>
      <tr><td>${isFr ? "Dépenses totales" : "Total expenses"}</td><td class="r">${fmt(inPeriod(totals.expenses))}</td></tr>
      <tr class="t"><td>${isFr ? "Différence" : "Difference"}</td><td class="r">${fmt(inPeriod(diffMonthly))}</td></tr></table>
      <div class="foot">${isFr ? "Adapté du modèle de budget du Bureau du surintendant des faillites Canada (v1.1)." : "Adapted from the Office of the Superintendent of Bankruptcy Canada Budgeting Template (v1.1)."}</div>
      <script>window.onload=function(){window.print()}</script></body></html>`;
    const w = window.open("", "_blank");
    if (w) { w.document.write(html); w.document.close(); }
  }

  if (!loaded) return <div className="p-6 text-sm text-slate-400">{isFr ? "Chargement…" : "Loading…"}</div>;

  return (
    <div className="p-6 max-w-5xl" data-testid="budget-tab">
      <div className="flex items-start justify-between mb-4 gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">{isFr ? "Budget" : "Budget"}</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {isFr ? "Saisissez chaque montant et sa fréquence — les équivalents mensuels et l'équilibre du budget se calculent automatiquement."
                  : "Enter each amount and how often it occurs — monthly equivalents and the budget balance are calculated for you."}
          </p>
        </div>
        <div className="flex items-center gap-3 flex-shrink-0">
          <span className={`text-xs ${status === "error" ? "text-red-600" : "text-slate-400"}`} data-testid="budget-status">
            {status === "saving" ? (isFr ? "Enregistrement…" : "Saving…") : status === "saved" ? (isFr ? "Enregistré" : "Saved") : status === "error" ? (isFr ? "Échec de l'enregistrement" : "Save failed") : ""}
          </span>
          <button type="button" onClick={syncToExpenses} disabled={sync.busy || !loaded} data-testid="button-budget-sync-expenses"
            className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-violet-600 hover:bg-violet-700 text-white disabled:opacity-50">
            {isFr ? "Mettre à jour les dépenses" : "Update Expenses"}
          </button>
          <button type="button" onClick={printBudget} data-testid="button-budget-print"
            className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700">
            {isFr ? "Imprimer" : "Print"}
          </button>
        </div>
      </div>

      {sync.msg && <p className={`text-xs mb-3 ${sync.err ? "text-red-600" : "text-emerald-700"}`} data-testid="budget-sync-message">{sync.msg}</p>}

      {/* Income */}
      <div className="border border-slate-300 rounded-lg overflow-hidden mb-5 bg-white">
        <table className="w-full">{renderHead(`${isFr ? "Revenus" : "Income"} (${isFr ? "après impôts et retenues" : "after taxes & deductions"})`, isFr ? "Fréquence reçue" : "Frequency received")}
          <tbody>{INCOME_LINES.map(d => <Fragment key={d.key}>{renderRow(d)}</Fragment>)}</tbody>
          <tfoot>{renderTotal(isFr ? "Revenu total" : "Total income", totals.income, 4)}</tfoot>
        </table>
      </div>

      {/* Expenses */}
      <div className="border border-slate-300 rounded-lg overflow-hidden mb-5 bg-white">
        <table className="w-full">{renderHead(isFr ? "Dépenses" : "Expenses", isFr ? "Fréquence payée" : "Frequency paid", true)}
          <tbody>
            {EXPENSE_GROUPS.map(g => (
              <Fragment key={g.key}>
                <tr className="bg-slate-50 border-y border-slate-200">
                  <td className="py-1.5 pl-3 text-sm font-bold text-slate-800" colSpan={3}>{L(g)}</td>
                  <td className="py-1.5 px-2 text-right text-xs font-semibold text-slate-500" data-testid={`budget-group-total-${g.key}`}>{fmt(totals.groups.find(x => x.key === g.key)?.total ?? 0)}</td>
                  <td />
                </tr>
                {g.lines.map(d => <Fragment key={d.key}>{renderRow(d, true)}</Fragment>)}
              </Fragment>
            ))}
          </tbody>
          <tfoot>{renderTotal(isFr ? "Dépenses totales" : "Total expenses", totals.expenses, 5)}</tfoot>
        </table>
      </div>

      {/* Savings */}
      <div className="border border-slate-300 rounded-lg overflow-hidden mb-5 bg-white">
        <table className="w-full">{renderHead(isFr ? "Épargne" : "Savings", isFr ? "Fréquence des dépôts" : "Frequency of deposits")}
          <tbody>{SAVINGS_LINES.map(d => <Fragment key={d.key}>{renderRow(d)}</Fragment>)}</tbody>
          <tfoot>{renderTotal(isFr ? "Épargne totale" : "Total savings", totals.savings, 4)}</tfoot>
        </table>
      </div>

      {/* Balancing */}
      <div className="border border-slate-300 rounded-lg overflow-hidden bg-white" data-testid="budget-balance">
        <div className="bg-slate-100 text-center py-2 font-bold text-slate-800">{isFr ? "Équilibrer votre budget" : "Balancing your budget"}</div>
        <div className="text-center text-xs text-slate-500 py-1.5 border-b border-slate-200">
          {isFr ? "Ajustez vos revenus, votre épargne et vos dépenses pour équilibrer votre budget" : "Make adjustments to your income, savings, and expenses so that your budget is balanced"}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2">
          <div className="p-4 space-y-2 text-sm">
            <div className="flex items-center justify-between gap-3"><span className="font-semibold">{isFr ? "Période" : "Period"}</span>
              <select className={`${input} w-44`} value={period} onChange={e => setPeriod(e.target.value as BudgetFreq)} data-testid="budget-period">
                {FREQUENCIES.map(f => <option key={f.value} value={f.value}>{L(f)}</option>)}
              </select></div>
            <div className="flex justify-between"><span className="font-semibold">{isFr ? "Revenu total" : "Total income"}</span><span data-testid="budget-bal-income">{fmt(inPeriod(totals.income))}</span></div>
            <div className="flex justify-between"><span className="font-semibold">{isFr ? "Épargne totale" : "Total savings"}</span><span data-testid="budget-bal-savings">{fmt(inPeriod(totals.savings))}</span></div>
            <div className="flex justify-between"><span className="font-semibold">{isFr ? "Dépenses totales" : "Total expenses"}<span className="block text-[11px] font-normal text-slate-400">{isFr ? "incluant l'argent à mettre de côté pour les dépenses non mensuelles" : "including money you need to save to pay for expenses that do not occur monthly"}</span></span><span data-testid="budget-bal-expenses">{fmt(inPeriod(totals.expenses))}</span></div>
            <div className="flex justify-between border-t border-slate-300 pt-2 text-base font-bold"><span>{isFr ? "Différence" : "Difference"}</span><span className={diffMonthly < -0.005 ? "text-red-600" : "text-slate-900"} data-testid="budget-bal-diff">{fmt(inPeriod(diffMonthly))}</span></div>
          </div>
          <div className={`p-4 text-sm ${totals.income <= 0 ? "bg-slate-50 text-slate-500" : balanced ? "bg-emerald-50 text-emerald-900" : surplus ? "bg-sky-50 text-sky-900" : "bg-amber-50 text-amber-900"}`} data-testid="budget-message">
            {totals.income <= 0 ? (isFr ? "Entrez vos revenus pour voir si votre budget est équilibré." : "Enter your income to see whether your budget is balanced.")
              : balanced ? (<><p className="font-bold">{isFr ? "Félicitations!" : "Congratulations!"}</p><p>{isFr ? "Votre budget est équilibré à 5 % près!" : "Your budget is balanced within 5%!"}</p></>)
              : surplus ? (<><p className="font-bold">{isFr ? "Vous avez un surplus." : "You have a surplus."}</p><p>{isFr ? "Pensez à augmenter votre épargne, à rembourser vos dettes ou à financer vos objectifs." : "Consider increasing your savings, paying down debt, or funding your goals."}</p></>)
              : (<><p className="font-bold">{isFr ? "Votre budget n'est pas équilibré." : "Your budget is not balanced."}</p><p>{isFr ? "Vos dépenses et votre épargne dépassent vos revenus. Réduisez des dépenses ou trouvez des revenus supplémentaires." : "Your expenses and savings are more than your income. Reduce expenses or find additional income."}</p></>)}
            {periodicSetAside > 0 && <p className="mt-3 text-xs opacity-80">{isFr ? `Inclut ${fmt(periodicSetAside)}/mois à mettre de côté pour les dépenses périodiques.` : `Includes ${fmt(periodicSetAside)}/month to set aside for periodic expenses.`}</p>}
          </div>
        </div>
      </div>
      <p className="text-[10px] text-slate-400 mt-3">{isFr ? "Adapté du modèle de budget du Bureau du surintendant des faillites Canada (v1.1)." : "Adapted from the Office of the Superintendent of Bankruptcy Canada Budgeting Template (v1.1)."}</p>
    </div>
  );
}
