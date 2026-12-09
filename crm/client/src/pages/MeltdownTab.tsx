import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "@/hooks/use-toast";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BarChart, Bar, LineChart, Line,
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend,
} from "recharts";
import {
  TrendingDown, Sparkles, ShieldCheck, ArrowUpRight, Info, Check,
  ChevronDown, AlertTriangle, Plus, Trash2, Landmark,
} from "lucide-react";
import { api } from "@/lib/api";

const grad = "linear-gradient(90deg, #2563eb 0%, #06b6d4 100%)";
const API = "/api/crm";

interface Props {
  clientId: number;
  client?: any;
  person: "primary" | "spouse" | "combined";
}

interface NWEntry {
  id: number; type: string; category: string; name: string;
  owner: string; value: string;
}
interface PensionPlan {
  id: number; pensionType: string; subscriberOwner: string | null;
  accrualRate: string | null; projectedYearsAtRetirement: string | null;
  yearsOfService: string | null; bestAverageEarnings: string | null;
  currentBalance: string | null; retirementAge: number | null;
}

const ONT_BRACKETS = [
  { upTo: 55867, rate: 0.2005 },
  { upTo: 90997, rate: 0.2415 },
  { upTo: 106732, rate: 0.2965 },
  { upTo: 111733, rate: 0.3148 },
  { upTo: 150000, rate: 0.3389 },
  { upTo: 173205, rate: 0.3791 },
  { upTo: 220000, rate: 0.4341 },
  { upTo: 246752, rate: 0.4641 },
  { upTo: Infinity, rate: 0.5353 },
];
function marginalRate(income: number) {
  for (const b of ONT_BRACKETS) if (income <= b.upTo) return b.rate;
  return 0.5353;
}
function taxOn(income: number) {
  let tax = 0; let prev = 0;
  for (const b of ONT_BRACKETS) {
    const slice = Math.max(0, Math.min(income, b.upTo) - prev);
    tax += slice * b.rate;
    prev = b.upTo;
    if (income <= b.upTo) break;
  }
  return Math.round(tax);
}
const RRIF_MIN: Record<number, number> = {
  71: 0.0528, 72: 0.054, 73: 0.0553, 74: 0.0567, 75: 0.0582,
  76: 0.0598, 77: 0.0617, 78: 0.0636, 79: 0.0658, 80: 0.0682,
  81: 0.0708, 82: 0.0738, 83: 0.0771, 84: 0.0808, 85: 0.0851,
  86: 0.0899, 87: 0.0955, 88: 0.1021, 89: 0.1099, 90: 0.1192,
  91: 0.1306, 92: 0.1449, 93: 0.1634, 94: 0.1879, 95: 0.20,
};
// US RMD "Uniform Lifetime" divisors (IRS Table III) — apply to 401(k)/403(b)/Traditional IRA/SEP held by Canadian residents too
const US_RMD_DIV: Record<number, number> = {
  73: 26.5, 74: 25.5, 75: 24.6, 76: 23.7, 77: 22.9, 78: 22.0, 79: 21.1, 80: 20.2,
  81: 19.4, 82: 18.5, 83: 17.7, 84: 16.8, 85: 16.0, 86: 15.2, 87: 14.4, 88: 13.7,
  89: 12.9, 90: 12.2, 91: 11.5, 92: 10.8, 93: 10.1, 94: 9.5, 95: 8.9,
};
const CA_ACCT_CATS = ["RRSP", "LIRA", "RRIF", "LIF"];
// Pre-tax US accounts (Roth IRA / Roth 401(k) / HSA / 529 are not meltdown candidates)
const US_PRETAX_CATS = ["401(k)", "403(b)", "Traditional IRA", "SEP / SIMPLE IRA"];
const US_WITHHOLDING = 0.15; // Canada–US treaty rate on periodic pension / IRA / 401(k) payments
const OAS_THRESHOLD = 90997;
const OAS_FULL = 8400;
const CPP_FULL = 14400;

type Kind = "rrsp" | "rrif" | "us";
const kindOf = (cat: string): Kind => ["RRIF", "LIF"].includes(cat) ? "rrif" : US_PRETAX_CATS.includes(cat) ? "us" : "rrsp";
// RRIF/LIF accounts pay the CRA minimum every year (1/(90-age) under 71)
const rrifFactor = (age: number) => age < 71 ? 1 / Math.max(1, 90 - age) : (RRIF_MIN[Math.min(age, 95)] ?? 0.20);

interface SimAcct { id: number; kind: Kind; balance: number; draw: number; start: number; end: number }

interface SimResult {
  rows: Array<{
    age: number; rrspDraw: number; rrifMin: number;
    cpp: number; oas: number; pension: number; nonReg: number;
    taxableIncome: number; tax: number; oasClawback: number; marginalRate: number;
    rrspBal: number; tfsaBal: number; nonRegBal: number;
    toTfsa: number; toNonReg: number; draws: Record<number, number>;
  }>;
  totals: { lifetimeTax: number; oasClawback: number; estateAfterTax: number };
}

