import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceLine } from "recharts";
import { Target, Info, Flag } from "lucide-react";
import { api } from "@/lib/api";
import { pensionFor } from "../lib/pensionIncome";

const API = "/api/crm";
const grad = "linear-gradient(90deg, #2563eb 0%, #06b6d4 100%)";
const INVEST_CATS = [
  "RRSP", "LIRA", "RRIF", "LIF", "TFSA", "Non-Registered", "Brokerage (Taxable)",
  "401(k)", "403(b)", "Traditional IRA", "SEP / SIMPLE IRA", "Roth IRA", "Roth 401(k)",
];
const fmt$ = (n: number) => (n < 0 ? "-" : "") + "$" + Math.round(Math.abs(n)).toLocaleString("en-CA");
const num = (v: any) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

type Who = "primary" | "spouse" | "combined";

function Tile({ label, value, sub, tone = "default" }: { label: string; value: string; sub?: string; tone?: "good" | "warn" | "default" }) {
  const cls = tone === "good" ? "text-emerald-600" : tone === "warn" ? "text-amber-600" : "text-slate-900";
  return (
    <div className="rounded-2xl bg-white border border-slate-200 p-5 relative overflow-hidden">
      <div className="absolute inset-x-0 top-0 h-1" style={{ background: grad }} />
      <div className="text-[11px] font-semibold tracking-wider uppercase text-slate-500 mb-2">{label}</div>
      <div className={`text-2xl md:text-3xl font-semibold tracking-tight ${cls}`} style={{ fontFamily: "JetBrains Mono, ui-monospace, monospace" }}>{value}</div>
      {sub && <div className="text-xs text-slate-500 mt-1.5">{sub}</div>}
    </div>
  );
}

