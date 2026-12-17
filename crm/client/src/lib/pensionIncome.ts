/**
 * pensionIncome.ts — annual pension income a person can expect in retirement, from their Pensions-tab plans.
 * Same rules as the Pensions tab: DB = accrual × years × best-average earnings; DC / Group RRSP / DPSP = 4% of the
 * projected balance at retirement; life annuity = the payment. Used to seed and refresh retirement projections.
 */
import { planFutureValue } from "../pages/pensionFV";

export interface PensionSummary {
  income: number;            // $/yr at the pension start age
  startAge: number | null;   // earliest age an income-producing plan starts paying
  indexed: boolean;          // any plan that pays an indexed (CPI / partial / fixed) pension
  plans: number;             // how many plans contributed income
}

export function planAnnualIncome(p: any, client?: any): number {
  switch (p?.pensionType) {
    case "dbpp": {
      let rate = Number(p.accrualRate || 0);
      if (rate > 0.1) rate = rate / 100;                 // entered as a percent (2 = 2%)
      const years = Number(p.projectedYearsAtRetirement || p.yearsOfService || 0);
      return Math.round(rate * years * Number(p.bestAverageEarnings || 0));
    }
    case "dcpp": case "group_rrsp": case "dpsp": {
      const fv = planFutureValue(p, client);
      return Math.round((fv ? fv.fv : Number(p.currentBalance || 0)) * 0.04);
    }
    case "life_annuity": {
      const pay = Number(p.currentBalance || 0);
      return Math.round(p.indexingType === "annual" ? pay : pay * 12);
    }
    default: return 0;                                   // no_pension (investment plan) etc.
  }
}

export function pensionFor(plans: any[] | undefined, person: "primary" | "spouse", client?: any): PensionSummary {
  const mine = (plans ?? []).filter((p: any) => String(p.subscriberOwner ?? "primary").toLowerCase() === person);
  let income = 0, count = 0, startAge: number | null = null, indexed = false;
  for (const p of mine) {
    const v = planAnnualIncome(p, client);
    if (v <= 0) continue;
    income += v; count++;
    const a = Number(p.retirementAge || 0);
    if (a > 0) startAge = startAge == null ? a : Math.min(startAge, a);
    if ((p.pensionType === "dbpp" || p.pensionType === "life_annuity") && ["cpi", "partial", "fixed"].includes(String(p.indexingType ?? ""))) indexed = true;
  }
  return { income, startAge, indexed, plans: count };
}
