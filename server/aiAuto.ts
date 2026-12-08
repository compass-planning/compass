/**
 * Automatic AI recommendations.
 *
 * Watches each client's planning data (net worth, debt, expenses, budget, goals, retirement, insurance, policies,
 * income, investor profile). Once the advisor has stopped editing for a short quiet period, and the planning data has
 * materially changed, it asks Claude for fresh recommendations and files them in the AI Insights tab, so they are
 * already waiting when the advisor opens it. Recommendations the advisor has started, completed or dismissed are never
 * replaced.
 *
 * Guard rails (all env-tunable): AI_AUTO_RECS=off disables it; a quiet period (AI_AUTO_QUIET_SECONDS, 120); a minimum
 * gap between runs (AI_AUTO_MIN_GAP_MINUTES, 15); a daily cap per client (AI_AUTO_MAX_RUNS_PER_DAY, 6); and an
 * unchanged-data check, so no AI call is made unless the plan data really changed. Each client can switch it off.
 * Client names, contact details and dates of birth are never sent: only ages, amounts and categories.
 */
import { createHash } from "node:crypto";
import { sql, eq, and } from "drizzle-orm";
import { db, jurisdictionStore } from "./db/index.js";
import {
  clients, netWorthEntries, debtEntries, retirementProjections, insuranceAnalyses, financialGoals,
  householdExpenses, clientPolicies, aiRecommendations,
} from "../shared/schema.js";

const envNum = (k: string, d: number) => { const v = Number(process.env[k]); return Number.isFinite(v) && v >= 0 ? v : d; };
const autoOn   = () => (process.env.AI_AUTO_RECS ?? "on").toLowerCase() !== "off";
const TICK_MS  = () => envNum("AI_AUTO_INTERVAL_MS", 60_000);
const QUIET_S  = () => envNum("AI_AUTO_QUIET_SECONDS", 120);
const GAP_MIN  = () => envNum("AI_AUTO_MIN_GAP_MINUTES", 15);
const MAX_DAY  = () => envNum("AI_AUTO_MAX_RUNS_PER_DAY", 6);
const MODEL    = () => process.env.AI_AUTO_MODEL || "claude-sonnet-4-6";
const API_URL  = () => process.env.ANTHROPIC_API_URL || "https://api.anthropic.com/v1/messages";
const num = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const rows = (r: any): any[] => (Array.isArray(r) ? r : r?.rows ?? []);
const log = (...a: any[]) => console.log("[ai-auto]", ...a);

export const aiAutoAvailable = () => autoOn() && !!process.env.ANTHROPIC_API_KEY;

// ── Per-client state ────────────────────────────────────────────────────────
export async function getAutoState(cid: number) {
  const s = rows(await db.execute(sql`SELECT enabled, status, last_run_at, last_error, runs_today, runs_day = current_date AS today FROM client_ai_auto WHERE client_id = ${cid}`))[0];
  return {
    available: aiAutoAvailable(),
    enabled: s ? !!s.enabled : true,
    status: s?.status === "running" ? "running" : "idle",
    lastRunAt: s?.last_run_at ? new Date(s.last_run_at).toISOString() : null,
    lastError: s?.last_error ?? null,
    runsToday: s?.today ? num(s.runs_today) : 0,
  };
}
export async function setAutoEnabled(cid: number, enabled: boolean) {
  await db.execute(sql`INSERT INTO client_ai_auto (client_id, enabled) VALUES (${cid}, ${enabled})
    ON CONFLICT (client_id) DO UPDATE SET enabled = ${enabled}, updated_at = now()`);
}

// ── What Claude sees ────────────────────────────────────────────────────────
const BUDGET_PM: Record<string, number> = { weekly: 52 / 12, biweekly: 26 / 12, semimonthly: 2, monthly: 1, quarterly: 1 / 3, semiannual: 1 / 6, annual: 1 / 12 };
const sum = (xs: any[], f: (x: any) => number) => xs.reduce((a, x) => a + f(x), 0);
const round = (n: number) => Math.round(n);
function groupSum(xs: any[], key: (x: any) => string, val: (x: any) => number) {
  const out: Record<string, number> = {};
  for (const x of xs) { const k = key(x) || "Other"; out[k] = round((out[k] ?? 0) + val(x)); }
  return out;
}

