import { useLanguage } from "@/contexts/LanguageContext";
import { useLocale } from "@/hooks/useLocale";
import { translations, type T } from "@/i18n/translations";
import { useState, useEffect, useMemo } from "react";
import React from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { pensionFor } from "../../lib/pensionIncome";

// ── Auth helper ───────────────────────────────────────────────────────────────

function authHeaders(): HeadersInit {
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${localStorage.getItem("fp_token") ?? ""}`,
  };
}

async function apiFetch(url: string, init?: RequestInit) {
  const res = await fetch(url, {
    ...init,
    headers: { ...authHeaders(), ...(init?.headers ?? {}) },
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ message: res.statusText }));
    throw new Error(err.message ?? "Request failed");
  }
  return res.json();
}

// ── Types ─────────────────────────────────────────────────────────────────────

interface RetirementProjection {
  id?: number;
  clientId?: number;
  person?: string; // "primary" | "spouse"
  label?: string;
  currentAge?: number;
  retirementAge?: number;
  lifeExpectancy?: number;
  currentSavings?: string;
    rrspBalance?: string;
  rrifBalance?: string;       // part of rrspBalance held in RRIF/LIF
  usPretaxBalance?: string;   // part of rrspBalance held in US 401(k)/IRA
  tfsaBalance?: string;
  nonRegBalance?: string;
  annualContribution?: string;
  annualTfsaContribution?: string;
  tfsaContributionsMade?: string;
  expectedReturn?: string;
  inflationRate?: string;
  desiredRetirementIncome?: string;
  pensionIncome?: string;
  pensionStartAge?: number;
  pensionIndexed?: boolean;
  cppStartAge?: number;
  oasStartAge?: number;
  cppMonthly?: string;
  oasMonthly?: string;
  projectedBalance?: string;
  shortfallSurplus?: string;
  successRate?: string;
  notes?: string;
}

interface Props {
  clientId: number;
  clientName?: string;
  projection?: RetirementProjection;
  onSaved?: (proj: RetirementProjection) => void;
  onCancel?: () => void;
  t?: T;
}

// ── Form state defaults ───────────────────────────────────────────────────────

const DEFAULTS = {
  label: "",
  currentAge: 40,
  retirementAge: 65,
  lifeExpectancy: 90,
    rrspBalance: "",
  rrifBalance: "",
  usPretaxBalance: "",
  tfsaBalance: "",
  tfsaContributionsMade: "",
  nonRegBalance: "",
  annualContribution: "",
  annualTfsaContribution: "7000",
  expectedReturn: "6.5",
  inflationRate: "2.0",
  desiredRetirementIncome: "",
  pensionIncome: "0",
  pensionStartAge: undefined as number | undefined,
  pensionIndexed: false,
  cppMonthly: "1364",
  cppStartAge: 65,
  oasMonthly: "713",
  oasStartAge: 65,
  notes: "",
};

type FormState = typeof DEFAULTS;

// ── Live calculation ──────────────────────────────────────────────────────────

// RRIF/LIF CRA minimum % and IRS RMD % (shared by the live calculation and the per-account boxes)
const RRIF_PCT: Record<number, number> = { 71: 0.0528, 72: 0.0540, 73: 0.0553, 74: 0.0567, 75: 0.0582, 76: 0.0598, 77: 0.0617, 78: 0.0636, 79: 0.0658, 80: 0.0682, 81: 0.0708, 82: 0.0738, 83: 0.0771, 84: 0.0808, 85: 0.0851, 86: 0.0899, 87: 0.0955, 88: 0.1021, 89: 0.1099, 90: 0.1192, 91: 0.1306, 92: 0.1449, 93: 0.1634, 94: 0.1879 };
export const rrifPct = (a: number) => (a < 71 ? 1 / Math.max(1, 90 - a) : RRIF_PCT[Math.min(a, 94)] ?? 0.2);
const US_DIV: Record<number, number> = { 73: 26.5, 74: 25.5, 75: 24.6, 76: 23.7, 77: 22.9, 78: 22.0, 79: 21.1, 80: 20.2, 81: 19.4, 82: 18.5, 83: 17.7, 84: 16.8, 85: 16.0, 86: 15.2, 87: 14.4, 88: 13.7, 89: 12.9, 90: 12.2, 91: 11.5, 92: 10.8, 93: 10.1, 94: 9.5, 95: 8.9, 96: 8.4, 97: 7.8, 98: 7.3, 99: 6.8, 100: 6.4 };
export const usPct = (a: number, rmdStart: number) => (a < rmdStart ? 0 : 1 / (US_DIV[Math.min(100, Math.max(73, a))] ?? 6.4));

function calcProjection(f: FormState) {
  const age = +f.currentAge || 40;
  // Already past retirement age → retired now (no negative years to retirement, no phantom growth to 71)
  const ret = Math.max(+f.retirementAge || 65, age);
  const life = +f.lifeExpectancy || 90;
  const rrspAll = +f.rrspBalance || 0;
  const rrifBal = Math.min(Math.max(0, +f.rrifBalance || 0), rrspAll);          // RRIF/LIF: CRA minimums from day one
  const usBal   = Math.min(Math.max(0, +f.usPretaxBalance || 0), rrspAll - rrifBal); // US 401(k)/IRA: IRS RMDs
  const rrsp    = rrspAll - rrifBal - usBal;                                        // RRSP/LIRA: converts to RRIF at 71
  const rmdStart = (new Date().getFullYear() - (+f.currentAge || 40)) >= 1960 ? 75 : 73;
  const tfsa = +f.tfsaBalance || 0;
  const nonReg = +f.nonRegBalance || 0;
  const contrib = +f.annualContribution || 0;
  const tfsaC = +f.annualTfsaContribution || 0;
  const rate = (+f.expectedReturn || 6.5) / 100;
  const infl = (+f.inflationRate || 2.0) / 100;
  const desired = +f.desiredRetirementIncome || 0;
  const pension = +f.pensionIncome || 0;
  const cpp = +f.cppMonthly || 900;
  const cppAge = +f.cppStartAge || 65;
  const oas = +f.oasMonthly || 700;
  const oasAge = +f.oasStartAge || 65;

  const yToRet = Math.max(0, ret - age);
  const yInRet = Math.max(1, life - ret);

  // Accumulate to retirement
  let pRrsp = rrsp, pTfsa = tfsa, pNonReg = nonReg, pRrif = rrifBal, pUs = usBal;
  for (let i = 0; i < yToRet; i++) {
    pRrsp = (pRrsp + contrib) * (1 + rate);
    pRrif = Math.max(0, pRrif * (1 - rrifPct(age + i))) * (1 + rate);   // minimums come out every year
    pUs   = Math.max(0, pUs   * (1 - usPct(age + i, rmdStart)))   * (1 + rate);
    pTfsa = (pTfsa + tfsaC) * (1 + rate);
    pNonReg = pNonReg * (1 + rate);
  }
  const projRrsp = Math.round(pRrsp + pRrif + pUs);
  const projTfsa = Math.round(pTfsa);
  const projNonReg = Math.round(pNonReg);
  const projTotal = projRrsp + projTfsa + projNonReg;

  // CPP/OAS adjusted amounts (what they'll actually receive when they start)
  // CPP: -0.6%/month before 65, +0.7%/month after 65
  const cppFactor = cppAge <= 65 ? 1 - 0.006 * (65 - cppAge) * 12 : 1 + 0.007 * (cppAge - 65) * 12;
  // OAS: +0.6%/month after 65 (max defer to 70)
  const oasFactor = oasAge <= 65 ? 1 : 1 + 0.006 * (oasAge - 65) * 12;

  const cppMonthlyAdjusted = Math.round(cpp * cppFactor);
  const oasMonthlyAdjusted = Math.round(oas * oasFactor);

  // Annual amounts — only count if started by retirement age
  const cppAnnual = ret >= cppAge ? cppMonthlyAdjusted * 12 : 0;
  const oasAnnual = ret >= oasAge ? oasMonthlyAdjusted * 12 : 0;

  // Future value of gov income at retirement (inflation-adjusted from today)
  const cppAnnualAtRet = cppAnnual > 0 ? cppAnnual * Math.pow(1 + infl, yToRet) : 0;
  const oasAnnualAtRet = oasAnnual > 0 ? oasAnnual * Math.pow(1 + infl, yToRet) : 0;
  const pensionAtRet = pension > 0 ? pension * Math.pow(1 + infl, yToRet) : 0;
  const govIncome = cppAnnualAtRet + oasAnnualAtRet + pensionAtRet;

  // Desired income — today's dollars and inflation-adjusted at retirement
  const desiredToday = desired;
  const desiredAtRet = desired > 0 ? Math.round(desired * Math.pow(1 + infl, yToRet)) : 0;

  // Withdrawal needed from portfolio per year (in retirement dollars)
  const withdrawal = Math.max(0, desiredAtRet - govIncome);

  // Sustainable withdrawal (real-rate annuity)
  const realRate = rate - infl;
  const swr =
    realRate > 0 && projTotal > 0
      ? (projTotal * realRate) / (1 - Math.pow(1 + realRate, -yInRet))
      : projTotal / Math.max(1, yInRet);

  const surplus = Math.round(swr - withdrawal);
  const funded = desiredAtRet > 0 ? Math.min(100, Math.round((swr / desiredAtRet) * 100)) : 100;
  // Non-inflation-adjusted: compare swr against today's desired income
  const fundedNominal = desired > 0 ? Math.min(100, Math.round((swr / desired) * 100)) : 100;

  // RRIF: RRSP must convert by Dec 31 of the year client turns 71.
  // Defer RRSP withdrawals — RRSP keeps growing tax-deferred to 71, then RRIF minimums apply.
  const rrifAge = 71;
  const yearsRrspGrows = Math.max(0, rrifAge - ret); // extra RRSP growth after retirement before RRIF
  const rrspAtRrif = Math.round(pRrsp * Math.pow(1 + rate, yearsRrspGrows)); // RRSP/LIRA pool only

  // RRIF minimum factors (CRA prescribed, age 71-95+)
  const RRIF_FACTORS: Record<number, number> = {
    71: 0.0528,
    72: 0.054,
    73: 0.0553,
    74: 0.0567,
    75: 0.0582,
    76: 0.0598,
    77: 0.0617,
    78: 0.0636,
    79: 0.0658,
    80: 0.0682,
    81: 0.0708,
    82: 0.0738,
    83: 0.0771,
    84: 0.0808,
    85: 0.0851,
    86: 0.0899,
    87: 0.0955,
    88: 0.1021,
    89: 0.1099,
    90: 0.1192,
    91: 0.1306,
    92: 0.1449,
    93: 0.1634,
    94: 0.1879,
  };
  const rrifMinAtAge = (age: number, bal: number) => {
    if (age < 71) return bal / Math.max(1, 90 - age); // formula: 1/(90-age)
    return bal * (RRIF_FACTORS[Math.min(age, 94)] ?? 0.2);
  };
  const rrifMinYear71 = Math.round(rrifMinAtAge(Math.max(71, ret), rrspAtRrif));
  const rrifMinAtRet = Math.round(pRrif * rrifPct(ret));                 // RRIF/LIF minimum in first retirement year
  const usRmdFirst   = Math.round(pUs * usPct(Math.max(ret, rmdStart), rmdStart)); // first-year RMD (approx.)

  return {
    projTotal,
    projRrsp,
    projTfsa,
    projNonReg,
    govIncome: Math.round(govIncome),
    cppAdjusted: Math.round(cppAnnualAtRet),
    oasAdjusted: Math.round(oasAnnualAtRet),
    pensionAdjusted: Math.round(pensionAtRet),
    cppMonthlyAdjusted,
    oasMonthlyAdjusted,
    withdrawal: Math.round(withdrawal),
    surplus,
    funded,
    fundedNominal,
    desiredToday: Math.round(desiredToday),
    desiredAtRet,
    rrspAtRrif,
    rrifMinYear71, rrifBalAtRet: Math.round(pRrif), usBalAtRet: Math.round(pUs), rrifMinAtRet, usRmdFirst, rmdStart,
  };
}

function fmt(n: number) {
  return "$" + Math.abs(Math.round(n)).toLocaleString();
}

// ── EditableField (hybrid preview → click → edit) ────────────────────────────

function EditableField({
  label,
  value,
  onSave,
  type = "text",
  format,
  placeholder,
}: {
  label: string;
  value: string | number;
  onSave: (v: string) => void;
  type?: "text" | "number";
  format?: (v: string) => string;
  placeholder?: string;
}) {
  const { locale } = useLocale();
  const t = translations[locale as "en" | "fr"] ?? translations.en;
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState(String(value));

  React.useEffect(() => {
    if (!editing) setVal(String(value));
  }, [value, editing]);

  function commit(v: string) {
    setEditing(false);
    if (v !== String(value)) onSave(v);
  }

  const display = format ? format(String(value)) : String(value) || placeholder || "—";

  return (
    <div>
      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 mb-1">
        {label}
      </p>
      {editing ? (
        <input
          autoFocus
          type={type}
          value={val}
          placeholder={placeholder}
          onChange={(e) => setVal(e.target.value)}
          onBlur={(e) => commit(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit(val);
            }
            if (e.key === "Escape") {
              setEditing(false);
              setVal(String(value));
            }
          }}
          className="w-full border border-blue-300 rounded-lg px-2 py-1.5 text-sm font-medium focus:ring-2 focus:ring-blue-400 outline-none transition"
        />
      ) : (
        <p
          onClick={() => setEditing(true)}
          title={t.common.clickToEdit}
          className="text-sm font-semibold text-slate-900 cursor-pointer hover:bg-slate-100 px-1.5 py-0.5 rounded transition-colors -ml-1.5"
        >
          {display || (
            <span className="text-slate-300 font-normal italic">{t.common.clickToSet}</span>
          )}
        </p>
      )}
    </div>
  );
}

// ── Section (collapsible) ─────────────────────────────────────────────────────

function Section({
  title,
  children,
  defaultOpen = false,
}: {
  title: string;
  children: React.ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = React.useState(defaultOpen);
  return (
    <div className="bg-white border border-slate-200 rounded-2xl transition-all duration-200 hover:shadow-sm">
      <div
        onClick={() => setOpen(!open)}
        className="flex justify-between items-center px-5 py-4 cursor-pointer hover:bg-slate-50 transition rounded-2xl"
      >
        <p className="text-sm font-medium text-slate-700">{title}</p>
        <span className="text-slate-400 text-sm">{open ? "−" : "+"}</span>
      </div>
      {open && <div className="px-5 pb-5 space-y-4">{children}</div>}
    </div>
  );
}

// ── Component ─────────────────────────────────────────────────────────────────

export function RetirementProjectionForm({
  clientId,
  clientName,
  projection,
  onSaved,
  onCancel,
  t: tProp,
}: Props) {
  const { t: ctxT } = useLanguage();
  const t = (tProp ?? ctxT) as T;
  const qc = useQueryClient();

  // Initialise form from an existing projection or defaults
  const [f, setF] = useState<FormState>(() => ({
    ...DEFAULTS,
    ...(projection
      ? {
          label: projection.label ?? "",
          currentAge: projection.currentAge ?? DEFAULTS.currentAge,
          retirementAge: projection.retirementAge ?? DEFAULTS.retirementAge,
          lifeExpectancy: projection.lifeExpectancy ?? DEFAULTS.lifeExpectancy,
                    rrspBalance:              projection.rrspBalance        ?? "",
          rrifBalance:              (projection as any).rrifBalance ?? "",
          usPretaxBalance:          (projection as any).usPretaxBalance ?? "",
          tfsaBalance: projection.tfsaBalance ?? "",
          tfsaContributionsMade: (projection as any).tfsaContributionsMade ?? "",
          nonRegBalance: projection.nonRegBalance ?? "",
          annualContribution: projection.annualContribution ?? "",
          annualTfsaContribution: projection.annualTfsaContribution ?? "7000",
          expectedReturn: projection.expectedReturn ?? "6.5",
          inflationRate: projection.inflationRate ?? "2.0",
          desiredRetirementIncome: projection.desiredRetirementIncome ?? "",
          pensionIncome: projection.pensionIncome ?? "0",
          pensionStartAge:          (projection as any).pensionStartAge ?? undefined,
          pensionIndexed:           !!(projection as any).pensionIndexed,
          cppMonthly: projection.cppMonthly ?? "900",
          cppStartAge: projection.cppStartAge ?? 65,
          oasMonthly: projection.oasMonthly ?? "700",
          oasStartAge: projection.oasStartAge ?? 65,
          notes: projection.notes ?? "",
        }
      : {}),
  }));

  const set =
    (field: keyof FormState) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
      setF((prev) => ({
        ...prev,
        [field]: e.target.type === "number" ? e.target.value : e.target.value,
      }));
    };

  // ── Which person + which accounts this projection is built from ───────────────
  const [personSel, setPersonSel] = useState<"primary" | "spouse">((((projection as any)?.person ?? "primary") === "spouse") ? "spouse" : "primary");
  const [acctIds, setAcctIds] = useState<number[] | null>(() => {
    const a = (projection as any)?.accountIds;
    return a && Array.isArray(a.ids) ? a.ids : null;
  });
  const [acctAmts, setAcctAmts] = useState<Record<string, string>>(() => ((projection as any)?.accountIds?.amounts ?? {}));
  const [acctInit, setAcctInit] = useState(false);
  const [autoLabel, setAutoLabel] = useState<string>("");
  const { data: nwAll = [] } = useQuery<any[]>({
    queryKey: [`/api/crm/clients/${clientId}/net-worth`, "proj-form"],
    queryFn: () => apiFetch(`/api/crm/clients/${clientId}/net-worth`),
    enabled: !!clientId && clientId > 0,
  });
  const { data: clientRec } = useQuery<any>({
    queryKey: [`/api/crm/clients/${clientId}`, "proj-form"],
    queryFn: () => apiFetch(`/api/crm/clients/${clientId}`),
    enabled: !!clientId && clientId > 0,
  });
  const { data: meltSaved = [] } = useQuery<any[]>({
    queryKey: [`/api/crm/clients/${clientId}/meltdown-scenarios`],
    queryFn: () => apiFetch(`/api/crm/clients/${clientId}/meltdown-scenarios`).catch(() => []),
    enabled: !!clientId && clientId > 0,
  });
  // Saved RRSP-meltdown scenarios ticked for this projection (their draws feed the engine)
  const [meltIds, setMeltIds] = useState<number[]>(() => {
    const m = (projection as any)?.meltdownScenarioIds;
    return Array.isArray(m) ? m.map(Number) : [];
  });
  const { data: pensionPlans = [] } = useQuery<any[]>({
    queryKey: [`/api/crm/clients/${clientId}/pensions`],
    queryFn: () => apiFetch(`/api/crm/clients/${clientId}/pensions`),
    enabled: !!clientId && clientId > 0,
  });
  const RRSP_CATS = ["RRSP", "LIRA", "RRIF", "LIF", "401(k)", "403(b)", "Traditional IRA", "SEP / SIMPLE IRA"];
  const TFSA_CATS = ["TFSA", "Roth IRA", "Roth 401(k)"];
    const NONREG_CATS = ["Non-Registered", "Brokerage (Taxable)"];
  const RRIF_CATS = ["RRIF", "LIF"];                                                   // always CRA minimums
  const US_PRE_CATS = ["401(k)", "403(b)", "Traditional IRA", "SEP / SIMPLE IRA"];     // IRS RMDs
  const bucketOf = (c: string): "rrsp" | "tfsa" | "nonreg" | null =>
    RRSP_CATS.includes(c) ? "rrsp" : TFSA_CATS.includes(c) ? "tfsa" : NONREG_CATS.includes(c) ? "nonreg" : null;
  const shareFor = (owner: any, who: string) => {
    const o = String(owner ?? "primary").toLowerCase();
    return o === who ? 1 : o === "joint" ? 0.5 : 0;
  };
  const eligibleFor = (who: string) => nwAll.filter((e: any) => e.type !== "liability" && bucketOf(e.category) && shareFor(e.owner, who) > 0);
  const eligible = eligibleFor(personSel);
  const amtFor = (e: any, amts: Record<string, string>, who: string) => {
    const v = amts[e.id];
    return v !== undefined && v !== "" ? Number(v) || 0 : parseFloat(e.value || "0") * shareFor(e.owner, who);
  };
  const primaryName = clientName ?? "Primary";
  const spouseName = clientRec?.spouseFirstName ?? "Spouse";
  const hasSpouseRec = !!clientRec?.spouseFirstName;
  // Push the chosen accounts into the balance + contribution fields the projection uses
  const applyAccounts = (ids: number[], amts: Record<string, string>, who: string) => {
        const s = { rrsp: 0, tfsa: 0, nonreg: 0 };
    let rrspC = 0, tfsaC = 0, rrifPart = 0, usPart = 0;
    const names: string[] = [];
    nwAll.filter((e: any) => ids.includes(e.id)).forEach((e: any) => {
      const b = bucketOf(e.category); if (!b) return;
            s[b] += amtFor(e, amts, who);
      if (b === "rrsp" && RRIF_CATS.includes(e.category)) rrifPart += amtFor(e, amts, who);
      if (b === "rrsp" && US_PRE_CATS.includes(e.category)) usPart += amtFor(e, amts, who);
      const mc = parseFloat(e.metadata?.monthlyContribution || "0") * 12 * shareFor(e.owner, who);
      if (b === "rrsp") rrspC += mc; else if (b === "tfsa") tfsaC += mc;
      names.push(e.name || e.category);
    });
    const label = names.length === 0 ? "" : names.length <= 2 ? names.join(" + ") : `${names.length} accounts`;
    setF((prev: any) => ({
      ...prev,
            rrifBalance: String(Math.round(rrifPart)), usPretaxBalance: String(Math.round(usPart)),
      rrspBalance: String(Math.round(s.rrsp)), tfsaBalance: String(Math.round(s.tfsa)), nonRegBalance: String(Math.round(s.nonreg)),
      annualContribution: rrspC > 0 ? String(Math.round(rrspC)) : prev.annualContribution,
      annualTfsaContribution: tfsaC > 0 ? String(Math.round(tfsaC)) : prev.annualTfsaContribution,
      label: (!prev.label || prev.label === autoLabel) ? label : prev.label,
    }));
    setAutoLabel(label);
  };
  // New projection: start with every account for this person selected
  useEffect(() => {
    if (acctInit || projection?.id || nwAll.length === 0) return;
    setAcctInit(true);
    const ids = eligibleFor(personSel).map((e: any) => e.id);
    setAcctIds(ids);
    applyAccounts(ids, {}, personSel);
  }, [nwAll, acctInit]); // eslint-disable-line
  const toggleAcct = (id: number) => {
    const cur = acctIds ?? [];
    const ids = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
    setAcctIds(ids); applyAccounts(ids, acctAmts, personSel);
  };
  const setAcctAmt = (id: number, v: string) => {
    const amts = { ...acctAmts, [id]: v };
    setAcctAmts(amts); if (acctIds) applyAccounts(acctIds, amts, personSel);
  };
  const changePerson = (who: "primary" | "spouse") => {
    setPersonSel(who);
    setAcctAmts({});
    const ids = eligibleFor(who).map((e: any) => e.id);
    setAcctIds(ids); applyAccounts(ids, {}, who);
  };

  const calc = useMemo(() => calcProjection(f), [f]);

  // ── Save mutation ───────────────────────────────────────────────────────────
  const saveMut = useMutation({
    mutationFn: async () => {
      const body: Record<string, unknown> = {
        person: personSel,
        accountIds: acctIds ? { ids: acctIds, amounts: acctAmts } : null,
        meltdownScenarioIds: meltIds,
        label: f.label || undefined,
        currentAge: +f.currentAge,
        retirementAge: +f.retirementAge,
        lifeExpectancy: +f.lifeExpectancy,
                currentSavings:          String(Math.round((+f.rrspBalance || 0) + (+f.tfsaBalance || 0) + (+f.nonRegBalance || 0))),
                rrspBalance:             f.rrspBalance   || "0",
        rrifBalance:             f.rrifBalance   || "0",
        usPretaxBalance:         f.usPretaxBalance || "0",
        tfsaBalance: f.tfsaBalance || "0",
        tfsaContributionsMade: f.tfsaContributionsMade || null,
        nonRegBalance: f.nonRegBalance || "0",
        annualContribution: f.annualContribution || "0",
        annualTfsaContribution: f.annualTfsaContribution || "0",
        expectedReturn: f.expectedReturn,
        inflationRate: f.inflationRate,
        desiredRetirementIncome: f.desiredRetirementIncome || "0",
        pensionIncome: f.pensionIncome,
        pensionStartAge:         f.pensionStartAge ?? null,
        pensionIndexed:          !!f.pensionIndexed,
        cppMonthly: f.cppMonthly,
        cppStartAge: +f.cppStartAge,
        oasMonthly: f.oasMonthly,
        oasStartAge: +f.oasStartAge,
        projectedBalance: String(calc.projTotal),
        shortfallSurplus: String(calc.surplus),
        successRate: String(calc.funded),
        notes: f.notes || undefined,
      };

      if (projection?.id) {
        return apiFetch(`/api/crm/retirement/${projection.id}`, {
          method: "PATCH",
          body: JSON.stringify(body),
        });
      }
      return apiFetch(`/api/crm/clients/${clientId}/retirement`, {
        method: "POST",
        body: JSON.stringify(body),
      });
    },
    onSuccess: async (saved) => {
      // Run the proper Canadian engine immediately after save to update stored values
      if (saved?.id) {
        try {
          const token = localStorage.getItem("authToken") || localStorage.getItem("fp_token") || "";
          await fetch(`/api/crm/clients/${clientId}/retirement/${saved.id}/project`, {
            method: "POST",
            headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
            credentials: "include",
          });
        } catch {} // Non-blocking — projection was saved, engine is best-effort
      }
      qc.invalidateQueries({ queryKey: [`/api/crm/clients/${clientId}/retirement`] });
      onSaved?.(saved);
    },
  });

  // ── Funding bar color ───────────────────────────────────────────────────────
  const barColor = calc.funded >= 90 ? "#16a34a" : calc.funded >= 70 ? "#d97706" : "#dc2626";
  const surplusCol = calc.surplus >= 0 ? "#16a34a" : "#dc2626";

  const cppNotStarted = +f.retirementAge < +f.cppStartAge;
  const oasNotStarted = +f.retirementAge < +f.oasStartAge;

  // ── Metric cards ────────────────────────────────────────────────────────────
  const metrics = [
    {
      label: `Projected portfolio at ${f.retirementAge}`,
      value: fmt(calc.projTotal),
      sub: [calc.projRrsp > 0 ? `Pre-tax registered ${fmt(calc.projRrsp)}` : null, calc.projTfsa > 0 ? `Tax-free (TFSA/Roth) ${fmt(calc.projTfsa)}` : null, calc.projNonReg > 0 ? `Non-registered ${fmt(calc.projNonReg)}` : null].filter(Boolean).join(" · ") || "No accounts selected",
    },
    {
      label: t.retirement.guaranteedIncomeAtRet,
      value: calc.govIncome > 0 ? fmt(calc.govIncome) : "—",
      sub:
        [
          cppNotStarted
            ? `CPP starts age ${f.cppStartAge} (${fmt(calc.cppMonthlyAdjusted)}/mo)`
            : calc.cppAdjusted > 0
              ? `CPP ${fmt(calc.cppAdjusted)}/yr`
              : null,
          oasNotStarted
            ? `OAS starts age ${f.oasStartAge}`
            : calc.oasAdjusted > 0
              ? `OAS ${fmt(calc.oasAdjusted)}/yr`
              : null,
          calc.pensionAdjusted > 0 ? `Pension ${fmt(calc.pensionAdjusted)}/yr` : null,
        ]
          .filter(Boolean)
          .join(" · ") || t.retirement.noIncomeByRet,
      warn: cppNotStarted || oasNotStarted,
    },
    {
      label: t.retirement.desiredIncomeLabel,
      value: fmt(calc.desiredToday),
      sub:
        calc.desiredAtRet > 0
          ? `Today · inflation-adjusted ${fmt(calc.desiredAtRet)}/yr at age ${f.retirementAge}`
          : t.retirement.enterDesiredIncome,
    },
    {
      label: calc.surplus >= 0 ? t.retirement.surplusYr : t.retirement.shortfallYr,
      value: fmt(Math.abs(calc.surplus)),
      sub: calc.surplus >= 0 ? t.retirement.portfolioSustains : t.retirement.annualGap,
      color: surplusCol,
    },
  ];

  // ── One box per selected account (RRSP, RRIF, TFSA, 401(k), IRA …) projected to retirement ──
  const acctBoxes = (() => {
    const ageNow = +f.currentAge || 40;
    const retAge = Math.max(+f.retirementAge || 65, ageNow);
    const yrs = Math.max(0, retAge - ageNow);
    const g = (+f.expectedReturn || 6.5) / 100;
    const rmdStartAge = (new Date().getFullYear() - ageNow) >= 1960 ? 75 : 73;
    const rows = acctIds
      ? nwAll.filter((e: any) => acctIds.includes(e.id) && bucketOf(e.category))
      : [];
    return rows.map((e: any) => {
      const sh = shareFor(e.owner, personSel);
      const bal0 = amtFor(e, acctAmts, personSel);
      const c = parseFloat(e.metadata?.monthlyContribution || "0") * 12 * sh;
      const isRrif = RRIF_CATS.includes(e.category);
      const isUs = US_PRE_CATS.includes(e.category);
      let b = bal0;
      for (let i = 0; i < yrs; i++) {
        if (isRrif) b = Math.max(0, b * (1 - rrifPct(ageNow + i))) * (1 + g);
        else if (isUs) b = Math.max(0, b * (1 - usPct(ageNow + i, rmdStartAge))) * (1 + g);
        else b = (b + c) * (1 + g);
      }
      const note = isRrif ? `CRA minimum withdrawals every year`
        : isUs ? `IRS RMDs from age ${rmdStartAge}`
        : e.category === "RRSP" || e.category === "LIRA" ? `Converts to RRIF at 71`
        : (e.category === "TFSA" || e.category === "Roth IRA" || e.category === "Roth 401(k)") ? `Tax-free`
        : "";
      return { id: e.id, name: e.name || e.category, category: e.category, now: bal0, atRet: Math.round(b), note, retAge };
    });
  })();

  return (
    <div className="max-w-6xl mx-auto px-6 py-6 space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">{t.retirement.title}</h1>
          <p className="text-sm text-slate-500">{t.retirement.projectionSubtitle}</p>
        </div>
        {onCancel && (
          <button
            onClick={onCancel}
            className="text-slate-400 hover:text-slate-600 p-1 text-lg leading-none"
          >
            ✕
          </button>
        )}
      </div>

      {/* ── Results (always visible, top) ── */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {metrics.map((m, i) => (
          <div
            key={i}
            className="bg-white border border-slate-200 rounded-xl p-4 transition-all duration-200 hover:shadow-sm"
          >
            <p className="text-xs text-slate-500">{m.label}</p>
            <p className="text-xl font-semibold mt-1" style={{ color: m.color ?? "#0f172a" }}>
              {m.value}
            </p>
            <p
              className={`text-[10px] mt-0.5 ${(m as any).warn ? "text-amber-500" : "text-slate-400"}`}
            >
              {m.sub}
            </p>
          </div>
        ))}
      </div>

      {acctBoxes.length > 0 && (
        <div>
          <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">Accounts in this projection</p>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {acctBoxes.map((a: any) => (
              <div key={a.id} className="bg-white border border-slate-200 rounded-xl p-3">
                <p className="text-[10px] font-semibold text-blue-600 uppercase tracking-wide">{a.category}</p>
                <p className="text-xs text-slate-500 truncate" title={a.name}>{a.name}</p>
                <p className="text-lg font-semibold text-slate-900 mt-1">{fmt(a.atRet)}</p>
                <p className="text-[10px] text-slate-400">at age {a.retAge} · today {fmt(a.now)}</p>
                {a.note && <p className="text-[10px] text-slate-400 mt-0.5">{a.note}</p>}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Funding bars */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 transition-all duration-200 hover:shadow-sm">
        <div>
          <div className="flex justify-between items-center mb-1">
            <p className="text-xs text-slate-500">{t.retirement.incomeAdjusted}</p>
            <span className="text-sm font-medium" style={{ color: barColor }}>
              {calc.funded}% funded
            </span>
          </div>
          <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{ width: `${calc.funded}%`, backgroundColor: barColor }}
            />
          </div>
        </div>
        <div>
          <div className="flex justify-between items-center mb-1">
            <p className="text-xs text-slate-500">Income coverage (today's dollars)</p>
            <span
              className="text-sm font-medium"
              style={{
                color:
                  calc.fundedNominal >= 90
                    ? "#16a34a"
                    : calc.fundedNominal >= 70
                      ? "#d97706"
                      : "#dc2626",
              }}
            >
              {calc.fundedNominal}% funded
            </span>
          </div>
          <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${calc.fundedNominal}%`,
                backgroundColor:
                  calc.fundedNominal >= 90
                    ? "#16a34a"
                    : calc.fundedNominal >= 70
                      ? "#d97706"
                      : "#dc2626",
              }}
            />
          </div>
        </div>
        {calc.desiredAtRet > 0 && (
          <p className="text-xs text-slate-400">
            Based on {(+f.expectedReturn - +f.inflationRate).toFixed(1)}% real return over{" "}
            {Math.max(1, +f.lifeExpectancy - +f.retirementAge)}-year retirement
            {" · "}Desired income inflation-adjusted to {fmt(calc.desiredAtRet)}/yr at age{" "}
            {f.retirementAge}
          </p>
        )}
      </div>

      {/* ── Core Inputs — inline preview → click → edit ── */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
        <p className="text-sm font-medium text-slate-600 mb-4">
          Retirement Setup{" "}
          <span className="text-xs text-slate-400 font-normal">· click any field to edit</span>
        </p>
        <div className="grid grid-cols-2 md:grid-cols-3 gap-x-6 gap-y-4">
          <EditableField
            label={t.common.name}
            value={f.label}
            onSave={(v) => setF((p) => ({ ...p, label: v }))}
            placeholder={t.retirement.baseCaseLabel}
          />
          <EditableField
            label={t.common.currentAge}
            value={f.currentAge}
            onSave={(v) => setF((p) => ({ ...p, currentAge: Number(v) }))}
            type="number"
            format={(v) => `${v} yrs`}
          />
          <EditableField
            label={t.scenarioComparison.retirementAge}
            value={f.retirementAge}
            onSave={(v) => setF((p) => ({ ...p, retirementAge: Number(v) }))}
            type="number"
            format={(v) => `${v} yrs`}
          />
          <EditableField
            label={t.common.lifeExpectancy}
            value={f.lifeExpectancy}
            onSave={(v) => setF((p) => ({ ...p, lifeExpectancy: Number(v) }))}
            type="number"
            format={(v) => `${v} yrs`}
          />
          <EditableField
            label={t.retirement.desiredIncome}
            value={f.desiredRetirementIncome}
            onSave={(v) => setF((p) => ({ ...p, desiredRetirementIncome: v }))}
            type="number"
            format={(v) => `$${Number(v).toLocaleString("en-CA")}/yr`}
          />
          <EditableField
            label={t.retirement.pensionDb}
            value={f.pensionIncome}
            onSave={(v) => setF((p) => ({ ...p, pensionIncome: v }))}
            type="number"
            format={(v) => `$${Number(v).toLocaleString("en-CA")}/yr`}
          />
        </div>
        {(() => {
          const pf = pensionFor(pensionPlans, personSel, clientRec);
          const cur = Number(f.pensionIncome || 0);
          if (pf.income <= 0 || (Math.round(pf.income) === Math.round(cur) && (pf.startAge ?? undefined) === f.pensionStartAge)) return null;
          return (
            <div className="mt-3 flex items-center gap-3 flex-wrap text-xs bg-blue-50 border border-blue-200 rounded-lg px-3 py-2" data-testid="pension-pull">
              <span className="text-blue-900">
                Pensions tab: <strong>${Math.round(pf.income).toLocaleString("en-CA")}/yr</strong>
                {pf.startAge ? <> starting at age {pf.startAge}</> : null}{pf.indexed ? " · indexed" : ""}
                {" "}({pf.plans} plan{pf.plans === 1 ? "" : "s"}) — this projection has ${Math.round(cur).toLocaleString("en-CA")}/yr.
              </span>
              <button type="button" className="font-semibold text-blue-700 hover:text-blue-900 underline"
                onClick={() => setF(p => ({ ...p, pensionIncome: String(Math.round(pf.income)), pensionStartAge: pf.startAge ?? undefined, pensionIndexed: pf.indexed }))}>
                Use pension data
              </button>
            </div>
          );
        })()}
      </div>

      {/* ── Portfolio (collapsible) ── */}
      {/* ── Person + accounts this projection is built from ─────────────────────── */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3" data-testid="retirement-account-picker">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div>
            <p className="text-sm font-semibold text-slate-800">Accounts in this projection</p>
            <p className="text-[11px] text-slate-500">Pick one account or several — create separate projections to compare different accounts.</p>
          </div>
          {hasSpouseRec && (
            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-500">Projection for</span>
              <select value={personSel} onChange={(e) => changePerson(e.target.value as "primary" | "spouse")} className="border border-slate-200 rounded-lg px-2 py-1 text-sm" data-testid="select-projection-person">
                <option value="primary">{primaryName}</option>
                <option value="spouse">{spouseName}</option>
              </select>
            </div>
          )}
        </div>
        {acctIds === null ? (
          <div className="text-xs text-slate-500 flex items-center gap-3">
            <span>Balances below were entered manually.</span>
            <button type="button" className="text-blue-600 hover:underline" onClick={() => { const ids = eligible.map((e: any) => e.id); setAcctIds(ids); applyAccounts(ids, {}, personSel); }}>Choose accounts instead</button>
          </div>
        ) : (
          <>
            <div className="flex gap-3 text-[11px]">
              <button type="button" className="text-blue-600 hover:underline" onClick={() => { const ids = eligible.map((e: any) => e.id); setAcctIds(ids); applyAccounts(ids, acctAmts, personSel); }}>All</button>
              <button type="button" className="text-blue-600 hover:underline" onClick={() => { setAcctIds([]); applyAccounts([], acctAmts, personSel); }}>None</button>
              <button type="button" className="text-slate-500 hover:underline ml-auto" onClick={() => setAcctIds(null)}>Enter balances manually</button>
            </div>
            {eligible.length === 0 && <p className="text-xs text-amber-600">No registered or non-registered accounts for this person in Net Worth yet.</p>}
            <div className="space-y-1 max-h-64 overflow-y-auto">
              {eligible.map((e: any) => (
                <label key={e.id} className="flex items-center gap-2 text-sm bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 cursor-pointer">
                  <input type="checkbox" checked={acctIds.includes(e.id)} onChange={() => toggleAcct(e.id)} />
                  <span className="flex-1 truncate">{e.name} <span className="text-[11px] text-slate-400">· {e.category} · {String(e.owner ?? "primary")}{String(e.owner).toLowerCase() === "joint" ? " (50%)" : ""}</span></span>
                  <span className="flex items-center gap-1" onClick={(ev) => ev.preventDefault()}>
                    <span className="text-[11px] text-slate-400">$</span>
                    <input type="number" min="0" step="100" className="w-28 px-2 py-1 rounded-md border border-slate-200 text-xs font-mono text-right bg-white"
                      title="Amount used — edit to override the Net Worth value"
                      value={acctAmts[e.id] ?? Math.round(parseFloat(e.value || "0") * shareFor(e.owner, personSel))}
                      onChange={(ev) => setAcctAmt(e.id, ev.target.value)} />
                  </span>
                </label>
              ))}
            </div>
            <p className="text-[11px] text-slate-500">Selected: RRSP-type ${Number(f.rrspBalance || 0).toLocaleString("en-CA")} · TFSA ${Number(f.tfsaBalance || 0).toLocaleString("en-CA")} · Non-registered ${Number(f.nonRegBalance || 0).toLocaleString("en-CA")}</p>
          </>
        )}
      </div>

      {/* ── RRSP meltdown scenarios (built in the Meltdown tab) ─────────────────── */}
      {(() => {
        const mine = (meltSaved as any[]).filter((s: any) => s.person === personSel || s.person === "combined");
        const picked = mine.filter((s: any) => meltIds.includes(Number(s.id)));
        const seen = new Map<number, string>(); const clash: string[] = [];
        picked.forEach((s: any) => (s.allocations ?? []).forEach((a: any) => {
          if (seen.has(a.accountId)) clash.push(a.accountName || `account ${a.accountId}`); else seen.set(a.accountId, s.name);
        }));
        const toggleMelt = (id: number) => setMeltIds((cur) => cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]);
        return (
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3" data-testid="retirement-meltdown-picker">
            <div>
              <p className="text-sm font-semibold text-slate-800">RRSP meltdown scenarios</p>
              <p className="text-[11px] text-slate-500">Tick the saved meltdown scenarios this projection should use. Their yearly draws are applied from the account balances during retirement, and the extra after-tax cash is reinvested.</p>
            </div>
            {mine.length === 0 ? (
              <p className="text-xs text-slate-500">No saved meltdown scenarios for this person yet. Build one under Retirement → Meltdown and it will appear here.</p>
            ) : (
              <div className="space-y-1">
                {mine.map((s: any) => {
                  const total = (s.allocations ?? []).reduce((t: number, a: any) => t + Number(a.draw || 0), 0);
                  const names = (s.allocations ?? []).map((a: any) => a.accountName).filter(Boolean).join(", ");
                  const ages = (s.allocations ?? []).length ? `${Math.min(...s.allocations.map((a: any) => Number(a.startAge)))}–${Math.max(...s.allocations.map((a: any) => Number(a.endAge)))}` : "";
                  return (
                    <label key={s.id} className="flex items-center gap-2 text-sm bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 cursor-pointer" data-testid={`retirement-meltdown-${s.id}`}>
                      <input type="checkbox" checked={meltIds.includes(Number(s.id))} onChange={() => toggleMelt(Number(s.id))} />
                      <span className="flex-1 truncate">{s.name} <span className="text-[11px] text-slate-400">· {names || "no accounts"}</span></span>
                      <span className="text-[11px] text-slate-500 font-mono">${Math.round(total).toLocaleString("en-CA")}/yr{ages ? ` · ages ${ages}` : ""}</span>
                    </label>
                  );
                })}
              </div>
            )}
            {clash.length > 0 && <p className="text-xs text-amber-600">More than one ticked scenario draws from {Array.from(new Set(clash)).join(", ")}. Only the first ticked scenario is used for each account.</p>}
            {picked.length > 0 && <p className="text-[11px] text-slate-500">Applied when the projection is saved or recalculated: the year-by-year results, tax and balances include these draws. The quick summary cards above use the standard assumptions.</p>}
          </div>
        );
      })()}


      <Section title={t.netWorth.portfolio}>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs text-slate-500 mb-1">{t.retirement.rrspBalance}</label>
            <input
              type="number"
              value={f.rrspBalance}
              onChange={set("rrspBalance")}
              placeholder="0"
              className="fp-input"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">{t.retirement.tfsaBalance}</label>
            <input
              type="number"
              value={f.tfsaBalance}
              onChange={set("tfsaBalance")}
              placeholder="0"
              className="fp-input"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">
              {t.retirement.tfsaContribMade}
            </label>
            <input
              type="number"
              value={f.tfsaContributionsMade}
              onChange={set("tfsaContributionsMade")}
              placeholder="e.g. 45000"
              className="fp-input"
            />
            <p className="text-[10px] text-slate-400 mt-0.5">
              Total contributions ever made — excludes growth. Used to calculate available room.
            </p>
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">
              {t.retirement.nonRegBalance}
            </label>
            <input
              type="number"
              value={f.nonRegBalance}
              onChange={set("nonRegBalance")}
              placeholder="0"
              className="fp-input"
            />
          </div>
        </div>
      </Section>

      {/* ── Growth & Contributions (collapsible) ── */}
      <Section title={t.retirement.growthContrib}>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs text-slate-500 mb-1">
              {t.retirement.annualRrspContrib}
            </label>
            <input
              type="number"
              value={f.annualContribution}
              onChange={set("annualContribution")}
              placeholder="0"
              className="fp-input"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">
              {t.retirement.annualTfsaContrib}
            </label>
            <input
              type="number"
              value={f.annualTfsaContribution}
              onChange={set("annualTfsaContribution")}
              placeholder="7000"
              className="fp-input"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">
              {t.retirement.expectedReturn}
            </label>
            <input
              type="number"
              step="0.1"
              value={f.expectedReturn}
              onChange={set("expectedReturn")}
              className="fp-input"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">
              {t.retirement.inflationRate}
            </label>
            <input
              type="number"
              step="0.1"
              value={f.inflationRate}
              onChange={set("inflationRate")}
              className="fp-input"
            />
          </div>
        </div>
      </Section>

      {/* ── Government Benefits (collapsible) ── */}
      <Section title={t.retirement.govBenefits}>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-3">
            <div>
              <label className="block text-xs text-slate-500 mb-1">
                CPP monthly at 65 ($) <span className="text-slate-400">· 2026 max $1,364</span>
              </label>
              <input
                type="number"
                value={f.cppMonthly}
                onChange={set("cppMonthly")}
                className="fp-input"
              />
              {calc.cppMonthlyAdjusted !== +f.cppMonthly && (
                <p className="text-xs text-blue-500 mt-1">
                  Adjusted at age {f.cppStartAge}: ${calc.cppMonthlyAdjusted}/mo
                </p>
              )}
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1">
                {t.retirement.cppStartAge}
              </label>
              <select value={f.cppStartAge} onChange={set("cppStartAge")} className="fp-input">
                <option value={60}>60 — reduced 36%</option>
                <option value={61}>61 — reduced 30%</option>
                <option value={62}>62 — reduced 24%</option>
                <option value={63}>63 — reduced 18%</option>
                <option value={64}>64 — reduced 12%</option>
                <option value={65}>65 — standard (100%)</option>
                <option value={66}>66 — enhanced 8.4%</option>
                <option value={67}>67 — enhanced 16.8%</option>
                <option value={68}>68 — enhanced 25.2%</option>
                <option value={69}>69 — enhanced 33.6%</option>
                <option value={70}>70 — maximum +42%</option>
              </select>
            </div>
          </div>
          <div className="space-y-3">
            <div>
              <label className="block text-xs text-slate-500 mb-1">
                OAS monthly at 65 ($) <span className="text-slate-400">· 2026 max $713</span>
              </label>
              <input
                type="number"
                value={f.oasMonthly}
                onChange={set("oasMonthly")}
                className="fp-input"
              />
              {calc.oasMonthlyAdjusted !== +f.oasMonthly && (
                <p className="text-xs text-blue-500 mt-1">
                  Adjusted at age {f.oasStartAge}: ${calc.oasMonthlyAdjusted}/mo
                </p>
              )}
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1">
                {t.retirement.oasStartAge}
              </label>
              <select value={f.oasStartAge} onChange={set("oasStartAge")} className="fp-input">
                <option value={65}>65 — standard (100%)</option>
                <option value={66}>66 — enhanced 7.2%</option>
                <option value={67}>67 — enhanced 14.4%</option>
                <option value={68}>68 — enhanced 21.6%</option>
                <option value={69}>69 — enhanced 28.8%</option>
                <option value={70}>70 — maximum +36%</option>
              </select>
            </div>
          </div>
        </div>
      </Section>

      {/* ── Insights ── */}
      {calc.rrspAtRrif > 0 && +f.retirementAge < 71 && (
        <div className="bg-blue-50 border border-blue-100 rounded-2xl p-5 text-sm text-blue-700">
          RRIF conversion at age 71 · RRSP grows to {fmt(calc.rrspAtRrif)} by age {Math.max(71, Number(f.currentAge) || 0, Number(f.retirementAge) || 0)} · First year
          minimum withdrawal: {fmt(calc.rrifMinYear71)}/yr ({calc.rrspAtRrif > 0 ? ((calc.rrifMinYear71 / calc.rrspAtRrif) * 100).toFixed(2) : "0.00"}%)
        </div>
      )}

      {(calc.rrifBalAtRet > 0 || calc.usBalAtRet > 0) && (
        <div className="bg-amber-50 border border-amber-100 rounded-2xl p-5 text-sm text-amber-800 space-y-1">
          {calc.rrifBalAtRet > 0 && (
            <p>RRIF/LIF accounts always pay the CRA minimum, regardless of age. Projected balance at retirement {fmt(calc.rrifBalAtRet)} · first-year minimum {fmt(calc.rrifMinAtRet)}/yr.</p>
          )}
          {calc.usBalAtRet > 0 && (
            <p>US 401(k)/IRA balances are modelled with IRS required minimum distributions starting at age {calc.rmdStart}, not RRIF rules. Projected balance at retirement {fmt(calc.usBalAtRet)} · first-year RMD about {fmt(calc.usRmdFirst)}/yr. Amounts are as stored in Net Worth (CAD).</p>
          )}
        </div>
      )}

      {/* ── Notes ── */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 transition-all duration-200 hover:shadow-sm">
        <p className="text-sm font-medium text-slate-600 mb-2">{t.common.notes}</p>
        <textarea
          value={f.notes}
          onChange={set("notes")}
          rows={3}
          placeholder="Advisor notes, assumptions, follow-up items…"
          className="w-full border border-slate-200 rounded-lg p-3 text-sm focus:ring-2 focus:ring-blue-400 outline-none transition resize-none"
        />
      </div>

      {/* ── Actions ── */}
      <div className="flex justify-end gap-3 pb-6">
        {onCancel && (
          <button
            onClick={onCancel}
            className="px-5 py-2 text-sm border border-slate-200 rounded-lg text-slate-600 hover:bg-slate-50 transition"
          >
            Cancel
          </button>
        )}
        <button
          onClick={() => saveMut.mutate()}
          disabled={saveMut.isPending}
          className="px-5 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 transition-colors font-medium"
        >
          {saveMut.isPending
            ? t.common.savingEllipsis
            : projection?.id
              ? t.retirement.updateProjection
              : `Save projection`}
        </button>
      </div>

      {saveMut.isError && (
        <p className="text-xs text-red-500 mt-3 text-right">{(saveMut.error as Error).message}</p>
      )}
    </div>
  );
}