/** Every registered account is simulated together: draws stack into one household taxable income each year. */
function simulate(opts: {
  startAge: number; endAge: number; accts: SimAcct[];
  tfsaStart: number; nonRegStart: number;
  pensionIncome: number; cppAge: number; oasAge: number;
  growth: number; tfsaRoom: number; rmdStartAge: number;
}): SimResult {
  const r = opts.growth;
  const bal: Record<number, number> = {};
  opts.accts.forEach(a => { bal[a.id] = a.balance; });
  let tfsa = opts.tfsaStart, nonReg = opts.nonRegStart;
  let lifetimeTax = 0, oasClawbackTotal = 0;
  const rows: SimResult["rows"] = [];

  for (let age = opts.startAge; age <= opts.endAge; age++) {
    tfsa *= (1 + r); nonReg *= (1 + r);
    const cpp = age >= opts.cppAge ? CPP_FULL : 0;
    const oasGross = age >= opts.oasAge ? OAS_FULL : 0;
    const pension = opts.pensionIncome;

    let rrspDraw = 0, rrifMin = 0;
    const draws: Record<number, number> = {};
    for (const a of opts.accts) {
      bal[a.id] *= (1 + r);
      let min = 0;
      if (a.kind === "us") {
        if (age >= opts.rmdStartAge) min = bal[a.id] / (US_RMD_DIV[age] ?? 8.9);
      } else if (a.kind === "rrif") {
        min = bal[a.id] * rrifFactor(age);
      } else if (age >= 71) {
        min = bal[a.id] * (RRIF_MIN[age] ?? 0.20);
      }
      const forced = age >= a.start && age <= a.end ? a.draw : 0;
      const d = Math.min(bal[a.id], Math.max(min, forced));
      bal[a.id] -= d;
      draws[a.id] = Math.round(d);
      rrspDraw += d; rrifMin += min;
    }

    const nonRegIncome = nonReg * 0.025;
    const taxableIncome = rrspDraw + cpp + oasGross + pension + nonRegIncome;
    const oasClawback = oasGross > 0 && taxableIncome > OAS_THRESHOLD
      ? Math.min(oasGross, (taxableIncome - OAS_THRESHOLD) * 0.15)
      : 0;
    const baseTax = taxOn(taxableIncome);
    const tax = baseTax + oasClawback;
    const oasNet = oasGross - oasClawback;
    const mRate = marginalRate(taxableIncome);

    const spendingNeed = 60000;
    const cashBeforeDraw = cpp + oasNet + pension - tax;
    const surplus = rrspDraw + nonRegIncome - Math.max(0, spendingNeed - cashBeforeDraw);
    let toTfsa = 0, toNonReg = 0;
    if (surplus > 0) {
      toTfsa = Math.min(surplus, opts.tfsaRoom);
      tfsa += toTfsa;
      toNonReg = surplus - toTfsa;
      nonReg += toNonReg;
    }

    lifetimeTax += tax;
    oasClawbackTotal += oasClawback;
    const regTotal = Object.values(bal).reduce((s, v) => s + v, 0);
    rows.push({
      age, rrspDraw: Math.round(rrspDraw), rrifMin: Math.round(rrifMin),
      cpp, oas: Math.round(oasNet), pension, nonReg: Math.round(nonRegIncome),
      taxableIncome: Math.round(taxableIncome), tax, oasClawback: Math.round(oasClawback),
      marginalRate: mRate,
      rrspBal: Math.round(regTotal), tfsaBal: Math.round(tfsa), nonRegBal: Math.round(nonReg),
      toTfsa: Math.round(toTfsa), toNonReg: Math.round(toNonReg), draws,
    });
  }
  const finalEstate = rows[rows.length - 1];
  const taxAtDeath = finalEstate ? taxOn(finalEstate.rrspBal) : 0;
  const estateAfterTax = finalEstate
    ? finalEstate.rrspBal - taxAtDeath + finalEstate.tfsaBal + finalEstate.nonRegBal
    : 0;
  return {
    rows,
    totals: {
      lifetimeTax: Math.round(lifetimeTax),
      oasClawback: Math.round(oasClawbackTotal),
      estateAfterTax: Math.round(estateAfterTax),
    },
  };
}