export async function buildContext(cid: number) {
  const [[client], nw, debt, ret, ins, goals, exp, pol] = await Promise.all([
    db.select().from(clients).where(eq(clients.id, cid)),
    db.select().from(netWorthEntries).where(eq(netWorthEntries.clientId, cid)),
    db.select().from(debtEntries).where(eq(debtEntries.clientId, cid)),
    db.select().from(retirementProjections).where(eq(retirementProjections.clientId, cid)).limit(1),
    db.select().from(insuranceAnalyses).where(eq(insuranceAnalyses.clientId, cid)).limit(1),
    db.select().from(financialGoals).where(eq(financialGoals.clientId, cid)),
    db.select().from(householdExpenses).where(eq(householdExpenses.clientId, cid)),
    db.select().from(clientPolicies).where(eq(clientPolicies.clientId, cid)),
  ]);
  if (!client) return null;
  const c: any = client;
  const budgetRow = rows(await db.execute(sql`SELECT data FROM client_budgets WHERE client_id = ${cid}`))[0];
  const ipRows = rows(await db.execute(sql`SELECT data FROM client_investor_profiles WHERE client_id = ${cid} ORDER BY id`));

  const age = (dob: any) => { if (!dob) return null; const b = new Date(String(dob).slice(0, 10)); if (isNaN(+b)) return null; const n = new Date(); let a = n.getFullYear() - b.getFullYear(); if (n.getMonth() < b.getMonth() || (n.getMonth() === b.getMonth() && n.getDate() < b.getDate())) a--; return a; };
  const assets = nw.filter((e: any) => e.type === "asset"), liabs = nw.filter((e: any) => e.type === "liability");
  const ret0: any = ret[0], ins0: any = ins[0];

  let budget: any = null;
  const bl = budgetRow?.data?.lines;
  if (bl && typeof bl === "object") {
    let inc = 0, sav = 0, exps = 0;
    for (const [k, l] of Object.entries<any>(bl)) {
      const m = num(l?.amount) * (BUDGET_PM[l?.freq] ?? 0);
      if (k.startsWith("inc_")) inc += m; else if (k.startsWith("s_")) sav += m; else exps += m;
    }
    if (inc || sav || exps) budget = { monthlyIncome: round(inc), monthlySavings: round(sav), monthlyExpenses: round(exps), monthlySurplusOrDeficit: round(inc - sav - exps) };
  }
  const investorProfiles = ipRows.map((r: any) => r.data).filter((d: any) => d?.result?.complete).map((d: any) => ({
    for: d.owner, planTypes: d.planTypes ?? [], profile: d.result.final, recommendedByQuestionnaire: d.result.recommended,
    riskCapacityScore: d.result.capacity, riskAttitudeScore: d.result.attitude, advisorOverride: d.override || null,
  }));

  const context: any = {
    client: {
      age: age(c.dateOfBirth), province: c.province ?? "ON", annualIncome: num(c.annualIncome),
      hasSpouse: !!(c.spouseFirstName || c.spouseName), spouseAge: age(c.spouseDateOfBirth), spouseIncome: num(c.spouseAnnualIncome),
      retirementAge: c.retirementAge ?? null, employmentStatus: c.employmentStatus ?? null,
      dependants: Array.isArray(c.dependants) ? c.dependants.length : undefined,
    },
    netWorth: {
      totalAssets: round(sum(assets, e => num(e.value))), totalLiabilities: round(sum(liabs, e => num(e.value))),
      netWorth: round(sum(assets, e => num(e.value)) - sum(liabs, e => num(e.value))),
      assetsByCategory: groupSum(assets, e => e.category, e => num(e.value)),
      liabilitiesByCategory: groupSum(liabs, e => e.category, e => num(e.value)),
      assetsByOwner: groupSum(assets, e => e.owner || "joint", e => num(e.value)),
    },
    debt: { total: round(sum(debt, d => num(d.balance))), items: debt.map((d: any) => ({ type: d.category, balance: round(num(d.balance)), rate: num(d.interestRate), minPayment: round(num(d.minimumPayment)) })) },
    expenses: exp.length ? {
      monthlyTotal: round(sum(exp, e => num(e.monthlyAmount))), byCategory: groupSum(exp, e => e.category, e => num(e.monthlyAmount)),
      byOwner: groupSum(exp, e => e.owner || "joint", e => num(e.monthlyAmount)),
      essentialMonthly: round(sum(exp.filter((e: any) => e.isEssential), e => num(e.monthlyAmount))),
    } : null,
    budget,
    retirement: ret0 ? {
      currentAge: ret0.currentAge, retirementAge: ret0.retirementAge, rrsp: num(ret0.rrspBalance), tfsa: num(ret0.tfsaBalance),
      annualContribution: num(ret0.annualContribution), desiredIncome: num(ret0.desiredRetirementIncome), successRate: num(ret0.successRate),
      shortfallSurplus: num(ret0.shortfallSurplus), cppMonthly: num(ret0.cppMonthly), oasMonthly: num(ret0.oasMonthly), pensionIncome: num(ret0.pensionIncome),
    } : null,
    insuranceAnalysis: ins0 ? { lifeGap: num(ins0.lifeGap), disabilityGap: num(ins0.disabilityGap), criticalIllnessGap: num(ins0.criticalIllnessGap) } : null,
    policies: pol.map((p: any) => ({ type: p.type, insured: p.insured, coverage: round(num(p.coverageAmount)), premium: num(p.premium), frequency: p.premiumFrequency })),
    goals: goals.map((g: any) => ({ title: g.title, type: g.goalType, priority: g.priority, target: round(num(g.targetAmount)), targetYear: g.targetYear })),
    investorProfiles,
  };
  // Enough to say something useful?
  const hasData = nw.length > 0 || debt.length > 0 || exp.length > 0 || !!budget || goals.length > 0 || !!ret0;
  return { context, hasData };
}