function Field({ label, hint, value, onChange, prefix = "$", suffix, step }: {
  label: string; hint?: string; value: number | string; onChange: (v: string) => void; prefix?: string; suffix?: string; step?: string;
}) {
  return (
    <div>
      <div className="text-[10px] font-semibold tracking-wider uppercase text-slate-500 mb-1">{label}</div>
      <div className="relative">
        {prefix && <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-slate-400">{prefix}</span>}
        <input type="number" step={step} value={value} onChange={e => onChange(e.target.value)}
          className="w-full bg-white border border-slate-200 rounded-lg py-1.5 pr-8 text-sm font-mono font-semibold focus:outline-none focus:ring-1 focus:ring-blue-400/40 focus:border-blue-400"
          style={{ paddingLeft: prefix ? 22 : 10 }} />
        {suffix && <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-slate-400">{suffix}</span>}
      </div>
      {hint && <div className="text-[10px] text-slate-400 mt-0.5">{hint}</div>}
    </div>
  );
}

/** Financial Independence number: the investment portfolio that can fund retirement spending (after CPP / OAS / pensions) at a safe withdrawal rate. */
export function FinancialIndependenceTab({ clientId, client }: { clientId: number; client?: any }) {
  const hasSpouse = !!client?.spouseFirstName;
  const [who, setWho] = useState<Who>(hasSpouse ? "combined" : "primary");
  const [ov, setOv] = useState<Record<string, number | undefined>>({});
  const setO = (k: string) => (v: string) => setOv(o => ({ ...o, [k]: v === "" ? undefined : Number(v) }));

  const nwQ = useQuery<any[]>({ queryKey: [`${API}/clients/${clientId}/net-worth`], queryFn: () => api.get<any[]>(`${API}/clients/${clientId}/net-worth`).catch(() => []) });
  const retQ = useQuery<any[]>({ queryKey: [`${API}/clients/${clientId}/retirement`], queryFn: () => api.get<any>(`${API}/clients/${clientId}/retirement`).then(r => Array.isArray(r) ? r : (r?.projections ?? [])).catch(() => []) });
  const penQ = useQuery<any[]>({ queryKey: [`${API}/clients/${clientId}/pensions`], queryFn: () => api.get<any[]>(`${API}/clients/${clientId}/pensions`).catch(() => []) });
  const expQ = useQuery<any[]>({ queryKey: [`${API}/clients/${clientId}/expenses`], queryFn: () => api.get<any[]>(`${API}/clients/${clientId}/expenses`).catch(() => []) });
  const nw = nwQ.data ?? [], projs = retQ.data ?? [], pensions = penQ.data ?? [], expenses = expQ.data ?? [];

  const d = useMemo(() => {
    const thisYear = new Date().getFullYear();
    const ageOf = (dob?: string) => dob ? thisYear - new Date(dob).getFullYear() : null;
    const people: Array<"primary" | "spouse"> = who === "combined" ? (hasSpouse ? ["primary", "spouse"] : ["primary"]) : [who];
    const share = (owner: any, p: "primary" | "spouse") => { const o = String(owner ?? "primary").toLowerCase(); return o === p ? 1 : o === "joint" ? 0.5 : 0; };
    const projOf = (p: "primary" | "spouse") => projs.find((x: any) => (x.person ?? "primary") === p) ?? (p === "primary" ? projs[0] : null);

    let invested = 0, contrib = 0, cpp = 0, oas = 0, pension = 0, desired = 0;
    let ages: number[] = [], retAges: number[] = [], retRates: number[] = [], pensionStart: number[] = [];
    for (const p of people) {
      for (const e of nw) {
        if (e.type === "liability" || !INVEST_CATS.includes(e.category)) continue;
        const s = share(e.owner, p); if (!s) continue;
        invested += num(e.value) * s;
        contrib += num(e.metadata?.monthlyContribution) * 12 * s;
      }
      const pr = projOf(p);
      cpp += num(pr?.cppMonthly) * 12; oas += num(pr?.oasMonthly) * 12;
      const pf = pensionFor(pensions, p, client);
      pension += pf.income || num(pr?.pensionIncome);
      if (pf.startAge) pensionStart.push(pf.startAge);
      desired += num(p === "primary" ? client?.desiredRetirementIncome : client?.spouseDesiredRetirementIncome) || num(pr?.desiredRetirementIncome);
      const a = ageOf(p === "primary" ? client?.dateOfBirth : client?.spouseDateOfBirth) ?? num(pr?.currentAge);
      if (a) ages.push(a);
      retAges.push(num(p === "primary" ? client?.retirementAge : client?.spouseRetirementAge) || num(pr?.retirementAge) || 65);
      if (pr?.expectedReturn) retRates.push(num(pr.expectedReturn) - num(pr.inflationRate ?? 2));
      if (!contrib && pr) contrib += num(pr.annualContribution) + num(pr.annualTfsaContribution);
    }
    const expensesAnnual = expenses.reduce((s: number, e: any) => s + num(e.monthlyAmount), 0) * 12;
    return {
      invested, contrib, cpp, oas, pension, desired, expensesAnnual,
      age: ages.length ? Math.max(...ages) : 40,   // the older partner anchors "today"
      retAge: retAges.length ? Math.max(...retAges) : 65,
      realReturn: retRates.length ? retRates.reduce((a, b) => a + b, 0) / retRates.length : 4.5,
      pensionStart: pensionStart.length ? Math.min(...pensionStart) : null as number | null,
    };
  }, [who, nw, projs, pensions, expenses, client, hasSpouse]);

  const basis = ov.basis ?? (d.desired > 0 ? 0 : d.expensesAnnual > 0 ? 1 : 0);   // 0 desired income, 1 current expenses
  const spendDefault = basis === 1 ? d.expensesAnnual : (d.desired || d.expensesAnnual);
  const spend = ov.spend ?? Math.round(spendDefault);
  const cpp = ov.cpp ?? Math.round(d.cpp), oas = ov.oas ?? Math.round(d.oas), pension = ov.pension ?? Math.round(d.pension), other = ov.other ?? 0;
  const guaranteed = cpp + oas + pension + other;
  const taxRate = (ov.tax ?? (client?.province === "QC" ? 28 : 22)) / 100;
  const swr = (ov.swr ?? 4) / 100;
  const real = (ov.real ?? Math.round(d.realReturn * 10) / 10) / 100;
  const savings = ov.savings ?? Math.round(d.contrib);
  const invested = ov.invested ?? Math.round(d.invested);
  const age = ov.age ?? d.age, retAge = ov.retAge ?? d.retAge;

  const fiFor = (spending: number, rate = swr) => {
    const grossNeed = spending / (1 - taxRate);
    const draw = Math.max(0, grossNeed - guaranteed);
    return { draw, fi: rate > 0 ? draw / rate : 0 };
  };
  const main = fiFor(spend);
  const lean = fiFor(spend * 0.8), fat = fiFor(spend * 1.3);
  const cons = fiFor(spend, 0.035);
  const progress = main.fi > 0 ? invested / main.fi : 1;

  const yearsToRet = Math.max(0, retAge - age);
  const grow = (start: number, years: number) => start * Math.pow(1 + real, years) + (real === 0 ? savings * years : savings * (Math.pow(1 + real, years) - 1) / real);
  const atRet = grow(invested, yearsToRet);
  const coast = main.fi / Math.pow(1 + real, yearsToRet);
  // Years until the portfolio reaches the FI number at current savings (real dollars)
  let yearsToFi: number | null = null;
  { let bal = invested; if (bal >= main.fi) yearsToFi = 0; else for (let y = 1; y <= 60; y++) { bal = bal * (1 + real) + savings; if (bal >= main.fi) { yearsToFi = y; break; } } }
  const reqSavings = (() => {
    if (yearsToRet <= 0) return Math.max(0, main.fi - invested);
    const need = main.fi - invested * Math.pow(1 + real, yearsToRet);
    if (need <= 0) return 0;
    return real === 0 ? need / yearsToRet : need * real / (Math.pow(1 + real, yearsToRet) - 1);
  })();

  const chart = useMemo(() => {
    const end = Math.max(retAge + 5, yearsToFi != null ? age + yearsToFi + 3 : retAge + 10);
    const rows: Array<{ age: number; portfolio: number }> = [];
    let bal = invested;
    for (let a = age; a <= end; a++) { rows.push({ age: a, portfolio: Math.round(bal) }); bal = bal * (1 + real) + savings; }
    return rows;
  }, [age, retAge, invested, real, savings, yearsToFi]);

  const loading = nwQ.isLoading || retQ.isLoading;
  const noSpend = spend <= 0;
  const labelOf = (w: Who) => w === "primary" ? (client?.firstName ?? "Primary") : w === "spouse" ? (client?.spouseFirstName ?? "Spouse") : "Combined";

  return (
    <div className="bg-slate-100 min-h-full">
      <main className="max-w-[1100px] mx-auto px-2 py-2 space-y-6">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <div className="flex items-center gap-2 text-lg font-semibold text-slate-900"><Target className="w-5 h-5 text-blue-600" />Financial Independence Number</div>
            <div className="text-xs text-slate-500">The investment portfolio that can fund retirement spending, after CPP, OAS and pensions, at a safe withdrawal rate. In today's dollars.</div>
          </div>
          {hasSpouse && (
            <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs font-medium">
              {(["primary", "spouse", "combined"] as Who[]).map(k => (
                <button key={k} type="button" onClick={() => { setWho(k); setOv({}); }}
                  className={`px-3 py-1.5 rounded-md transition ${who === k ? "bg-slate-800 text-white" : "text-slate-500 hover:text-slate-800"}`}>{labelOf(k)}</button>
              ))}
            </div>
          )}
        </div>

        {loading ? <div className="text-sm text-slate-500 p-6">Loading…</div> : (<>
          {noSpend && (
            <div className="flex gap-2 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-900">
              <Info className="w-4 h-4 flex-shrink-0 mt-0.5" />
              <span>No retirement spending found yet. Enter a desired retirement income on the profile or retirement projection, add expenses, or type an annual figure below.</span>
            </div>
          )}

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <Tile label="Your FI number" value={noSpend ? "—" : main.fi > 0 ? fmt$(main.fi) : "$0"}
              sub={main.draw > 0 ? `${fmt$(main.draw)}/yr from the portfolio ÷ ${(swr * 100).toFixed(1)}%` : "Guaranteed income covers spending"} />
            <Tile label="Invested today" value={fmt$(invested)} sub={`${Math.round(Math.min(progress, 9.99) * 100)}% of the way`} tone={progress >= 1 ? "good" : "default"} />
            <Tile label={progress >= 1 ? "Ahead by" : "Still needed"} value={fmt$(Math.abs(main.fi - invested))} tone={progress >= 1 ? "good" : "warn"}
              sub={progress >= 1 ? "Financially independent today" : `Saving ${fmt$(savings)}/yr`} />
            <Tile label="Reaches FI" value={noSpend ? "—" : yearsToFi === 0 ? "Now" : yearsToFi != null ? `Age ${age + yearsToFi}` : "60+ yrs"}
              sub={yearsToFi != null && yearsToFi > 0 ? `${yearsToFi} years at current savings` : yearsToFi == null ? "Increase savings or lower spending" : undefined}
              tone={yearsToFi != null && age + yearsToFi <= retAge ? "good" : "warn"} />
          </div>

          <div className="rounded-2xl bg-white border border-slate-200 p-5">
            <div className="text-[10px] font-semibold tracking-[0.14em] uppercase text-slate-500 mb-3">Progress to your FI number</div>
            <div className="h-3 rounded-full bg-slate-100 overflow-hidden"><div className="h-full rounded-full" style={{ width: `${Math.min(100, Math.round(progress * 100))}%`, background: grad }} /></div>
            <div className="flex justify-between text-xs text-slate-500 mt-1.5"><span>{fmt$(invested)}</span><span>{fmt$(main.fi)}</span></div>
          </div>

          <div className="rounded-2xl bg-white border border-slate-200 p-5">
            <div className="text-[10px] font-semibold tracking-[0.14em] uppercase text-slate-500 mb-3">Inputs <span className="normal-case tracking-normal text-slate-400">· pulled from the file, change any of them</span></div>
            <div className="mb-4 flex items-center gap-4 text-xs text-slate-600">
              <span className="font-semibold">Spending based on:</span>
              <label className="flex items-center gap-1.5"><input type="radio" checked={basis === 0} onChange={() => setOv(o => ({ ...o, basis: 0, spend: undefined }))} /> Desired retirement income ({fmt$(d.desired)})</label>
              <label className="flex items-center gap-1.5"><input type="radio" checked={basis === 1} onChange={() => setOv(o => ({ ...o, basis: 1, spend: undefined }))} /> Current expenses ({fmt$(d.expensesAnnual)})</label>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <Field label="Annual spending (after tax)" value={spend} onChange={setO("spend")} />
              <Field label="CPP / QPP per yr" value={cpp} onChange={setO("cpp")} />
              <Field label="OAS per yr" value={oas} onChange={setO("oas")} />
              <Field label="Pension per yr" value={pension} onChange={setO("pension")} hint={d.pensionStart ? `From Pensions, starts age ${d.pensionStart}` : "From the Pensions tab"} />
              <Field label="Other income per yr" value={other} onChange={setO("other")} hint="Rental, annuity, etc." />
              <Field label="Tax on withdrawals" value={Math.round(taxRate * 100)} onChange={setO("tax")} prefix="" suffix="%" hint="Average rate used to gross up spending" />
              <Field label="Safe withdrawal rate" value={Math.round(swr * 1000) / 10} onChange={setO("swr")} prefix="" suffix="%" step="0.1" hint="4% is the common rule of thumb" />
              <Field label="Real return" value={Math.round(real * 1000) / 10} onChange={setO("real")} prefix="" suffix="%" step="0.1" hint="Growth after inflation" />
              <Field label="Invested today" value={invested} onChange={setO("invested")} hint="Registered, TFSA & non-registered" />
              <Field label="Saving per year" value={savings} onChange={setO("savings")} hint="From account contributions" />
              <Field label="Current age" value={age} onChange={setO("age")} prefix="" />
              <Field label="Target retirement age" value={retAge} onChange={setO("retAge")} prefix="" />
            </div>
            <div className="text-xs text-slate-500 mt-4">
              Spending {fmt$(spend)} grossed up at {Math.round(taxRate * 100)}% tax = {fmt$(spend / (1 - taxRate))} of income needed, less {fmt$(guaranteed)} of guaranteed income = <strong className="text-slate-700">{fmt$(main.draw)}</strong> a year from the portfolio.
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <Tile label="Lean FI (80% of spending)" value={fmt$(lean.fi)} sub={`${fmt$(spend * 0.8)}/yr`} />
            <Tile label="Conservative (3.5% rate)" value={fmt$(cons.fi)} sub="Longer retirement or lower risk tolerance" />
            <Tile label="Fat FI (130% of spending)" value={fmt$(fat.fi)} sub={`${fmt$(spend * 1.3)}/yr`} />
            <Tile label="Coast FI number" value={fmt$(coast)} sub={invested >= coast ? "Already reached: stop saving and it still grows to FI by retirement" : `Needed today to reach FI by ${retAge} with no more saving`} tone={invested >= coast ? "good" : "default"} />
          </div>

          <div className="rounded-2xl bg-white border border-slate-200 p-5">
            <div className="flex items-center justify-between flex-wrap gap-2 mb-3">
              <div className="text-[10px] font-semibold tracking-[0.14em] uppercase text-slate-500">Portfolio vs FI number</div>
              <div className="text-xs text-slate-600 flex items-center gap-2"><Flag className="w-3.5 h-3.5 text-slate-400" />
                At {retAge}: <strong>{fmt$(atRet)}</strong> {atRet >= main.fi ? <span className="text-emerald-600 font-semibold">({fmt$(atRet - main.fi)} over)</span> : <span className="text-amber-600 font-semibold">({fmt$(main.fi - atRet)} short; save about {fmt$(reqSavings)}/yr to close it)</span>}
              </div>
            </div>
            <ResponsiveContainer width="100%" height={280}>
              <LineChart data={chart} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="2 4" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="age" stroke="#94a3b8" fontSize={11} tickLine={false} />
                <YAxis stroke="#94a3b8" fontSize={11} tickLine={false} axisLine={false} tickFormatter={(v) => v >= 1_000_000 ? `$${(v / 1_000_000).toFixed(1)}M` : `$${Math.round(v / 1000)}k`} />
                <Tooltip contentStyle={{ background: "#fff", border: "1px solid #e2e8f0", borderRadius: 8, fontSize: 12 }} formatter={(v: any) => fmt$(v)} labelFormatter={(a) => `Age ${a}`} />
                {main.fi > 0 && <ReferenceLine y={main.fi} stroke="#10b981" strokeDasharray="5 4" label={{ value: "FI number", position: "insideTopLeft", fill: "#059669", fontSize: 11 }} />}
                <ReferenceLine x={retAge} stroke="#94a3b8" strokeDasharray="3 3" label={{ value: "Retire", position: "top", fill: "#64748b", fontSize: 11 }} />
                <Line type="monotone" dataKey="portfolio" name="Portfolio" stroke="#2563eb" strokeWidth={2.5} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>

          <div className="text-xs text-slate-400 pb-4">
            A planning estimate, not advice. It treats CPP, OAS and pensions as income from retirement on, uses one average tax rate, and applies the withdrawal rate to the whole portfolio. Home equity is not counted. Amounts are in today's dollars, so the return is after inflation.
          </div>
        </>)}
      </main>
    </div>
  );
}