// ── Retirement Projections Tab ─────────────────────────────────────────────────
// Drop-in replacement for the existing retirement tab.
// Usage: <RetirementTab clientId={clientId} />

export function RetirementTab({
  clientId,
  clientName,
  person: personProp,
  t = translations.en,
}: {
  clientId: number;
  clientName?: string;
  person?: string;
  t?: T;
}) {
  const qc = useQueryClient();
  const view = (personProp ?? "primary") as "primary" | "spouse" | "combined";
  const [adding, setAdding] = useState(false);
  const [addFor, setAddFor] = useState<"primary" | "spouse">("primary");
  const startAdd = (who: "primary" | "spouse") => { setAddFor(who); setAdding(true); };
  const defaultWho: "primary" | "spouse" = view === "spouse" ? "spouse" : "primary";
  const [editing, setEditing] = useState<RetirementProjection | null>(null);
  // Switching Primary / Spouse / Combined at the top closes any open projection form so the view follows the tab
  useEffect(() => { setAdding(false); setEditing(null); }, [view]);
  const [checkupLoading, setCheckupLoading] = useState(false);
  const [checkupError, setCheckupError] = useState<string | null>(null);

  const runCheckup = async (projId?: number) => {
    setCheckupLoading(true);
    setCheckupError(null);
    try {
      const token = localStorage.getItem("fp_token") ?? "";
      const res = await fetch(`/api/crm/reports/${clientId}/retirement${projId ? `?projectionId=${projId}` : view === "spouse" ? "?person=spouse" : ""}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error(`Report error: ${res.status}`);
      const html = await res.text();
      const win = window.open("", "_blank");
      if (win) {
        win.document.write(html);
        win.document.close();
      } else setCheckupError("Pop-up blocked — please allow pop-ups for this site");
    } catch (e: any) {
      setCheckupError(e.message ?? t.retirement.checkupFailed);
    } finally {
      setCheckupLoading(false);
    }
  };

  // Fetch all projections for this client
  const { data: allProjections = [], isLoading } = useQuery<RetirementProjection[]>({
    queryKey: [`/api/crm/clients/${clientId}/retirement`, view],
    queryFn: () => apiFetch(`/api/crm/clients/${clientId}/retirement`),
    enabled: !!clientId && clientId > 0,
  });

  // ── Engine data: auto-run for all projections on load ─────────────────────
  const [engineData, setEngineData] = React.useState<Record<number, any>>({});
  const [engineRunning, setEngineRunning] = React.useState<Set<number>>(new Set());

  React.useEffect(() => {
    if (!allProjections.length) return;
    const token = localStorage.getItem("authToken") || localStorage.getItem("fp_token") || "";
    const headers: HeadersInit = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };
    allProjections.forEach((p) => {
      if (!p.id || engineData[p.id] || engineRunning.has(p.id!)) return;
      setEngineRunning((prev) => new Set(prev).add(p.id!));
      fetch(`/api/crm/clients/${clientId}/retirement/${p.id}/project`, {
        method: "POST",
        headers,
        credentials: "include",
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data) setEngineData((prev) => ({ ...prev, [p.id!]: data }));
        })
        .catch(() => {})
        .finally(() =>
          setEngineRunning((prev) => {
            const s = new Set(prev);
            s.delete(p.id!);
            return s;
          })
        );
    });
  }, [allProjections, clientId]); // eslint-disable-line

  const primaryProjections = allProjections.filter((p) => (p.person ?? "primary") === "primary");
  const spouseProjections = allProjections.filter((p) => p.person === "spouse");

  // Fetch supporting data for seeding new projections
  const { data: clientData } = useQuery<any>({
    queryKey: [`/api/crm/clients/${clientId}`],
    queryFn: () => apiFetch(`/api/crm/clients/${clientId}`),
    enabled: !!clientId && clientId > 0,
  });
  const { data: nwEntries = [] } = useQuery<any[]>({
    queryKey: [`/api/crm/clients/${clientId}/net-worth`],
    queryFn: () => apiFetch(`/api/crm/clients/${clientId}/net-worth`),
    enabled: !!clientId && clientId > 0,
  });
  const { data: pensions = [] } = useQuery<any[]>({
    queryKey: [`/api/crm/clients/${clientId}/pensions`],
    queryFn: () => apiFetch(`/api/crm/clients/${clientId}/pensions`),
    enabled: !!clientId && clientId > 0,
  });

  const hasSpouse = !!clientData?.spouseFirstName;

  // Build seeded defaults for primary or spouse — pulled from the client profile, Net Worth accounts and Pensions
  const buildSeeds = (person: "primary" | "spouse") => {
    if (!clientData) return { person };
    const isP = person === "primary";
    const RRSP_CATS = ["RRSP", "LIRA", "RRIF", "LIF", "401(k)", "403(b)", "Traditional IRA", "SEP / SIMPLE IRA"];
    const TFSA_CATS = ["TFSA", "Roth IRA", "Roth 401(k)"];
    const NONREG_CATS = ["Non-Registered", "Brokerage (Taxable)"];
    // A person's accounts = what they own outright + half of anything held jointly.
    const share = (owner: any) => {
      const o = String(owner ?? "primary").toLowerCase();
      return o === person ? 1 : o === "joint" ? 0.5 : 0;
    };
    const sumCats = (cats: string[]) =>
      nwEntries
        .filter((e: any) => e.type !== "liability" && cats.includes(e.category))
        .reduce((s: number, e: any) => s + parseFloat(e.value || "0") * share(e.owner), 0);
    // Monthly contributions entered on the Net Worth accounts, as an annual figure.
    const contribCats = (cats: string[]) =>
      nwEntries
        .filter((e: any) => e.type !== "liability" && cats.includes(e.category))
        .reduce((s: number, e: any) => s + parseFloat(e.metadata?.monthlyContribution || "0") * 12 * share(e.owner), 0);
        const rrifSeed = sumCats(["RRIF", "LIF"]);
    const usSeed = sumCats(["401(k)", "403(b)", "Traditional IRA", "SEP / SIMPLE IRA"]);
    const rrsp = sumCats(RRSP_CATS), tfsa = sumCats(TFSA_CATS), nonReg = sumCats(NONREG_CATS);
    const rrspC = contribCats(RRSP_CATS), tfsaC = contribCats(TFSA_CATS);
    // Pension income from this person's own plans
    
    const pf = pensionFor(pensions, person, clientData);
    const pensionIncome = pf.income;
    const dobRaw = isP ? clientData.dateOfBirth : clientData.spouseDateOfBirth;
    const dob = dobRaw ? new Date(dobRaw) : null;
    return {
      person,
      currentAge: dob ? new Date().getFullYear() - dob.getFullYear() : undefined,
      retirementAge: (isP ? clientData.retirementAge : clientData.spouseRetirementAge) ?? undefined,
      desiredRetirementIncome: (isP ? clientData.desiredRetirementIncome : clientData.spouseDesiredRetirementIncome) ?? undefined,
            rrspBalance: rrsp > 0 ? String(Math.round(rrsp)) : undefined,
      rrifBalance: rrifSeed > 0 ? String(Math.round(rrifSeed)) : undefined,
      usPretaxBalance: usSeed > 0 ? String(Math.round(usSeed)) : undefined,
      tfsaBalance: tfsa > 0 ? String(Math.round(tfsa)) : undefined,
      nonRegBalance: nonReg > 0 ? String(Math.round(nonReg)) : undefined,
      annualContribution: rrspC > 0 ? String(Math.round(rrspC)) : undefined,
      annualTfsaContribution: tfsaC > 0 ? String(Math.round(tfsaC)) : undefined,
      pensionIncome: pensionIncome > 0 ? String(Math.round(pensionIncome)) : undefined,
      pensionStartAge: pf.startAge ?? undefined,
      pensionIndexed: pf.indexed,
    };
  };

  const deleteMut = useMutation({
    mutationFn: (id: number) =>
      apiFetch(`/api/crm/retirement-projections/${id}`, { method: "DELETE" }),
    onSuccess: () =>
      qc.invalidateQueries({ queryKey: [`/api/crm/clients/${clientId}/retirement`] }),
  });

  if (adding || editing) {
    const person = editing
      ? ((editing.person as "primary" | "spouse") ?? "primary")
      : addFor;
    return (
      <RetirementProjectionForm
        t={t}
        clientId={clientId}
        clientName={
          person === "spouse" ? (clientData?.spouseFirstName ?? t.common.spouse) : clientName
        }
        projection={editing ?? (buildSeeds(person) as any)}
        onSaved={() => {
          setAdding(false);
          setEditing(null);
        }}
        onCancel={() => {
          setAdding(false);
          setEditing(null);
        }}
      />
    );
  }

  // ── Combined view calculation ────────────────────────────────────────────────
  const nameOf = (who: "primary" | "spouse") =>
    who === "spouse" ? (clientData?.spouseFirstName ?? t.common.spouse) : (clientName ?? t.common.primary);
  const combinedCalc = (() => {
    const p = primaryProjections[0];
    const s = spouseProjections[0];
    if (!p && !s) return null;
    // Prefer engine results; fall back to stored values
    const pEng = p?.id ? engineData[p.id]?.summary : null;
    const sEng = s?.id ? engineData[s.id]?.summary : null;
    const totalPortfolio =
      (pEng?.portfolioAtRetirement ?? Number(p?.projectedBalance ?? 0)) +
      (sEng?.portfolioAtRetirement ?? Number(s?.projectedBalance ?? 0));
    const totalDesired =
      Number(p?.desiredRetirementIncome ?? 0) + Number(s?.desiredRetirementIncome ?? 0);
    const totalSurplus =
      (pEng?.annualSurplusAtRetirement ?? Number(p?.shortfallSurplus ?? 0)) +
      (sEng?.annualSurplusAtRetirement ?? Number(s?.shortfallSurplus ?? 0));
    const avgSuccess =
      ((pEng?.fundingRateAtRetirement ?? Number(p?.successRate ?? 0)) +
        (sEng?.fundingRateAtRetirement ?? Number(s?.successRate ?? 0))) /
      (p && s ? 2 : 1);
    const mk = (who: "primary" | "spouse", proj: any, eng: any) => ({
      who,
      name: nameOf(who),
      portfolio: eng?.portfolioAtRetirement ?? Number(proj?.projectedBalance ?? 0),
      desired: Number(proj?.desiredRetirementIncome ?? 0),
      surplus: eng?.annualSurplusAtRetirement ?? Number(proj?.shortfallSurplus ?? 0),
    });
    const rows = [p ? mk("primary", p, pEng) : null, s ? mk("spouse", s, sEng) : null].filter(Boolean) as ReturnType<typeof mk>[];
    return { totalPortfolio, totalDesired, totalSurplus, avgSuccess, rows };
  })();

  const activeProjections =
    view === "primary"
      ? primaryProjections
      : view === "spouse"
        ? spouseProjections
        : [...primaryProjections, ...spouseProjections];

  const firstOfPerson = new Set<number>(
    [primaryProjections[0]?.id, spouseProjections[0]?.id].filter((x): x is number => typeof x === "number")
  );
  return (
    <div>
      {/* Header */}
      <div className="flex items-center justify-between mb-5">
        <h3 className="text-lg font-semibold text-gray-900">
          {t.retirement.retirementProjections}
        </h3>
        <div className="flex gap-2 items-center">
          {checkupError && <span className="text-xs text-red-500">{checkupError}</span>}
          <button
            onClick={() => runCheckup()}
            disabled={checkupLoading}
            className="px-4 py-2 text-sm border border-gray-200 rounded-lg text-gray-700 hover:bg-gray-50 transition-colors disabled:opacity-50"
          >
            {checkupLoading ? t.common.saving : t.retirement.retirementCheckup}
          </button>
          {view === "combined" && hasSpouse && (
<button onClick={() => startAdd("spouse")} className="px-4 py-2 text-sm border border-blue-200 text-blue-700 rounded-lg hover:bg-blue-50 transition-colors font-medium">
+ {clientData?.spouseFirstName ?? t.common.spouse}
</button>
)}
          <button
            onClick={() => startAdd(defaultWho)}
            className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors font-medium"
          >
            {view === "combined" && hasSpouse ? `+ ${clientName ?? t.common.primary}` : t.retirement.addProjection}
          </button>
        </div>
      </div>

      {/* Loading / empty */}
      {isLoading && <p className="text-sm text-gray-400 py-8 text-center">{t.common.loading}</p>}
      {!isLoading && activeProjections.length === 0 && (
        <div className="border border-dashed border-gray-200 rounded-xl py-12 text-center">
          <p className="text-gray-400 text-sm mb-3">{t.retirement.noProjectionsYet}</p>
          <button onClick={() => startAdd(defaultWho)} className="text-sm text-blue-600 hover:underline">
            {t.retirement.createFirstProjection}
          </button>
        </div>
      )}

      {/* Projection cards */}
      <div className="space-y-4">
        {activeProjections.map((proj) => {
          const isPerson = (proj.person ?? "primary") as "primary" | "spouse";
          const personName =
            isPerson === "spouse"
              ? (clientData?.spouseFirstName ?? t.common.spouse)
              : (clientName ?? t.common.primary);

          // Income phase calculations
          const desiredIncome = Number(proj.desiredRetirementIncome ?? 0);
          const pensionIncome = Number(proj.pensionIncome ?? 0);
          const cppMonthly = Number(proj.cppMonthly ?? 0);
          const oasMonthly = Number(proj.oasMonthly ?? 0);
          const cppStartAge = Number(proj.cppStartAge ?? 65);
          const oasStartAge = Number(proj.oasStartAge ?? 65);
          const retirementAge = Number(proj.retirementAge ?? 65);

          // CPP deferral bonus: +0.7% per month deferred past 60 (approx 8.4%/yr)
          const cppDeferralYears = Math.max(0, cppStartAge - 65);
          const cppAdjusted = cppMonthly * (1 + cppDeferralYears * 0.084);

          // OAS deferral bonus: +0.6% per month deferred past 65
          const oasDeferralYears = Math.max(0, oasStartAge - 65);
          const oasAdjusted = oasMonthly * (1 + oasDeferralYears * 0.072);

          // Phase 1: Retirement → CPP start (pension only, portfolio fills gap)
          const phase1GuaranteedAnnual = pensionIncome;
          const phase1PortfolioNeeded = Math.max(0, desiredIncome - phase1GuaranteedAnnual);

          // Phase 2: CPP start → OAS start
          const phase2GuaranteedAnnual = pensionIncome + cppAdjusted * 12;
          const phase2PortfolioNeeded = Math.max(0, desiredIncome - phase2GuaranteedAnnual);

          // Phase 3: OAS start onward
          const phase3GuaranteedAnnual = pensionIncome + cppAdjusted * 12 + oasAdjusted * 12;
          const phase3PortfolioNeeded = Math.max(0, desiredIncome - phase3GuaranteedAnnual);

          // Prefer engine-computed values when available
          const eng = proj.id ? engineData[proj.id] : null;
          const engSummary = eng?.summary;
          const isEngineRunning = proj.id ? engineRunning.has(proj.id) : false;
          const projectedBalance =
            engSummary?.portfolioAtRetirement ?? Number(proj.projectedBalance ?? 0);
          const funded =
            engSummary?.fundingRateAtRetirement ?? (proj.successRate ? +proj.successRate : null);
          const surplus =
            engSummary?.annualSurplusAtRetirement ?? Number(proj.shortfallSurplus ?? 0);
          const estateValue = engSummary?.estateValueAtDeath ?? 0;
          const guaranteedIncome = engSummary?.guaranteedIncomeAtRet ?? 0;
          const rrifMin = engSummary?.rrifMinYear1 ?? 0;
          const lifetimeTax = engSummary?.lifetimeTaxPaid ?? 0;
          const hasEngineData = !!engSummary;
          const barColor =
            funded === null
              ? "#9ca3af"
              : funded >= 90
                ? "#16a34a"
                : funded >= 70
                  ? "#d97706"
                  : "#dc2626";

          return (
            <React.Fragment key={proj.id}>
            {view === "combined" && proj.id != null && firstOfPerson.has(proj.id) && (
              <h4
                className="text-sm font-bold text-gray-700 pt-2"
                data-testid={`heading-person-${isPerson}`}
              >
                {personName}
              </h4>
            )}
            <div
              className="border border-gray-200 rounded-xl overflow-hidden hover:border-gray-300 transition-colors"
              data-testid={`projection-card-${proj.id}`}
            >
              {/* Card header */}
              <div className="flex items-center justify-between px-4 py-3 bg-gray-50 border-b border-gray-100">
                <div className="flex items-center gap-2">
                  <h4 className="font-semibold text-gray-900 text-sm">
                    {proj.label || personName}
                  </h4>
                  <span
                    className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${
                      isPerson === "spouse"
                        ? "bg-purple-100 text-purple-700"
                        : "bg-blue-100 text-blue-700"
                    }`}
                  >
                    {isPerson === "spouse" ? t.common.spouse : t.common.primary}
                  </span>
                  <span className="text-xs text-gray-400">
                    Age {proj.currentAge} → {proj.retirementAge} · to age {proj.lifeExpectancy}
                  </span>
                  {isEngineRunning && (
                    <span className="text-[10px] text-gray-400 animate-pulse">
                      {t.common.calculating}
                    </span>
                  )}
                  {hasEngineData && !isEngineRunning && (
                    <span className="text-[10px] px-1.5 py-0.5 bg-emerald-100 text-emerald-700 rounded font-semibold">
                      Engine ✓
                    </span>
                  )}
                </div>
                <div className="flex gap-1.5">
                  <button onClick={() => proj.id && runCheckup(proj.id)} disabled={checkupLoading} className="text-xs px-2.5 py-1 border border-blue-200 rounded-lg text-blue-700 hover:bg-blue-50 disabled:opacity-50">Checkup</button>
                  <button
                    onClick={() => setEditing(proj)}
                    className="text-xs px-2.5 py-1 border border-gray-200 rounded-lg text-gray-600 hover:bg-gray-100"
                  >
                    Edit
                  </button>
                  <button
                    onClick={() =>
                      proj.id && confirm(t.retirement.deleteProjection) && deleteMut.mutate(proj.id)
                    }
                    className="text-xs px-2.5 py-1 border border-red-100 rounded-lg text-red-500 hover:bg-red-50"
                  >
                    {t.common.delete}
                  </button>
                </div>
              </div>

              <div className="p-4 space-y-4">
                {/* Top KPIs */}
                <div className="grid grid-cols-3 gap-3">
                  <div className="bg-gray-50 rounded-lg px-3 py-2.5">
                    <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide mb-1">
                      {t.retirement.projectedPortfolio}
                    </p>
                    <p className="text-base font-bold text-gray-900">
                      ${Math.round(projectedBalance).toLocaleString()}
                    </p>
                    <p className="text-[10px] text-gray-400">at retirement age {retirementAge}</p>
                  </div>
                  <div className="bg-gray-50 rounded-lg px-3 py-2.5">
                    <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide mb-1">
                      {t.retirement.desiredIncome}
                    </p>
                    <p className="text-base font-bold text-gray-900">
                      ${Math.round(desiredIncome).toLocaleString()}/yr
                    </p>
                    <p className="text-[10px] text-gray-400">
                      ${Math.round(desiredIncome / 12).toLocaleString()}/mo target
                    </p>
                  </div>
                  <div
                    className={`rounded-lg px-3 py-2.5 ${surplus >= 0 ? "bg-green-50" : "bg-red-50"}`}
                  >
                    <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide mb-1">
                      {surplus >= 0
                        ? t.retirement.annualSurplusAtRet
                        : t.retirement.annualShortfall}
                    </p>
                    <p
                      className={`text-base font-bold ${surplus >= 0 ? "text-green-700" : "text-red-700"}`}
                    >
                      ${Math.abs(Math.round(surplus)).toLocaleString()}/yr
                    </p>
                    <p className="text-[10px] text-gray-400">at retirement</p>
                  </div>
                </div>

                {/* Income phases */}
                <div>
                  <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-2">
                    {t.retirement.incomeByPhase}
                  </p>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      {
                        label: `At Retirement (age ${retirementAge})`,
                        guaranteed: phase1GuaranteedAnnual,
                        portfolio: phase1PortfolioNeeded,
                        sources:
                          pensionIncome > 0
                            ? `Pension: $${Math.round(pensionIncome / 12).toLocaleString()}/mo`
                            : t.retirement.noPension,
                        note:
                          cppStartAge > retirementAge
                            ? `CPP starts age ${cppStartAge}`
                            : t.retirement.cppIncluded,
                        color: "border-[#0c1e3a]/20 bg-[#0c1e3a]/3",
                      },
                      {
                        label: `CPP Starts (age ${cppStartAge})`,
                        guaranteed: phase2GuaranteedAnnual,
                        portfolio: phase2PortfolioNeeded,
                        sources: `CPP: $${Math.round(cppAdjusted).toLocaleString()}/mo${cppDeferralYears > 0 ? ` (+${(cppDeferralYears * 8.4).toFixed(0)}% deferral)` : ""}`,
                        note:
                          oasStartAge > cppStartAge
                            ? `OAS starts age ${oasStartAge}`
                            : t.retirement.oasIncluded,
                        color: "border-blue-200 bg-blue-50/50",
                      },
                      {
                        label: `OAS Starts (age ${oasStartAge})`,
                        guaranteed: phase3GuaranteedAnnual,
                        portfolio: phase3PortfolioNeeded,
                        sources: `OAS: $${Math.round(oasAdjusted).toLocaleString()}/mo${oasDeferralYears > 0 ? ` (+${(oasDeferralYears * 7.2).toFixed(0)}% deferral)` : ""}`,
                        note:
                          phase3PortfolioNeeded <= 0
                            ? t.retirement.fullyCovered
                            : `Portfolio covers gap`,
                        color:
                          phase3PortfolioNeeded <= 0
                            ? "border-green-200 bg-green-50/50"
                            : "border-amber-200 bg-amber-50/50",
                      },
                    ].map((phase, i) => (
                      <div key={i} className={`rounded-lg border p-2.5 ${phase.color}`}>
                        <p className="text-[9px] font-bold text-gray-500 uppercase tracking-wide mb-1.5">
                          {phase.label}
                        </p>
                        <p className="text-sm font-bold text-gray-900">
                          ${Math.round(phase.guaranteed / 12).toLocaleString()}
                          <span className="text-[10px] font-normal text-gray-400">
                            /mo guaranteed
                          </span>
                        </p>
                        {phase.portfolio > 0 && (
                          <p className="text-xs text-amber-700 mt-0.5">
                            +${Math.round(phase.portfolio / 12).toLocaleString()}/mo from portfolio
                          </p>
                        )}
                        <p className="text-[10px] text-gray-500 mt-1.5 border-t border-white/50 pt-1">
                          {phase.sources}
                        </p>
                        <p
                          className={`text-[10px] mt-0.5 ${phase.portfolio <= 0 ? "text-green-600 font-semibold" : "text-gray-400"}`}
                        >
                          {phase.note}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Success rate bar */}
                {funded !== null && (
                  <div>
                    <div className="flex justify-between items-center mb-1">
                      <span className="text-xs text-gray-500">
                        Plan funding rate — probability income goal is met through age{" "}
                        {proj.lifeExpectancy}
                      </span>
                      <span className="text-xs font-semibold" style={{ color: barColor }}>
                        {funded}%
                      </span>
                    </div>
                    <div className="h-1.5 bg-gray-100 rounded-full overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all"
                        style={{ width: `${Math.min(funded, 100)}%`, backgroundColor: barColor }}
                      />
                    </div>
                    <p className="text-[10px] text-gray-400 mt-1">
                      {funded >= 90
                        ? t.retirement.strongPlan
                        : funded >= 70
                          ? t.retirement.moderatePlan
                          : t.retirement.atRiskPlan}
                    </p>
                  </div>
                )}

                {/* Engine metrics — only shown when engine has run */}
                {hasEngineData && (
                  <div className="border-t border-gray-100 pt-3 mt-1">
                    <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-2">
                      Canadian Engine Results
                    </p>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {[
                        {
                          label: t.retirement.estateAtLife,
                          value:
                            estateValue > 0
                              ? "$" + Math.round(estateValue / 1000).toLocaleString() + "K"
                              : "—",
                          sub: t.retirement.ageLabel + (proj.lifeExpectancy ?? 90),
                          color: estateValue > 0 ? "#16a34a" : "#dc2626",
                        },
                        {
                          label: t.retirement.guaranteedIncome2,
                          value:
                            guaranteedIncome > 0
                              ? "$" + Math.round(guaranteedIncome).toLocaleString() + "/yr"
                              : "—",
                          sub: t.retirement.cppOasPension,
                          color: "#0c1e3a",
                        },
                        {
                          label: t.scenarioComparison.rrifMinAt71,
                          value:
                            rrifMin > 0
                              ? "$" + Math.round(rrifMin).toLocaleString() + "/yr"
                              : "N/A",
                          sub: t.retirement.mandatoryWithdrawal,
                          color: rrifMin > 0 ? "#d97706" : "#9ca3af",
                        },
                        {
                          label: t.retirement.lifetimeTaxLabel,
                          value:
                            lifetimeTax > 0
                              ? "$" + Math.round(lifetimeTax / 1000).toLocaleString() + "K"
                              : "—",
                          sub: t.retirement.retirementPeriod,
                          color: "#64748b",
                        },
                      ].map((m, i) => (
                        <div key={i} className="bg-slate-50 rounded-lg px-2.5 py-2">
                          <p className="text-[10px] text-gray-400 mb-0.5">{m.label}</p>
                          <p className="text-xs font-bold" style={{ color: m.color }}>
                            {m.value}
                          </p>
                          <p className="text-[10px] text-gray-400">{m.sub}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
            </React.Fragment>
          );
        })}
      </div>

      {/* Combined summary */}
      {view === "combined" && combinedCalc && (
        <div className="border border-blue-200 bg-blue-50 rounded-xl p-5 mt-6" data-testid="combined-summary">
          <p className="text-xs font-semibold tracking-widest text-blue-600 uppercase mb-3">
            {t.retirement.householdCombined}
          </p>
          <div className="grid grid-cols-4 gap-3">
            {[
              {
                label: t.retirement.combinedPortfolio,
                value: "$" + Math.round(combinedCalc.totalPortfolio).toLocaleString(),
              },
              {
                label: t.retirement.combinedDesired,
                value: "$" + Math.round(combinedCalc.totalDesired).toLocaleString() + "/yr",
              },
              {
                label:
                  combinedCalc.totalSurplus >= 0
                    ? t.retirement.combinedSurplusNote
                    : t.retirement.combinedShortfall,
                value:
                  "$" + Math.abs(Math.round(combinedCalc.totalSurplus)).toLocaleString() + "/yr",
                color: combinedCalc.totalSurplus >= 0 ? "#16a34a" : "#dc2626",
              },
              {
                label: t.retirement.avgFundingRate,
                value: Math.round(combinedCalc.avgSuccess) + "%",
              },
            ].map((m, i) => (
              <div key={i} className="bg-white rounded-lg px-3 py-2.5">
                <p className="text-xs text-gray-500 mb-0.5">{m.label}</p>
                <p
                  className="text-sm font-semibold"
                  style={{ color: (m as any).color ?? "#111827" }}
                >
                  {m.value}
                </p>
              </div>
            ))}
          </div>
          <table className="w-full text-xs mt-4 bg-white rounded-lg overflow-hidden" data-testid="table-combined-breakdown">
            <thead>
              <tr className="text-gray-400 text-left border-b border-gray-100">
                <th className="px-3 py-2 font-semibold"></th>
                <th className="px-3 py-2 font-semibold text-right">{t.retirement.combinedPortfolio}</th>
                <th className="px-3 py-2 font-semibold text-right">{t.retirement.combinedDesired}</th>
                <th className="px-3 py-2 font-semibold text-right">Surplus / shortfall</th>
              </tr>
            </thead>
            <tbody>
              {combinedCalc.rows.map((r) => (
                <tr key={r.who} className="border-b border-gray-50" data-testid={`row-combined-${r.who}`}>
                  <td className="px-3 py-2 font-medium text-gray-700">{r.name}</td>
                  <td className="px-3 py-2 text-right">${Math.round(r.portfolio).toLocaleString()}</td>
                  <td className="px-3 py-2 text-right">${Math.round(r.desired).toLocaleString()}/yr</td>
                  <td className="px-3 py-2 text-right" style={{ color: r.surplus >= 0 ? "#16a34a" : "#dc2626" }}>
                    {r.surplus >= 0 ? "+" : "-"}${Math.abs(Math.round(r.surplus)).toLocaleString()}/yr
                  </td>
                </tr>
              ))}
              <tr className="font-semibold bg-blue-50/50" data-testid="row-combined-total">
                <td className="px-3 py-2 text-gray-900">{t.retirement.householdCombined}</td>
                <td className="px-3 py-2 text-right">${Math.round(combinedCalc.totalPortfolio).toLocaleString()}</td>
                <td className="px-3 py-2 text-right">${Math.round(combinedCalc.totalDesired).toLocaleString()}/yr</td>
                <td className="px-3 py-2 text-right" style={{ color: combinedCalc.totalSurplus >= 0 ? "#16a34a" : "#dc2626" }}>
                  {combinedCalc.totalSurplus >= 0 ? "+" : "-"}${Math.abs(Math.round(combinedCalc.totalSurplus)).toLocaleString()}/yr
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      )}

    </div>
  );
}
export default RetirementProjectionForm;