// ── Claude ──────────────────────────────────────────────────────────────────
const CATS = ["retirement", "tax", "insurance", "estate", "savings", "debt", "investment"];
const PRIOS = ["high", "medium", "low"];

async function askClaude(context: any, handled: string[]) {
  const res = await fetch(API_URL(), {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": process.env.ANTHROPIC_API_KEY!, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({
      model: MODEL(), max_tokens: 2000,
      system: `You are a senior Canadian Certified Financial Planner (CFP). Generate specific, actionable financial planning recommendations for a Canadian client based on their actual data. Each recommendation must be specific to their situation — not generic advice. Where an investor profile exists, keep investment recommendations consistent with it; where income, budget and expense data exist, comment on cash flow and savings capacity; mention data that is missing only if it blocks a recommendation.

Respond ONLY with a valid JSON array. No preamble, no markdown, no explanation outside the JSON.

Each recommendation object must have:
- category: one of "retirement" | "tax" | "insurance" | "estate" | "savings" | "debt" | "investment"
- priority: one of "high" | "medium" | "low"
- title: concise action title (max 60 chars)
- content: specific advice referencing their actual numbers (2-3 sentences)

Generate 4-7 recommendations. Prioritize the most impactful issues first.${handled.length ? `\n\nThe advisor has already acted on or dismissed these; do NOT repeat them:\n- ${handled.join("\n- ")}` : ""}`,
      messages: [{ role: "user", content: `Generate financial planning recommendations for this Canadian client:\n\n${JSON.stringify(context, null, 2)}` }],
    }),
  });
  if (!res.ok) throw new Error(`Claude API error: ${res.status}`);
  const data: any = await res.json();
  const raw: string = data.content?.[0]?.text ?? "[]";
  const s = raw.indexOf("["), e = raw.lastIndexOf("]");
  const parsed = JSON.parse(s !== -1 && e !== -1 ? raw.slice(s, e + 1) : raw);
  if (!Array.isArray(parsed)) throw new Error("Not an array");
  return parsed.filter((r: any) => r?.title && r?.content).slice(0, 8);
}

// ── One client ──────────────────────────────────────────────────────────────
export async function processClient(cid: number): Promise<"generated" | "unchanged" | "skipped" | "error"> {
  const claimed = rows(await db.execute(sql`
    INSERT INTO client_ai_auto (client_id, status, started_at) VALUES (${cid}, 'running', now())
    ON CONFLICT (client_id) DO UPDATE SET status = 'running', started_at = now()
      WHERE client_ai_auto.enabled AND (client_ai_auto.status <> 'running' OR client_ai_auto.started_at < now() - interval '10 minutes')
    RETURNING client_id`));
  if (!claimed.length) return "skipped";
  const finish = (extra: any) => db.execute(sql`UPDATE client_ai_auto SET status = 'idle', last_run_at = now(), updated_at = now(),
    last_error = ${extra.error ?? null}, last_signature = COALESCE(${extra.signature ?? null}::text, last_signature),
    runs_today = CASE WHEN runs_day = current_date THEN runs_today + ${extra.ran ? 1 : 0} ELSE ${extra.ran ? 1 : 0} END, runs_day = current_date
    WHERE client_id = ${cid}`);
  try {
    const st = rows(await db.execute(sql`SELECT last_signature, runs_today, runs_day = current_date AS today FROM client_ai_auto WHERE client_id = ${cid}`))[0];
    if (st?.today && num(st.runs_today) >= MAX_DAY()) { await finish({}); return "skipped"; }
    const built = await buildContext(cid);
    if (!built || !built.hasData) { await finish({}); return "skipped"; }
    const signature = createHash("sha1").update(JSON.stringify(built.context)).digest("hex");
    if (st?.last_signature === signature) { await finish({}); return "unchanged"; }

    const handled = (await db.select().from(aiRecommendations).where(eq(aiRecommendations.clientId, cid)))
      .filter((r: any) => r.status !== "pending" && r.category !== "financial_plan").map((r: any) => String(r.title)).slice(-30);
    const recs = await askClaude(built.context, handled);
    const runId = new Date().toISOString();
    const clean = recs.map((r: any) => ({
      clientId: cid, runId, source: "auto", status: "pending",
      category: CATS.includes(r.category) ? r.category : "tax", priority: PRIOS.includes(r.priority) ? r.priority : "medium",
      title: String(r.title).slice(0, 100), content: String(r.content).slice(0, 500),
    }));
    if (clean.length) await (db.insert(aiRecommendations) as any).values(clean);
    // Replace the previous automatic run's untouched recommendations; anything the advisor acted on stays.
    await db.execute(sql`DELETE FROM ai_recommendations WHERE client_id = ${cid} AND source = 'auto' AND status = 'pending' AND run_id <> ${runId}`);
    await finish({ signature, ran: true });
    log(`client ${cid}: ${clean.length} recommendation(s)`);
    return "generated";
  } catch (e: any) {
    console.error("[ai-auto] client", cid, e?.message);
    await finish({ error: String(e?.message ?? e).slice(0, 300) }).catch(() => {});
    return "error";
  }
}

