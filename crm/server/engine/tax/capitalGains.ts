import { calculateCombinedTax } from "../reference/taxBrackets";
import { getBenefitRate } from "../reference/loader";
import { resolveProvinceCode } from "../retirement/provinceMap";
import type {
  CapitalGainsPosition,
  CapitalGainsAnalysis,
  CapitalGainsScenario,
  IncomeSplittingAnalysis,
} from "./types";
import type { TaxYearProjection } from "./types";

// 2024: Flat 50% inclusion rate (dual-rate proposal scrapped)
const INCLUSION_RATE = 0.5;

// ── Capital Gains Analysis ────────────────────────────────────────────────────

export function analyzeCapitalGains(
  positions: CapitalGainsPosition[],
  currentIncome: number,
  province: string,
  projectedYears?: TaxYearProjection[],
): CapitalGainsAnalysis {
  const provinceCode = resolveProvinceCode(province);
  const bpa = getBenefitRate("bpa_federal");

  const gains = positions.filter((p) => !p.isLoss);
  const losses = positions.filter((p) => p.isLoss);

  const totalUnrealizedGain = gains.reduce((s, p) => s + p.unrealizedGain, 0);
  const totalUnrealizedLoss = Math.abs(
    losses.reduce((s, p) => s + p.unrealizedGain, 0),
  );
  const netUnrealized = totalUnrealizedGain - totalUnrealizedLoss;

  // Build scenarios
  const scenarios: CapitalGainsScenario[] = [];

  const buildScenario = (
    label: string,
    amount: number,
  ): CapitalGainsScenario => {
    const netAmount = Math.max(0, amount - totalUnrealizedLoss); // offset losses
    const inclusionRate = INCLUSION_RATE; // Flat 50% - 2/3 increase cancelled
    const taxableGain = netAmount * inclusionRate;
    const incomeWithGain = currentIncome + taxableGain;
    const taxWithGain = calculateCombinedTax(
      incomeWithGain,
      provinceCode,
      bpa,
    ).totalTax;
    const taxWithout = calculateCombinedTax(
      currentIncome,
      provinceCode,
      bpa,
    ).totalTax;
    const estimatedTax = Math.max(0, taxWithGain - taxWithout);
    return {
      label,
      amountRealized: amount,
      taxableGain,
      inclusionRate,
      estimatedTax,
      netProceeds: amount - estimatedTax,
      effectiveGainsTaxRate: amount > 0 ? estimatedTax / amount : 0,
    };
  };

  if (netUnrealized > 0) {
    scenarios.push(buildScenario("Realize 25%", netUnrealized * 0.25));
    scenarios.push(buildScenario("Realize 50%", netUnrealized * 0.5));
    scenarios.push(buildScenario("Realize 100%", netUnrealized));
    scenarios.push(
      buildScenario("Realize $50k", Math.min(50_000, netUnrealized)),
    );
    scenarios.push(
      buildScenario("Realize $100k", Math.min(100_000, netUnrealized)),
    );
  }

  // Find optimal year if we have projections (lowest marginal rate year)
  let recommendedYear = new Date().getFullYear();
  let reasoning =
    "No year-by-year projection provided — realizing in current year.";

  if (projectedYears && projectedYears.length > 0) {
    const lowestRateRow = projectedYears.reduce((best, row) => {
      // Prefer accumulation years with lower income, or first retirement year before RRIF kicks in
      if (row.marginalRate < best.marginalRate) return row;
      return best;
    }, projectedYears[0]);

    recommendedYear = lowestRateRow.year;
    reasoning = [
      `Year ${lowestRateRow.year} (age ${lowestRateRow.age}) projects the lowest marginal rate `,
      `of ${(lowestRateRow.marginalRate * 100).toFixed(1)}% with taxable income `,
      `of $${lowestRateRow.totalTaxableIncome.toLocaleString()}.`,
    ].join("");
  }

  return {
    positions,
    totalUnrealizedGain,
    totalUnrealizedLoss,
    netUnrealized,
    scenarios,
    harvestingOpportunity: totalUnrealizedLoss,
    recommendedYear,
    reasoning,
  };
}

// ── Income Splitting ──────────────────────────────────────────────────────────