function Section({
  title, eyebrow, right, children, defaultOpen = true, summary,
}: {
  title: string; eyebrow?: string; right?: React.ReactNode;
  children: React.ReactNode; defaultOpen?: boolean; summary?: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
      <header
        onClick={() => setOpen(o => !o)}
        className="flex items-center justify-between px-6 py-4 cursor-pointer select-none hover:bg-slate-50/60 transition-colors"
      >
        <div className="flex items-center gap-3 min-w-0">
          <ChevronDown className={`w-4 h-4 text-slate-400 flex-shrink-0 transition-transform ${open ? "" : "-rotate-90"}`} />
          <div className="min-w-0">
            {eyebrow && (
              <div className="text-[10px] font-semibold tracking-[0.14em] uppercase mb-1"
                style={{ background: grad, WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent" }}>
                {eyebrow}
              </div>
            )}
            <div className="flex items-baseline gap-3">
              <h3 className="text-base font-semibold text-slate-900">{title}</h3>
              {!open && summary && <span className="text-xs text-slate-500 truncate">{summary}</span>}
            </div>
          </div>
        </div>
        <div onClick={(e) => e.stopPropagation()} className="flex-shrink-0">{right}</div>
      </header>
      {open && <div className="px-6 pb-6 pt-1 border-t border-slate-100">{children}</div>}
    </section>
  );
}

function KpiTile({
  label, value, sub, tone = "default", icon: Icon,
}: { label: string; value: string; sub?: string; tone?: "good" | "warn" | "default"; icon?: any }) {
  const toneCls = tone === "good" ? "text-emerald-600" : tone === "warn" ? "text-amber-600" : "text-slate-900";
  return (
    <div className="rounded-2xl bg-white border border-slate-200 p-5 relative overflow-hidden">
      <div className="absolute inset-x-0 top-0 h-1" style={{ background: grad }} />
      <div className="flex items-start justify-between mb-3">
        <div className="text-[11px] font-semibold tracking-wider uppercase text-slate-500">{label}</div>
        {Icon && <Icon className="w-4 h-4 text-slate-400" />}
      </div>
      <div className={`text-3xl font-semibold tracking-tight ${toneCls}`}
        style={{ fontFamily: "JetBrains Mono, ui-monospace, monospace" }}>{value}</div>
      {sub && <div className="text-xs text-slate-500 mt-1.5">{sub}</div>}
    </div>
  );
}

const fmt$ = (n: number) => (n < 0 ? "-" : "") + "$" + Math.round(Math.abs(n)).toLocaleString("en-CA");
const fmtK = (n: number) => "$" + Math.round(n / 1000) + "k";
const LINE_COLORS = ["#94a3b8", "#06b6d4", "#2563eb", "#7c3aed", "#f59e0b", "#10b981", "#ef4444", "#db2777"];

/** Per-account draw plan inside a scenario. */
interface Alloc { on: boolean; draw: number; start: number; end: number }
/** A scenario you built — saved to the client's file (each holds a plan for any number of accounts). */
interface Custom {
  id: string; dbId?: number; name: string; desc: string;
  allocs: Record<number, Alloc>; status: "saved" | "saving" | "error";
}
/** What gets simulated: a built-in preset or one of your saved scenarios, as draws per account. */
interface Scenario {
  id: string; name: string; desc: string; custom: boolean; status?: Custom["status"];
  plan: Record<number, { draw: number; start: number; end: number }>;
}
interface SavedRow { id: number; person: string; name: string; description: string | null; allocations: any[] }

export function MeltdownTab({ clientId, client, person }: Props) {
  const qc = useQueryClient();
  const [balanceOv, setBalanceOv] = useState<Record<number, number | undefined>>({});
  const [activeId, setActiveId] = useState<string>("moderate");
  const [custom, setCustom] = useState<Custom[]>([]);
  const customRef = useRef<Custom[]>([]);
  customRef.current = custom;
  const loadedFor = useRef<string>("");
  const timers = useRef<Record<string, any>>({});
  const creating = useRef<Set<string>>(new Set());

  // Household-level assumptions (apply to every account's scenarios)
  const [overrides, setOverrides] = useState<{
    tfsa?: number; nonReg?: number; pension?: number;
    cppAge?: number; oasAge?: number; planEnd?: number; growth?: number;
  }>({});
  const ov = (k: keyof typeof overrides) => (v: string) =>
    setOverrides(o => ({ ...o, [k]: v === "" ? undefined : Number(v) }));
  const resetOverrides = () => { setOverrides({}); setBalanceOv({}); };

  const nwQ = useQuery<NWEntry[]>({
    queryKey: [`${API}/clients/${clientId}/net-worth`],
    queryFn: () => api.get<NWEntry[]>(`${API}/clients/${clientId}/net-worth`),
  });
  const pensionsQ = useQuery<PensionPlan[]>({
    queryKey: [`${API}/clients/${clientId}/pensions`],
    queryFn: () => api.get<PensionPlan[]>(`${API}/clients/${clientId}/pensions`),
  });
  const retirementQ = useQuery<any>({
    queryKey: [`${API}/clients/${clientId}/retirement`],
    queryFn: () => api.get<any>(`${API}/clients/${clientId}/retirement`).catch(() => null),
  });
  const savedQ = useQuery<SavedRow[]>({
    queryKey: [`${API}/clients/${clientId}/meltdown-scenarios`],
    queryFn: () => api.get<SavedRow[]>(`${API}/clients/${clientId}/meltdown-scenarios`).catch(() => [] as SavedRow[]),
  });
  const nw = nwQ.data ?? [];
  const pensions = pensionsQ.data ?? [];
  const retirement = retirementQ.data;
  const isLoading = nwQ.isLoading || pensionsQ.isLoading || retirementQ.isLoading || savedQ.isLoading;

  const ownerFilter = (e: NWEntry) => {
    if (person === "combined") return true;
    return (e.owner ?? "primary").toLowerCase() === person ||
           (e.owner ?? "").toLowerCase() === "joint";
  };
  const sumByCat = (cat: string) => nw
    .filter(e => e.type === "asset" && e.category === cat && ownerFilter(e))
    .reduce((s, e) => s + Number(e.value || 0), 0);

  const isUs = (e: { category: string }) => US_PRETAX_CATS.includes(e.category);
  // Balances are used exactly as stored in Net Worth (US accounts are converted to CAD when entered there)
  const baseBal = (e: NWEntry) => Number(e.value || 0);
  const accounts = nw.filter(e => e.type === "asset" && [...CA_ACCT_CATS, ...US_PRETAX_CATS].includes(e.category) && ownerFilter(e) && Number(e.value || 0) > 0);
  const balOf = (a: NWEntry) => balanceOv[a.id] ?? baseBal(a);

  const tfsaStart = sumByCat("TFSA");
  const nonRegStart = sumByCat("Non-Registered") + sumByCat("Brokerage (Taxable)");

  const pensionIncome = pensions
    .filter(p => person === "combined" || (p.subscriberOwner ?? "primary") === person)
    .reduce((sum, p) => {
      if (p.pensionType === "dbpp") {
        const rate = Number(p.accrualRate || 0);
        const yrs = Number(p.projectedYearsAtRetirement || p.yearsOfService || 0);
        const sal = Number(p.bestAverageEarnings || 0);
        return sum + Math.round(rate * yrs * sal);
      }
      return sum + Math.round(Number(p.currentBalance || 0) * 0.04);
    }, 0);

  const proj = Array.isArray(retirement)
    ? retirement[0] ?? null
    : retirement?.projection ?? retirement?.projections?.[0] ?? null;
  const cppAge = proj?.cppStartAge ?? 65;
  const oasAge = proj?.oasStartAge ?? 65;
  const planEnd = proj?.planningHorizonAge ?? 95;
  const tfsaEff = overrides.tfsa ?? tfsaStart;
  const nonRegEff = overrides.nonReg ?? nonRegStart;
  const pensionEff = overrides.pension ?? pensionIncome;
  const cppAgeEff = overrides.cppAge ?? cppAge;
  const oasAgeEff = overrides.oasAge ?? oasAge;
  const planEndEff = overrides.planEnd ?? planEnd;
  const growthEff = (overrides.growth ?? 5) / 100;
  const startAge = (() => {
    if (proj?.retirementAge) return Number(proj.retirementAge);
    const dob = person === "spouse"
      ? (client?.spouseDateOfBirth ?? client?.spouseDob)
      : (client?.dateOfBirth ?? client?.dob);
    if (dob) {
      const age = Math.floor((Date.now() - new Date(dob).getTime()) / (365.25 * 24 * 3600 * 1000));
      return Math.max(60, age + 1);
    }
    return 60;
  })();

  // Meltdown window: from the start age up to 70 — or, if the client starts at/after 70, a 10-year window (never end before start)
  const defEnd = startAge >= 70 ? Math.min(startAge + 10, planEndEff) : 70;
  const anyUs = accounts.some(isUs);
  const dobStr = person === "spouse" ? (client?.spouseDateOfBirth ?? client?.spouseDob) : (client?.dateOfBirth ?? client?.dob);
  const birthYear = dobStr ? new Date(dobStr).getFullYear() : 1960;
  const rmdStartAge = birthYear >= 1960 ? 75 : 73; // SECURE 2.0

  // ── Persistence: scenarios live in the database, per client ──────────────────
  const blankAllocs = (): Record<number, Alloc> => {
    const out: Record<number, Alloc> = {};
    accounts.forEach(a => { out[a.id] = { on: true, draw: Math.round(balOf(a) * 0.04), start: startAge, end: defEnd }; });
    return out;
  };
  const payloadOf = (c: Custom) => ({
    person, name: c.name, description: c.desc,
    allocations: accounts.filter(a => c.allocs[a.id]?.on).map(a => ({
      accountId: a.id, accountName: a.name, category: a.category, owner: a.owner ?? "primary",
      draw: c.allocs[a.id].draw, startAge: c.allocs[a.id].start, endAge: c.allocs[a.id].end,
    })),
  });
  const setStatus = (id: string, status: Custom["status"], dbId?: number) =>
    setCustom(list => list.map(c => c.id === id ? { ...c, status, ...(dbId ? { dbId } : {}) } : c));
  const flush = async (id: string) => {
    const c = customRef.current.find(x => x.id === id);
    if (!c) return;
    if (!c.dbId && creating.current.has(id)) { timers.current[id] = setTimeout(() => flush(id), 500); return; }
    try {
      if (c.dbId) {
        await api.put(`${API}/meltdown-scenarios/${c.dbId}`, payloadOf(c));
        setStatus(id, "saved");
      } else {
        creating.current.add(id);
        const row = await api.post<SavedRow>(`${API}/clients/${clientId}/meltdown-scenarios`, payloadOf(c));
        creating.current.delete(id);
        setStatus(id, "saved", row.id);
      }
      qc.invalidateQueries({ queryKey: [`${API}/clients/${clientId}/meltdown-scenarios`] });
    } catch (e: any) {
      creating.current.delete(id);
      setStatus(id, "error");
      toast({ title: "Couldn't save meltdown scenario", description: e?.message ?? "Try again", variant: "destructive" });
    }
  };
  const schedule = (id: string, delay = 700) => {
    clearTimeout(timers.current[id]);
    setStatus(id, "saving");
    timers.current[id] = setTimeout(() => flush(id), delay);
  };

  // Load saved scenarios once the accounts are known
  useEffect(() => {
    const key = `${clientId}:${person}`;
    if (loadedFor.current === key || !savedQ.data || accounts.length === 0) return;
    loadedFor.current = key;
    const mine = savedQ.data.filter(s => s.person === person);
    setCustom(mine.map(s => {
      const allocs: Record<number, Alloc> = {};
      accounts.forEach(a => {
        const hit = (s.allocations ?? []).find((x: any) => Number(x.accountId) === a.id);
        allocs[a.id] = hit
          ? { on: true, draw: Number(hit.draw) || 0, start: Number(hit.startAge) || startAge, end: Number(hit.endAge) || defEnd }
          : { on: false, draw: Math.round(baseBal(a) * 0.04), start: startAge, end: defEnd };
      });
      return { id: `db-${s.id}`, dbId: s.id, name: s.name, desc: s.description ?? "Saved scenario", allocs, status: "saved" as const };
    }));
  }, [savedQ.data, accounts.length, clientId, person]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { Object.values(timers.current).forEach(t => clearTimeout(t)); }, []);

  const addScenario = (seed?: { name: string; draws?: Record<number, { draw: number; start: number; end: number }> }) => {
    const id = `new-${Date.now()}`;
    const allocs = blankAllocs();
    if (seed?.draws) accounts.forEach(a => { const d = seed.draws![a.id]; if (d) allocs[a.id] = { on: true, ...d }; else allocs[a.id].on = false; });
    const c: Custom = { id, name: seed?.name ?? `Scenario ${custom.length + 1}`, desc: "Saved scenario", allocs, status: "saving" };
    setCustom(list => [...list, c]);
    customRef.current = [...customRef.current, c];
    setActiveId(id);
    schedule(id, 50);
  };
  const editScenario = (id: string, patch: Partial<Pick<Custom, "name" | "desc">>) => {
    setCustom(list => list.map(c => c.id === id ? { ...c, ...patch } : c));
    schedule(id);
  };
  const editAlloc = (id: string, acctId: number, patch: Partial<Alloc>) => {
    setCustom(list => list.map(c => c.id === id ? { ...c, allocs: { ...c.allocs, [acctId]: { ...c.allocs[acctId], ...patch } } } : c));
    schedule(id);
  };
  const setAllOn = (id: string, on: boolean) => {
    setCustom(list => list.map(c => c.id === id ? { ...c, allocs: Object.fromEntries(Object.entries(c.allocs).map(([k, v]) => [k, { ...v, on }])) as Record<number, Alloc> } : c));
    schedule(id);
  };
  const removeScenario = async (id: string) => {
    const c = custom.find(x => x.id === id);
    clearTimeout(timers.current[id]);
    setCustom(list => list.filter(x => x.id !== id));
    if (activeId === id) setActiveId("moderate");
    if (c?.dbId) {
      try { await api.delete(`${API}/meltdown-scenarios/${c.dbId}`); qc.invalidateQueries({ queryKey: [`${API}/clients/${clientId}/meltdown-scenarios`] }); }
      catch (e: any) { toast({ title: "Couldn't delete scenario", description: e?.message ?? "Try again", variant: "destructive" }); }
    }
  };

  // Built-in presets scale to each account's balance and apply to every account; saved scenarios use their own per-account plan.
  const presetPlan = (pct: number) => Object.fromEntries(accounts.map(a => [a.id, { draw: Math.round(balOf(a) * pct), start: startAge, end: defEnd }]));
  const scenarios: Scenario[] = [
    { id: "none", name: "None", desc: "Baseline — minimum withdrawals only", custom: false, plan: {} },
    { id: "light", name: "Light", desc: "Stay under OAS clawback (~$90k income)", custom: false, plan: presetPlan(0.035) },
    { id: "moderate", name: "Moderate", desc: "Fill 30% bracket — recommended", custom: false, plan: presetPlan(0.05) },
    { id: "aggressive", name: "Aggressive", desc: "Fill 40% bracket — leveraged option", custom: false, plan: presetPlan(0.07) },
    ...custom.map(c => ({
      id: c.id, name: c.name, desc: c.desc, custom: true, status: c.status,
      plan: Object.fromEntries(accounts.filter(a => c.allocs[a.id]?.on).map(a => [a.id, { draw: c.allocs[a.id].draw, start: c.allocs[a.id].start, end: c.allocs[a.id].end }])),
    })),
  ];
  const active = scenarios.find(s => s.id === activeId) ?? scenarios[2];
  const activeCustom = custom.find(c => c.id === active?.id) ?? null;

  const runFor = (s: Scenario) => simulate({
    startAge, endAge: planEndEff, tfsaStart: tfsaEff, nonRegStart: nonRegEff,
    accts: accounts.map(a => {
      const p = s.plan[a.id];
      return { id: a.id, kind: kindOf(a.category), balance: balOf(a), draw: p?.draw ?? 0, start: p?.start ?? 0, end: p ? p.end : -1 };
    }),
    pensionIncome: pensionEff, cppAge: cppAgeEff, oasAge: oasAgeEff,
    growth: growthEff, tfsaRoom: 7000, rmdStartAge,
  });
  const results = useMemo(
    () => scenarios.map(s => ({ s, r: runFor(s) })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [JSON.stringify(scenarios), JSON.stringify(accounts.map(a => [a.id, balOf(a)])), rmdStartAge, startAge, planEndEff, tfsaEff, nonRegEff, pensionEff, cppAgeEff, oasAgeEff, growthEff],
  );
  const baseline = results[0]?.r;
  const meltdown = results.find(x => x.s.id === active?.id)?.r ?? baseline;

  const planSummary = (s: Scenario) => {
    const ids = Object.keys(s.plan).map(Number).filter(id => (s.plan[id].draw ?? 0) > 0);
    if (ids.length === 0) return { total: 0, ages: "—", names: [] as string[] };
    return {
      total: ids.reduce((t, id) => t + s.plan[id].draw, 0),
      ages: `${Math.min(...ids.map(id => s.plan[id].start))}–${Math.max(...ids.map(id => s.plan[id].end))}`,
      names: ids.map(id => accounts.find(a => a.id === id)?.name ?? "").filter(Boolean),
    };
  };

  if (isLoading) {
    return (
      <div className="p-8 max-w-3xl mx-auto">
        <div className="rounded-2xl bg-white border border-slate-200 p-10 text-center">
          <div className="w-14 h-14 mx-auto rounded-2xl flex items-center justify-center text-white mb-4 animate-pulse" style={{ background: grad }}>
            <TrendingDown className="w-7 h-7" />
          </div>
          <h2 className="text-xl font-semibold text-slate-900 mb-2">Loading meltdown simulator…</h2>
          <p className="text-sm text-slate-500">Pulling RRSP, TFSA, pension, and retirement assumptions.</p>
        </div>
      </div>
    );
  }

  if (accounts.length === 0 || !baseline || !meltdown || !active) {
    return (
      <div className="p-8 max-w-3xl mx-auto">
        <div className="rounded-2xl bg-white border border-slate-200 p-10 text-center">
          <div className="w-14 h-14 mx-auto rounded-2xl flex items-center justify-center text-white mb-4" style={{ background: grad }}>
            <TrendingDown className="w-7 h-7" />
          </div>
          <h2 className="text-xl font-semibold text-slate-900 mb-2">RRSP Meltdown Strategy</h2>
          <p className="text-sm text-slate-600 max-w-md mx-auto">
            Add RRSP, LIRA, RRIF, LIF or US 401(k)/IRA balances under <strong>Net Worth</strong> to run the meltdown simulator. Build scenarios that draw from any combination of accounts; they are saved to this client.
          </p>
        </div>
      </div>
    );
  }

  const lifetimeTaxSaved = baseline.totals.lifetimeTax - meltdown.totals.lifetimeTax;
  const estateUplift = meltdown.totals.estateAfterTax - baseline.totals.estateAfterTax;
  const oasClawbackAvoided = baseline.totals.oasClawback - meltdown.totals.oasClawback;
  const activeSum = planSummary(active);

  const yearlyChart = baseline.rows.map((b, i) => ({
    age: b.age, baseTotal: b.taxableIncome, meltTotal: meltdown.rows[i]?.taxableIncome ?? 0,
  }));
  const compareChart = baseline.rows.map((b, i) => {
    const row: any = { age: b.age };
    results.forEach(x => { row[x.s.id] = x.r.rows[i]?.taxableIncome ?? 0; });
    return row;
  });
  const balanceChart = baseline.rows.map((b, i) => {
    const row: any = { age: b.age };
    results.forEach(x => { row[x.s.id] = x.r.rows[i]?.rrspBal ?? 0; });
    return row;
  });
  const tableRows = meltdown.rows.filter((_, i) => i % 5 === 0 || i === meltdown.rows.length - 1).slice(0, 8);
  const numCls = "w-full bg-white border border-slate-200 rounded-lg px-2 py-1 text-sm font-mono focus:outline-none focus:ring-1 focus:ring-blue-400/40 focus:border-blue-400";
  const statusText = (st?: Custom["status"]) => st === "saving" ? "Saving…" : st === "error" ? "Not saved" : st === "saved" ? "Saved" : "";

  return (
    <div className="bg-slate-100 min-h-full">
      <main className="max-w-[1320px] mx-auto px-2 py-2 space-y-6">

        {/* ── Registered accounts ─────────────────────────────────────────── */}
        <Section
          title="Registered accounts"
          eyebrow="Every scenario can draw from any of these"
          summary={`${accounts.length} account${accounts.length === 1 ? "" : "s"} · ${fmt$(accounts.reduce((s, a) => s + balOf(a), 0))}`}
        >
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3" data-testid="meltdown-accounts">
            {accounts.map(a => {
              const inActive = !!active.plan[a.id] && active.plan[a.id].draw > 0;
              return (
                <div key={a.id} data-testid={`meltdown-account-${a.id}`}
                  className={`rounded-xl border-2 p-4 ${inActive ? "border-blue-400 bg-blue-50/40" : "border-slate-200 bg-white"}`}>
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-sm font-semibold text-slate-900 flex items-center gap-2"><Landmark className="w-4 h-4 text-slate-400" />{a.name}</span>
                    {inActive && <span className="text-[10px] font-semibold text-blue-700 flex items-center gap-1"><Check className="w-3.5 h-3.5" />in {active.name}</span>}
                  </div>
                  <div className="text-[11px] text-slate-500">{a.category}{isUs(a) ? " · US" : ""} · {(a.owner ?? "primary")}</div>
                  <div className="text-xl font-semibold mt-1.5 text-slate-900" style={{ fontFamily: "JetBrains Mono, monospace" }}>{fmt$(balOf(a))}</div>
                  <div className="mt-2 flex items-center gap-2">
                    <label className="text-[10px] font-semibold tracking-wider uppercase text-slate-500">Balance used</label>
                    <input type="number" className={numCls + " max-w-[130px]"} data-testid={`meltdown-balance-${a.id}`}
                      value={Math.round(balOf(a))}
                      onChange={e => setBalanceOv(m => ({ ...m, [a.id]: e.target.value === "" ? undefined : Number(e.target.value) }))} />
                    {balanceOv[a.id] !== undefined && <span className="text-[11px] text-blue-600">overridden</span>}
                  </div>
                </div>
              );
            })}
          </div>
          {anyUs && (
            <div className="mt-3 flex gap-2 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-900" data-testid="meltdown-us-note">
              <Info className="w-4 h-4 flex-shrink-0 mt-0.5" />
              <span>
                US plans held by a Canadian resident: withdrawals are fully taxable in Canada at the marginal rates shown, with {Math.round(US_WITHHOLDING * 100)}% US treaty withholding
                claimed back as a foreign tax credit (W-8BEN required). US RMDs start at age {rmdStartAge}; no RRIF conversion applies. Amounts are used exactly as entered in Net Worth, where US accounts are converted to CAD.
              </span>
            </div>
          )}
        </Section>

        <div className="grid grid-cols-3 gap-4">
          <KpiTile label="Lifetime Tax Saved"
            value={fmt$(lifetimeTaxSaved)}
            sub={`${active.name} vs none · age ${startAge}→${planEndEff}`}
            tone={lifetimeTaxSaved >= 0 ? "good" : "warn"} icon={TrendingDown} />
          <KpiTile label="Estate Value Uplift"
            value={(estateUplift >= 0 ? "+" : "") + fmt$(estateUplift)}
            sub={`after-tax to heirs at age ${planEndEff}`}
            tone={estateUplift >= 0 ? "good" : "warn"} icon={ArrowUpRight} />
          <KpiTile label="OAS Clawback Avoided"
            value={fmt$(oasClawbackAvoided)}
            sub={`baseline clawback ${fmt$(baseline.totals.oasClawback)} over plan`}
            tone="good" icon={ShieldCheck} />
        </div>

        {/* ── Scenarios ────────────────────────────────────────────────────── */}
        <Section
          title="Scenarios"
          eyebrow="Step 1 — Choose or build scenarios"
          summary={`${active.name} · ${fmt$(activeSum.total)}/yr${activeSum.total > 0 ? ` from ${activeSum.names.length} account${activeSum.names.length === 1 ? "" : "s"}` : ""}`}
          right={
            <button onClick={() => addScenario()} data-testid="meltdown-add-scenario"
              className="text-xs font-semibold text-blue-600 hover:text-blue-800 flex items-center gap-1">
              <Plus className="w-3.5 h-3.5" /> Add scenario
            </button>
          }
        >
          <div className="rounded-xl border border-slate-200 overflow-hidden">
            <table className="w-full text-sm" data-testid="meltdown-scenario-table">
              <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-3 py-2 text-left font-semibold">Scenario</th>
                  <th className="px-3 py-2 text-left font-semibold">Accounts</th>
                  <th className="px-3 py-2 text-right font-semibold">Draw / yr</th>
                  <th className="px-3 py-2 text-right font-semibold">Ages</th>
                  <th className="px-3 py-2 text-right font-semibold">Lifetime tax</th>
                  <th className="px-3 py-2 text-right font-semibold">Tax saved</th>
                  <th className="px-3 py-2 text-right font-semibold">Estate (after tax)</th>
                  <th className="px-3 py-2 text-right font-semibold">OAS clawback</th>
                  <th />
                </tr>
              </thead>
              <tbody style={{ fontFamily: "JetBrains Mono, monospace" }}>
                {results.map(({ s, r }, i) => {
                  const sel = s.id === active.id;
                  const saved = baseline.totals.lifetimeTax - r.totals.lifetimeTax;
                  const sum = planSummary(s);
                  return (
                    <tr key={s.id} data-testid={`meltdown-scenario-${s.id}`}
                      className={`border-t border-slate-100 cursor-pointer ${sel ? "bg-blue-50/50" : "hover:bg-slate-50"}`}
                      onClick={() => setActiveId(s.id)}>
                      <td className="px-3 py-2" style={{ fontFamily: "inherit" }}>
                        <div className="flex items-center gap-2">
                          <span className="w-2.5 h-2.5 rounded-sm flex-shrink-0" style={{ background: LINE_COLORS[i % LINE_COLORS.length] }} />
                          {s.custom ? (
                            <input value={s.name} onClick={e => e.stopPropagation()} onChange={e => editScenario(s.id, { name: e.target.value })}
                              className="bg-transparent border-b border-dashed border-slate-300 text-sm font-semibold text-slate-900 w-36 focus:outline-none" />
                          ) : <span className="font-semibold text-slate-900">{s.name}</span>}
                          {sel && <Check className="w-3.5 h-3.5 text-blue-600" />}
                          {s.custom && <span className={`text-[10px] font-sans ${s.status === "error" ? "text-red-600" : "text-slate-400"}`}>{statusText(s.status)}</span>}
                        </div>
                        <div className="text-[10px] text-slate-400 font-sans ml-4">{s.desc}</div>
                      </td>
                      <td className="px-3 py-2 text-xs text-slate-600" style={{ fontFamily: "inherit" }}>
                        {s.id === "none" ? "—" : sum.names.length === 0 ? <span className="text-slate-400">No accounts ticked</span> : (s.custom ? sum.names.join(", ") : "All accounts")}
                      </td>
                      <td className="px-3 py-2 text-right">{fmt$(sum.total)}</td>
                      <td className="px-3 py-2 text-right">{sum.ages}</td>
                      <td className="px-3 py-2 text-right">{fmt$(r.totals.lifetimeTax)}</td>
                      <td className={`px-3 py-2 text-right font-semibold ${saved > 0 ? "text-emerald-600" : saved < 0 ? "text-amber-600" : "text-slate-400"}`}>{i === 0 ? "—" : fmt$(saved)}</td>
                      <td className="px-3 py-2 text-right">{fmt$(r.totals.estateAfterTax)}</td>
                      <td className="px-3 py-2 text-right">{fmt$(r.totals.oasClawback)}</td>
                      <td className="px-2 py-2 text-right whitespace-nowrap">
                        {s.custom ? (
                          <button onClick={e => { e.stopPropagation(); removeScenario(s.id); }} aria-label="Delete scenario" className="p-1 text-slate-400 hover:text-red-600"><Trash2 className="w-4 h-4" /></button>
                        ) : s.id !== "none" ? (
                          <button onClick={e => { e.stopPropagation(); addScenario({ name: `${s.name} (custom)`, draws: s.plan }); }}
                            className="text-[10px] font-sans font-semibold text-blue-600 hover:text-blue-800" title="Copy this preset into a saved scenario you can edit">Customize</button>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Per-account plan for the selected scenario */}
          {activeCustom ? (
            <div className="mt-4 rounded-xl border border-slate-200 p-4" data-testid="meltdown-scenario-editor">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <div className="text-sm font-semibold text-slate-900">Accounts in “{activeCustom.name}”</div>
                  <div className="text-xs text-slate-500">Tick the accounts this scenario draws from, then set the yearly draw and the ages for each. Saved automatically.</div>
                </div>
                <div className="flex gap-3 text-xs font-semibold text-blue-600">
                  <button onClick={() => setAllOn(activeCustom.id, true)}>Select all</button>
                  <button onClick={() => setAllOn(activeCustom.id, false)}>Clear</button>
                </div>
              </div>
              <div className="space-y-2">
                {accounts.map(a => {
                  const al = activeCustom.allocs[a.id];
                  if (!al) return null;
                  return (
                    <div key={a.id} className={`grid grid-cols-[auto,1fr,120px,70px,70px] items-center gap-3 rounded-lg px-3 py-2 ${al.on ? "bg-blue-50/40" : "bg-slate-50"}`}>
                      <input type="checkbox" checked={al.on} onChange={e => editAlloc(activeCustom.id, a.id, { on: e.target.checked })}
                        className="w-4 h-4 accent-blue-600" data-testid={`meltdown-alloc-on-${a.id}`} />
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900 truncate">{a.name}</div>
                        <div className="text-[11px] text-slate-500">{a.category}{isUs(a) ? " · US" : ""} · {fmt$(balOf(a))}</div>
                      </div>
                      <div>
                        <div className="text-[9px] uppercase tracking-wider text-slate-400">Draw / yr</div>
                        <input type="number" disabled={!al.on} value={al.draw} onChange={e => editAlloc(activeCustom.id, a.id, { draw: Number(e.target.value) })} className={numCls + " text-right disabled:opacity-40"} />
                      </div>
                      <div>
                        <div className="text-[9px] uppercase tracking-wider text-slate-400">From age</div>
                        <input type="number" disabled={!al.on} value={al.start} onChange={e => editAlloc(activeCustom.id, a.id, { start: Number(e.target.value) })} className={numCls + " text-right disabled:opacity-40"} />
                      </div>
                      <div>
                        <div className="text-[9px] uppercase tracking-wider text-slate-400">To age</div>
                        <input type="number" disabled={!al.on} value={al.end} onChange={e => editAlloc(activeCustom.id, a.id, { end: Number(e.target.value) })} className={numCls + " text-right disabled:opacity-40"} />
                      </div>
                      {al.on && al.end < al.start && <div className="col-span-5 text-[10px] text-red-600 ml-7">End age is before start age — no draw is modelled</div>}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="mt-4 text-xs text-slate-500">
              Presets draw from every account. Choose <strong>Customize</strong> on a preset, or <strong>Add scenario</strong>, to pick specific accounts and amounts — those scenarios are saved to this client.
            </div>
          )}

          <div className="flex items-center gap-3 px-4 py-3 mt-4 rounded-lg bg-slate-50 text-sm">
            <Sparkles className="w-4 h-4 text-slate-400 flex-shrink-0" />
            <span className="text-slate-700">
              Showing <strong className="text-slate-900">{active.name}</strong> — {fmt$(activeSum.total)}/yr in total{activeSum.names.length ? ` from ${activeSum.names.join(", ")}` : ""}.
              Accounts you don't draw from still pay their required minimums. Pension, CPP/OAS, TFSA and non-registered amounts are shared household context.
            </span>
          </div>
        </Section>

        <Section
          title="Household assumptions"
          eyebrow="Apply to every account and scenario"
          defaultOpen={false}
          summary={`${fmtK(tfsaEff)} TFSA · ${fmtK(nonRegEff)} non-reg · Age ${planEndEff} horizon`}
          right={<button onClick={resetOverrides} className="text-xs text-blue-600 hover:text-blue-800 font-medium">Reset to client values</button>}
        >
          <div className="grid grid-cols-4 gap-4">
            {[
              { label: "TFSA Balance", key: "tfsa", val: tfsaEff, src: "Net Worth", prefix: "$" },
              { label: "Non-Registered", key: "nonReg", val: nonRegEff, src: "Net Worth", prefix: "$" },
              { label: "DB Pension/yr", key: "pension", val: pensionEff, src: "Pension", prefix: "$" },
              { label: "CPP Start Age", key: "cppAge", val: cppAgeEff, src: "Retirement Form", prefix: "" },
              { label: "OAS Start Age", key: "oasAge", val: oasAgeEff, src: "Retirement Form", prefix: "" },
              { label: "Planning Horizon", key: "planEnd", val: planEndEff, src: "Retirement Form", prefix: "Age " },
              { label: "Growth Rate %", key: "growth", val: overrides.growth ?? 5, src: "Default 5%", prefix: "" }
            ].map(({ label, key, val, src, prefix }) => (
              <div key={label}>
                <div className="text-[10px] font-semibold tracking-wider uppercase text-slate-500 mb-1">{label}</div>
                <div className="relative">
                  {prefix && <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-slate-400">{prefix}</span>}
                  <input type="number" value={overrides[key as keyof typeof overrides] ?? val}
                    onChange={e => ov(key as keyof typeof overrides)(e.target.value)}
                    className={numCls + " font-semibold"} style={{ paddingLeft: prefix ? (prefix.length > 1 ? 36 : 20) : 10 }} />
                  {overrides[key as keyof typeof overrides] !== undefined && (
                    <div className="absolute -top-0.5 -right-0.5 w-2 h-2 bg-blue-500 rounded-full" title="Overridden" />
                  )}
                </div>
                <div className="text-[9px] text-slate-400 mt-0.5">{src}</div>
              </div>
            ))}
          </div>
        </Section>

        <Section title="All scenarios — taxable income by year" eyebrow="Compare scenarios" summary={`${results.length} scenarios overlaid`}>
          <ResponsiveContainer width="100%" height={280}>
            <LineChart data={compareChart} margin={{ top: 10, right: 5, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="2 4" stroke="#e2e8f0" vertical={false} />
              <XAxis dataKey="age" stroke="#94a3b8" fontSize={11} tickLine={false} />
              <YAxis stroke="#94a3b8" fontSize={11} tickLine={false} axisLine={false} tickFormatter={(v) => `$${Math.round(v / 1000)}k`} />
              <Tooltip contentStyle={{ background: "#fff", border: "1px solid #e2e8f0", borderRadius: 8, fontSize: 12 }} formatter={(v: any) => fmt$(v)} />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              {results.map((x, i) => (
                <Line key={x.s.id} type="monotone" dataKey={x.s.id} name={x.s.name} stroke={LINE_COLORS[i % LINE_COLORS.length]}
                  strokeWidth={x.s.id === active.id ? 3 : 1.5} dot={false} />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </Section>

        <div className="grid grid-cols-2 gap-4">
          <Section title="Taxable Income by Year" eyebrow={`${active.name} vs baseline`} summary={`Bar chart, ages ${startAge}–${planEndEff}`}
            right={
              <div className="flex items-center gap-3 text-[11px] text-slate-500">
                <div className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-slate-300" /> Baseline</div>
                <div className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-cyan-500" /> {active.name}</div>
              </div>
            }>
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={yearlyChart} margin={{ top: 10, right: 5, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="2 4" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="age" stroke="#94a3b8" fontSize={11} tickLine={false} />
                <YAxis stroke="#94a3b8" fontSize={11} tickLine={false} axisLine={false} tickFormatter={(v) => `$${Math.round(v / 1000)}k`} />
                <Tooltip contentStyle={{ background: "#fff", border: "1px solid #e2e8f0", borderRadius: 8, fontSize: 12 }} formatter={(v: any) => fmt$(v)} />
                <Bar dataKey="baseTotal" name="Baseline" fill="#cbd5e1" radius={[3, 3, 0, 0]} />
                <Bar dataKey="meltTotal" name={active.name} fill="#06b6d4" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </Section>

          <Section title="Registered balance (all accounts)" eyebrow="Glide path — every scenario" summary={`Line chart, ages ${startAge}–${planEndEff}`}>
            <ResponsiveContainer width="100%" height={260}>
              <LineChart data={balanceChart} margin={{ top: 10, right: 5, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="2 4" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="age" stroke="#94a3b8" fontSize={11} tickLine={false} />
                <YAxis stroke="#94a3b8" fontSize={11} tickLine={false} axisLine={false} tickFormatter={(v) => `$${Math.round(v / 1000)}k`} />
                <Tooltip contentStyle={{ background: "#fff", border: "1px solid #e2e8f0", borderRadius: 8, fontSize: 12 }} formatter={(v: any) => fmt$(v)} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                {results.map((x, i) => (
                  <Line key={x.s.id} type="monotone" dataKey={x.s.id} name={x.s.name} stroke={LINE_COLORS[i % LINE_COLORS.length]}
                    strokeWidth={x.s.id === active.id ? 3 : 1.5} dot={false} />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </Section>
        </div>

        <Section title="Year-by-Year Schedule" eyebrow={active.name} defaultOpen={false}
          summary={`${meltdown.rows.length} rows · withdrawal, redirects, taxable income, marginal rate`}>
          <div className="overflow-hidden rounded-lg border border-slate-200">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-2.5 text-left font-semibold">Age</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Registered draw</th>
                  <th className="px-4 py-2.5 text-right font-semibold">→ TFSA</th>
                  <th className="px-4 py-2.5 text-right font-semibold">→ Non-Reg</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Taxable Income</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Tax Paid</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Marginal Rate</th>
                </tr>
              </thead>
              <tbody style={{ fontFamily: "JetBrains Mono, monospace" }}>
                {tableRows.map((r) => (
                  <tr key={r.age} className="border-t border-slate-100 text-slate-700 align-top">
                    <td className="px-4 py-2 font-semibold text-slate-900">{r.age}</td>
                    <td className="px-4 py-2 text-right">
                      {fmt$(r.rrspDraw)}
                      {accounts.length > 1 && (
                        <div className="text-[10px] text-slate-400 font-sans leading-tight mt-0.5">
                          {accounts.filter(a => (r.draws[a.id] ?? 0) > 0).map(a => `${a.name} ${fmt$(r.draws[a.id])}`).join(" · ")}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2 text-right text-emerald-600">{fmt$(r.toTfsa)}</td>
                    <td className="px-4 py-2 text-right text-slate-500">{fmt$(r.toNonReg)}</td>
                    <td className="px-4 py-2 text-right">{fmt$(r.taxableIncome)}</td>
                    <td className="px-4 py-2 text-right text-slate-900">{fmt$(r.tax)}</td>
                    <td className="px-4 py-2 text-right text-slate-500">{Math.round(r.marginalRate * 100)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>

        <Section title="Risks & Caveats" eyebrow="Read Before Adopting" defaultOpen={false} summary="4 caveats — review before committing">
          <ul className="space-y-2 text-sm text-slate-700">
            {[
              "Draws from every account you tick are added together in the same year, so income stacks into higher brackets and can trigger OAS clawback — check the combined taxable income chart.",
              "Assumes Ontario tax brackets stay roughly indexed to current law. A future top-bracket cut would shrink the meltdown advantage.",
              "Loses tax-deferred compounding on accelerated draws — recovered only if redirected to TFSA or efficient non-registered.",
              "If client dies before age 75, baseline scenario may slightly outperform due to spousal rollover preserving deferral.",
            ].map((t) => (
              <li key={t} className="flex gap-2">
                <AlertTriangle className="w-4 h-4 mt-0.5 text-amber-500 flex-shrink-0" />
                <span>{t}</span>
              </li>
            ))}
          </ul>
        </Section>

        <div className="rounded-2xl p-6 text-white relative overflow-hidden" style={{ background: grad }}>
          <div className="relative">
            <div className="text-[10px] font-semibold tracking-[0.14em] uppercase text-white/80 mb-1">Use in retirement projections</div>
            <h3 className="text-xl font-semibold tracking-tight">{custom.length} saved scenario{custom.length === 1 ? "" : "s"}</h3>
            <p className="text-sm text-white/90 mt-1.5 max-w-2xl">
              Scenarios you build here are saved to this client. In Retirement Planning, open a projection and tick the meltdown scenarios it should use — the projection's year-by-year results then include those draws.
            </p>
          </div>
        </div>

        <div className="text-center text-xs text-slate-400 pt-2 pb-4">
          Last simulation run: {new Date().toLocaleDateString("en-CA")} · {meltdown.rows.length} years modelled · {accounts.length} account{accounts.length === 1 ? "" : "s"}
        </div>
      </main>
    </div>
  );
}