// ── Finding clients that need attention ─────────────────────────────────────
let sources: string[] | null = null;
async function changeSources(): Promise<string[]> {
  if (sources) return sources;
  const want: [string, string][] = [
    ["clients", "id"], ["net_worth_entries", "client_id"], ["debt_entries", "client_id"], ["financial_goals", "client_id"],
    ["retirement_projections", "client_id"], ["insurance_analyses", "client_id"], ["client_policies", "client_id"],
    ["household_expenses", "client_id"], ["income_sources", "client_id"], ["client_budgets", "client_id"], ["client_investor_profiles", "client_id"],
  ];
  const have = rows(await db.execute(sql`SELECT table_name, column_name FROM information_schema.columns
    WHERE table_schema = ANY(current_schemas(false)) AND column_name IN ('updated_at', 'client_id', 'id')`));
  const has = (t: string, c: string) => have.some((r: any) => r.table_name === t && r.column_name === c);
  sources = want.filter(([t, k]) => has(t, "updated_at") && has(t, k)).map(([t, k]) => `SELECT ${k} AS client_id, updated_at::timestamp AS ts FROM ${t}`);
  return sources;
}

async function findCandidates(limit: number): Promise<number[]> {
  const src = await changeSources();
  if (!src.length) return [];
  const q = `
    WITH ch AS (SELECT client_id, max(ts) AS last_change FROM (${src.join(" UNION ALL ")}) x
                WHERE ts > now() - interval '3 days' GROUP BY client_id)
    SELECT ch.client_id FROM ch LEFT JOIN client_ai_auto s ON s.client_id = ch.client_id
    WHERE COALESCE(s.enabled, true) AND COALESCE(s.status, 'idle') <> 'running'
      AND ch.last_change < now() - make_interval(secs => ${QUIET_S()})
      AND (s.last_run_at IS NULL OR (ch.last_change > s.last_run_at AND s.last_run_at < now() - make_interval(mins => ${GAP_MIN()})))
    ORDER BY ch.last_change LIMIT ${limit}`;
  return rows(await db.execute(sql.raw(q))).map((r: any) => Number(r.client_id)).filter(Number.isFinite);
}

let busy = false;
export async function aiAutoTick() {
  if (!aiAutoAvailable() || busy) return;
  busy = true;
  try {
    for (const cid of await findCandidates(3)) await processClient(cid);
  } catch (e: any) { console.error("[ai-auto] tick failed:", e?.message); }
  finally { busy = false; }
}

let timer: ReturnType<typeof setInterval> | null = null;
export function startAiAutoScheduler() {
  if (timer) return;
  if (!autoOn()) { log("disabled (AI_AUTO_RECS=off)"); return; }
  timer = setInterval(() => { void (async () => {
    const urlCA = process.env.DATABASE_URL_CA ?? process.env.DATABASE_URL;
    const urlUS = process.env.DATABASE_URL_US ?? urlCA;
    const juris: ("CA" | "US")[] = urlUS && urlUS !== urlCA ? ["CA", "US"] : ["CA"];
    for (const j of juris) await new Promise<void>(done => jurisdictionStore.run(j, () => { aiAutoTick().finally(done); }));
  })(); }, TICK_MS());
  (timer as any).unref?.();
  log(`scheduler started (every ${Math.round(TICK_MS() / 1000)}s, quiet ${QUIET_S()}s, min gap ${GAP_MIN()}m)`);
}