export function analyzeIncomeSplitting(
  selfIncome: number,
  spouseIncome: number,
  eligiblePensionIncome: number,
  selfRrspBalance: number,
  spouseRrspBalance: number,
  yearsToRetirement: number,
  province: string,
  age?: number,
): IncomeSplittingAnalysis {
  const provinceCode = resolveProvinceCode(province);
  const bpa = getBenefitRate("bpa_federal");
  const money = (n: number) => "$" + Math.round(n).toLocaleString();
  const horizon = Math.max(1, yearsToRetirement);

  const currentSelf = calculateCombinedTax(selfIncome, provinceCode, bpa).totalTax;
  const currentSpouse = calculateCombinedTax(spouseIncome, provinceCode, bpa).totalTax;
  const currentTotal = currentSelf + currentSpouse;

  const highEarner = Math.max(selfIncome, spouseIncome);
  const lowEarner = Math.min(selfIncome, spouseIncome);
  const incomeGap = highEarner - lowEarner;
  const taxFor = (hi: number, lo: number) =>
    calculateCombinedTax(Math.max(0, hi), provinceCode, bpa).totalTax +
    calculateCombinedTax(Math.max(0, lo), provinceCode, bpa).totalTax;

  // 1. Pension income splitting (T1032): up to 50% of eligible pension income
  if (eligiblePensionIncome > 0) {
    const transferred = Math.min(eligiblePensionIncome * 0.5, incomeGap / 2);
    const optimizedTotal = taxFor(highEarner - transferred, lowEarner + transferred);
    const annualSavings = currentTotal - optimizedTotal;
    if (annualSavings > 500) {
      return {
        strategy: "pension_split",
        currentCombinedTax: currentTotal,
        optimizedCombinedTax: optimizedTotal,
        annualTaxSavings: annualSavings,
        lifetimeTaxSavings: annualSavings * horizon,
        details:
          `Transferring ${money(transferred)} of eligible pension income to the lower-income spouse ` +
          `reduces combined tax by ${money(annualSavings)} per year. File Form T1032 jointly on both returns.`,
      };
    }
  }

  // 2. Spousal RRSP (only while the contributor can still contribute, i.e. under 72)
  const canContribute = age === undefined || age < 72;
  if (canContribute && incomeGap > 20_000) {
    const shiftAmount = Math.min(incomeGap * 0.5, highEarner * 0.15);
    const optimizedTotal = taxFor(highEarner - shiftAmount, lowEarner + shiftAmount);
    const annualSavings = currentTotal - optimizedTotal;
    if (annualSavings > 200) {
      return {
        strategy: "spousal_rrsp",
        currentCombinedTax: currentTotal,
        optimizedCombinedTax: optimizedTotal,
        annualTaxSavings: annualSavings,
        lifetimeTaxSavings: annualSavings * horizon,
        details:
          `Contributing to a spousal RRSP shifts about ${money(shiftAmount)} of future retirement income ` +
          `to the lower-income spouse, saving an estimated ${money(annualSavings)}/yr in combined tax ` +
          `after the 3-year attribution rule.`,
      };
    }
  }

  // 3. Retired / over the contribution age with a large gap: illustrate pension splitting
  if (incomeGap > 20_000) {
    const transferred = Math.min(incomeGap / 2, highEarner * 0.5);
    const optimizedTotal = taxFor(highEarner - transferred, lowEarner + transferred);
    const annualSavings = currentTotal - optimizedTotal;
    if (annualSavings > 200) {
      return {
        strategy: "pension_split",
        currentCombinedTax: currentTotal,
        optimizedCombinedTax: optimizedTotal,
        annualTaxSavings: annualSavings,
        lifetimeTaxSavings: annualSavings * horizon,
        details:
          `Illustration: if about ${money(transferred * 2)} of the higher earner's income is eligible pension ` +
          `income (RRIF/LIF/annuity income at 65+, or registered pension), splitting ${money(transferred)} ` +
          `to the lower-income spouse would save about ${money(annualSavings)} per year. ` +
          `Enter the eligible pension income above for an exact figure. Other options: a prescribed-rate ` +
          `loan for non-registered investments, and CPP sharing.`,
      };
    }
  }

  return {
    strategy: "none",
    currentCombinedTax: currentTotal,
    optimizedCombinedTax: currentTotal,
    annualTaxSavings: 0,
    lifetimeTaxSavings: 0,
    details:
      incomeGap <= 20_000
        ? "Incomes are similar enough that splitting strategies offer minimal benefit at current levels."
        : "No splitting strategy produced a meaningful saving on these inputs.",
  };
}
