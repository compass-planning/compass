import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import {
  QUESTIONS, PLAN_TYPES, PROFILE_LEVELS, LEVEL_LABEL, LEVEL_ALLOC, LEVEL_DESC, Q13_OUTCOMES, Q15_SERIES,
  emptyProfile, scoreProfile, suggestIncome, suggestNetWorth, suggestAge,
  type IPData, type IPQuestion, type ProfileLevel,
} from "@/lib/investorProfile";

/**
 * Investor Profile Questionnaire: time horizon, knowledge, objective, risk capacity (Q4-9) and risk attitude (Q10-15).
 * The recommended profile is the most conservative of the five factors. Several questionnaires can be kept per
 * household (e.g. one per person or per plan type). Saves automatically.
 */
interface Ctx { firstName: string; spouseFirstName: string; age: number | null; spouseAge: number | null; income: number | null; spouseIncome: number | null; netWorth: number | null }
interface Row { id: number; data: IPData; updatedAt?: string }

const LEVEL_COLOR: Record<ProfileLevel, string> = {
  safety: "bg-sky-100 text-sky-800 border-sky-300", income: "bg-teal-100 text-teal-800 border-teal-300", balanced: "bg-emerald-100 text-emerald-800 border-emerald-300",
  growth: "bg-amber-100 text-amber-800 border-amber-300", aggressive: "bg-rose-100 text-rose-800 border-rose-300",
};
const BAR_COLOR: Record<ProfileLevel, string> = { safety: "#0284c7", income: "#0d9488", balanced: "#059669", growth: "#d97706", aggressive: "#e11d48" };
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

function Q13Chart() {
  const W = 300, H = 205, mid = 108, k = 0.035;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full max-w-[320px]" role="img" aria-label="Range of possible outcomes in 1 year">
      <line x1="10" x2={W - 10} y1={mid} y2={mid} stroke="#94a3b8" strokeWidth="1" />
      {Q13_OUTCOMES.map((o, i) => {
        const x = 30 + i * 65;
        return (
          <g key={o.id}>
            <rect x={x} y={mid - o.gain * k} width="34" height={Math.max(o.gain * k, 1)} fill="#2563eb" />
            {o.loss < 0 && <rect x={x} y={mid} width="34" height={-o.loss * k} fill="#cbd5e1" />}
            <text x={x + 17} y={mid - o.gain * k - 4} fontSize="9" textAnchor="middle" fill="#334155">${o.gain.toLocaleString()}</text>
            {o.loss < 0 && <text x={x + 17} y={mid - o.loss * k + 10} fontSize="9" textAnchor="middle" fill="#334155">-${(-o.loss).toLocaleString()}</text>}
            <text x={x + 17} y={H - 4} fontSize="10" textAnchor="middle" fill="#475569">{["i", "ii", "iii", "iv"][i]}</text>
          </g>
        );
      })}
    </svg>
  );
}
function Q15Charts({ isFr }: { isFr: boolean }) {
  const lo = -20, hi = 28, W = 140, H = 90;
  const y = (v: number) => 4 + ((hi - v) / (hi - lo)) * (H - 8);
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-2">
      {Object.entries(Q15_SERIES).map(([id, vals], i) => (
        <div key={id} className="border border-slate-200 rounded-md p-1 bg-white">
          <p className="text-[11px] font-semibold text-slate-600 text-center">{isFr ? "Portefeuille" : "Portfolio"} {"ABCD"[i]}</p>
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`Portfolio ${"ABCD"[i]} annual returns`}>
            <line x1="2" x2={W - 2} y1={y(0)} y2={y(0)} stroke="#94a3b8" strokeWidth="0.8" />
            {vals.map((v, j) => {
              const x = 6 + j * 13;
              return <rect key={j} x={x} y={v >= 0 ? y(v) : y(0)} width="9" height={Math.max(Math.abs(y(v) - y(0)), 0.8)} fill={v >= 0 ? "#2563eb" : "#cbd5e1"} />;
            })}
          </svg>
        </div>
      ))}
    </div>
  );
}

export function InvestorProfileTab({ clientId, basePath, isFr = false }: { clientId: number; basePath: string; isFr?: boolean }) {
  const L = (o: { en: string; fr: string }) => (isFr ? o.fr : o.en);
  const [rows, setRows] = useState<Row[]>([]);
  const [ctx, setCtx] = useState<Ctx | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [selId, setSelId] = useState<number | null>(null);
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef<{ id: number; data: IPData } | null>(null);
  const url = `${basePath}/${clientId}/investor-profiles`;

  async function flush() {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    if (dirty.current && latest.current) {
      const { id, data } = latest.current; dirty.current = false;
      try { await api.put(`${url}/${id}`, { data }); setStatus("saved"); } catch { setStatus("error"); }
    }
  }
  useEffect(() => {
    let alive = true; setLoaded(false);
    api.get<{ profiles: Row[]; context: Ctx }>(url)
      .then(r => { if (!alive) return; setRows((r.profiles ?? []).map(p => ({ ...p, data: { ...emptyProfile(), ...p.data } }))); setCtx(r.context); setSelId(r.profiles?.[0]?.id ?? null); setLoaded(true); })
      .catch(() => { if (alive) setLoaded(true); });
    return () => { alive = false; };
  }, [url]);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
    if (dirty.current && latest.current) api.put(`${url}/${latest.current.id}`, { data: latest.current.data }).catch(() => {});
  }, [url]);

  const sel = rows.find(r => r.id === selId) ?? null;
  const data = sel?.data ?? emptyProfile();
  const result = useMemo(() => scoreProfile(data), [data]);

  function update(patch: Partial<IPData>) {
    if (!sel) return;
    const merged: IPData = { ...sel.data, ...patch };
    const sc = scoreProfile(merged);
    // The computed outcome travels with the questionnaire so the automatic AI recommendations can use it.
    const next: IPData = { ...merged, result: { complete: sc.complete, recommended: sc.recommended, final: sc.final, capacity: sc.capacity, attitude: sc.attitude } };
    setRows(rs => rs.map(r => (r.id === sel.id ? { ...r, data: next } : r)));
    latest.current = { id: sel.id, data: next }; dirty.current = true; setStatus("saving");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, 700);
  }
  const setAnswer = (n: number, id: string) => update({ answers: { ...data.answers, ["q" + n]: id } });

  async function addProfile(owner: IPData["owner"] = "primary") {
    await flush();
    try {
      const r = await api.post<Row>(url, { data: { ...emptyProfile(), owner } });
      setRows(rs => [...rs, { ...r, data: { ...emptyProfile(), ...r.data } }]); setSelId(r.id);
    } catch { setStatus("error"); }
  }
  async function selectProfile(id: number) { await flush(); setSelId(id); }
  async function deleteProfile() {
    if (!sel || !window.confirm(isFr ? "Supprimer ce questionnaire?" : "Delete this questionnaire?")) return;
    if (timer.current) { clearTimeout(timer.current); timer.current = null; } dirty.current = false;
    try { await api.delete(`${url}/${sel.id}`); const rest = rows.filter(r => r.id !== sel.id); setRows(rest); setSelId(rest[0]?.id ?? null); } catch { setStatus("error"); }
  }

  const ownerName = (o: IPData["owner"]) => o === "joint" ? (isFr ? "Conjoint" : "Joint") : o === "spouse" ? (ctx?.spouseFirstName || (isFr ? "Conjoint(e)" : "Spouse")) : (ctx?.firstName || (isFr ? "Principal" : "Primary"));
  const hasSpouse = !!ctx?.spouseFirstName;
  const rowLabel = (r: Row) => {
    const sc = scoreProfile(r.data);
    const pt = r.data.planTypes.map(id => PLAN_TYPES.find(p => p.id === id)).filter(Boolean).map(p => L(p!).split(" /")[0]).join(", ");
    return { name: ownerName(r.data.owner), plan: pt, level: sc.final };
  };

  const fmt = (n: number) => n.toLocaleString(isFr ? "fr-CA" : "en-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 0 });
  function suggestion(q: IPQuestion): { id: string; text: string } | null {
    if (!ctx || !q.suggest) return null;
    const o = data.owner;
    if (q.suggest === "income") {
      const v = o === "spouse" ? ctx.spouseIncome : o === "joint" ? (ctx.income != null || ctx.spouseIncome != null ? (ctx.income ?? 0) + (ctx.spouseIncome ?? 0) : null) : ctx.income;
      const id = suggestIncome(v); return id && v != null ? { id, text: `${fmt(v)}${o === "joint" ? (isFr ? " (combiné)" : " (combined)") : ""}` } : null;
    }
    if (q.suggest === "networth") { const id = suggestNetWorth(ctx.netWorth); return id && ctx.netWorth != null ? { id, text: `${fmt(ctx.netWorth)} ${isFr ? "(ménage)" : "(household)"}` } : null; }
    if (q.suggest === "age") {
      const a = o === "spouse" ? ctx.spouseAge : o === "joint" ? null : ctx.age;
      const id = suggestAge(a); return id && a != null ? { id, text: `${a} ${isFr ? "ans" : "yrs"}` } : null;
    }
    return null;
  }

  const sectionHead: Record<string, { en: string; fr: string; hint: { en: string; fr: string } }> = {
    horizon: { en: "Time Horizon", fr: "Horizon de placement", hint: { en: "A horizon longer than three years gives more flexibility when building a portfolio (risk tolerance and objectives must also be considered).", fr: "Un horizon de plus de trois ans offre plus de souplesse dans la construction d'un portefeuille (la tolérance au risque et les objectifs doivent aussi être pris en compte)." } },
    knowledge: { en: "Investment Knowledge", fr: "Connaissances en placement", hint: { en: "Limited knowledge makes speculative and high-risk strategies unlikely to be suitable.", fr: "Des connaissances limitées rendent les stratégies spéculatives et à haut risque peu appropriées." } },
    objective: { en: "Investment Objectives", fr: "Objectifs de placement", hint: { en: "The result you want to achieve from investing; each objective carries different risk and return potential.", fr: "Le résultat que vous souhaitez obtenir; chaque objectif comporte un risque et un rendement potentiel différents." } },
    capacity: { en: "Risk Capacity (Questions 4–9)", fr: "Capacité à prendre des risques (questions 4 à 9)", hint: { en: "Your financial situation — assets, debt, and the amount and stability of income — determines how much risk you can afford to take.", fr: "Votre situation financière — actifs, dettes, montant et stabilité du revenu — détermine le risque que vous pouvez vous permettre." } },
    attitude: { en: "Risk Attitude (Questions 10–15)", fr: "Attitude face au risque (questions 10 à 15)", hint: { en: "Your comfort with risk: higher potential returns come with the possibility of greater losses.", fr: "Votre aisance face au risque : des rendements potentiels plus élevés s'accompagnent de pertes possibles plus importantes." } },
  };
  const factorLabel: Record<string, { en: string; fr: string }> = {
    horizon: { en: "Time horizon (Q1)", fr: "Horizon (Q1)" }, knowledge: { en: "Knowledge (Q2)", fr: "Connaissances (Q2)" }, objective: { en: "Objective (Q3)", fr: "Objectif (Q3)" },
    capacity: { en: "Risk capacity (Q4–9)", fr: "Capacité (Q4–9)" }, attitude: { en: "Risk attitude (Q10–15)", fr: "Attitude (Q10–15)" },
  };

  function printIt() {
    const w = window.open("", "_blank"); if (!w) return;
    const rec = result.final;
    const ans = QUESTIONS.map(q => { const op = q.options.find(x => x.id === data.answers["q" + q.n]); return `<tr><td style="width:55%"><b>${q.n}.</b> ${esc(L(q))}</td><td>${op ? esc(L(op)) : "—"}</td><td style="width:50px;text-align:right">${op && q.n >= 4 ? op.points : ""}</td></tr>`; }).join("");
    const factors = result.factors.map(f => `<tr><td>${esc(L(factorLabel[f.key]))}</td><td>${f.level ? esc(L(LEVEL_LABEL[f.level])) : "—"}</td></tr>`).join("");
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${isFr ? "Questionnaire du profil d'investisseur" : "Investor Profile Questionnaire"}</title>
<style>body{font-family:Arial,sans-serif;font-size:12px;color:#111;margin:28px}h1{font-size:20px;margin:0 0 4px}h2{font-size:14px;margin:18px 0 6px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #bbb;padding:5px 7px;text-align:left;vertical-align:top}.res{border:2px solid #333;padding:10px;margin-top:12px}.sig{display:flex;gap:40px;margin-top:36px}.sig div{flex:1;border-top:1px solid #333;padding-top:4px}</style></head><body>
<h1>${isFr ? "Questionnaire du profil d'investisseur" : "Investor Profile Questionnaire"}</h1>
<p>${isFr ? "Client" : "Client"}: <b>${esc(ownerName(data.owner))}${ctx?.firstName && data.owner !== "primary" ? "" : ""}</b> &nbsp; ${isFr ? "Date" : "Date"}: ${esc(data.completedOn || "")}<br>${isFr ? "Type de régime" : "Plan type"}: ${esc(data.planTypes.map(id => L(PLAN_TYPES.find(p => p.id === id)!)).join(", ") || "—")}</p>
<h2>${isFr ? "Réponses" : "Answers"}</h2><table><tr><th>${isFr ? "Question" : "Question"}</th><th>${isFr ? "Réponse" : "Answer"}</th><th>${isFr ? "Pts" : "Pts"}</th></tr>${ans}</table>
<p>${isFr ? "Capacité (Q4–9)" : "Risk capacity (Q4–9)"}: <b>${result.capacity}</b> &nbsp; ${isFr ? "Attitude (Q10–15)" : "Risk attitude (Q10–15)"}: <b>${result.attitude}</b></p>
<h2>${isFr ? "Résultat" : "Result"}</h2><table><tr><th>${isFr ? "Facteur" : "Factor"}</th><th>${isFr ? "Profil maximal" : "Highest suitable profile"}</th></tr>${factors}</table>
<div class="res">${rec ? `<b>${isFr ? "Profil de placement" : "Investment profile"}: ${esc(L(LEVEL_LABEL[rec]))}</b>${data.override ? ` (${isFr ? "modifié par le conseiller" : "advisor override"}${data.overrideReason ? ": " + esc(data.overrideReason) : ""})` : ""}<br>${esc(L(LEVEL_ALLOC[rec].note))}<br>${esc(L(LEVEL_DESC[rec]))}` : (isFr ? "Questionnaire incomplet" : "Questionnaire incomplete")}</div>
${data.advisorNotes ? `<h2>${isFr ? "Notes du conseiller" : "Advisor notes"}</h2><p>${esc(data.advisorNotes).replace(/\n/g, "<br>")}</p>` : ""}
<div class="sig"><div>${isFr ? "Signature du client" : "Client signature"} &nbsp; ${esc(data.clientSignedOn || "")}</div><div>${isFr ? "Signature du conseiller" : "Advisor signature"} &nbsp; ${esc(data.advisorSignedOn || "")}</div></div>
<p style="margin-top:24px;color:#666;font-size:10px">${isFr ? "Outil d'aide à la planification — les résultats doivent être examinés par le conseiller." : "Planning aid — results should be reviewed by the advisor."}</p>
</body></html>`);
    w.document.close(); w.focus(); setTimeout(() => w.print(), 300);
  }

  if (!loaded) return <div className="p-6 text-sm text-slate-500">{isFr ? "Chargement…" : "Loading…"}</div>;

  const inputCls = "px-2 py-1 text-sm border border-slate-200 rounded-md bg-white text-slate-900 focus:outline-none focus:border-violet-400 focus:ring-1 focus:ring-violet-200";
  const sections: IPQuestion["section"][] = ["horizon", "knowledge", "objective", "capacity", "attitude"];

  return (
    <div className="max-w-6xl mx-auto" data-testid="investor-profile-tab">
      <div className="flex items-start justify-between gap-4 mb-4 flex-wrap">
        <div>
          <h2 className="text-xl font-bold text-slate-900">{isFr ? "Profil d'investisseur" : "Investor Profile"}</h2>
          <p className="text-xs text-slate-500 mt-0.5 max-w-2xl">
            {isFr ? "Complétez un questionnaire distinct pour chaque personne ou type de régime ayant des objectifs ou un horizon différents. Le profil recommandé est le plus prudent des cinq facteurs."
                  : "Complete a separate questionnaire for each person or plan type with different objectives or time horizons. The recommended profile is the most conservative of the five factors."}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span className={`text-xs ${status === "error" ? "text-red-600" : "text-slate-400"}`} data-testid="ip-status">
            {status === "saving" ? (isFr ? "Enregistrement…" : "Saving…") : status === "saved" ? (isFr ? "Enregistré" : "Saved") : status === "error" ? (isFr ? "Échec" : "Save failed") : ""}
          </span>
          <button type="button" onClick={() => addProfile(rows.length && hasSpouse && !rows.some(r => r.data.owner === "spouse") ? "spouse" : "primary")} data-testid="button-ip-new"
            className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-violet-600 hover:bg-violet-700 text-white">
            {isFr ? "+ Nouveau questionnaire" : "+ New questionnaire"}
          </button>
        </div>
      </div>

      {rows.length > 0 && (
        <div className="flex gap-2 flex-wrap mb-4" data-testid="ip-list">
          {rows.map(r => {
            const l = rowLabel(r);
            return (
              <button key={r.id} type="button" onClick={() => selectProfile(r.id)} data-testid={`ip-item-${r.id}`}
                className={`text-left px-3 py-2 rounded-lg border text-xs ${r.id === selId ? "border-violet-500 bg-violet-50" : "border-slate-200 bg-white hover:bg-slate-50"}`}>
                <div className="font-semibold text-slate-800">{l.name}{l.plan ? ` · ${l.plan}` : ""}</div>
                <div className="text-slate-500">{l.level ? L(LEVEL_LABEL[l.level]) : (isFr ? "Incomplet" : "Incomplete")}</div>
              </button>
            );
          })}
        </div>
      )}

      {!sel ? (
        <div className="border border-dashed border-slate-300 rounded-lg p-8 text-center bg-white">
          <p className="text-sm text-slate-600 mb-3">{isFr ? "Aucun questionnaire pour l'instant." : "No questionnaire yet."}</p>
          <button type="button" onClick={() => addProfile()} data-testid="button-ip-start" className="px-4 py-2 text-sm font-semibold rounded-lg bg-violet-600 hover:bg-violet-700 text-white">
            {isFr ? "Commencer" : "Start questionnaire"}
          </button>
        </div>
      ) : (
        <div className="grid lg:grid-cols-[minmax(0,1fr)_320px] gap-5 items-start">
          <div className="space-y-5">
            <div className="border border-slate-200 rounded-lg bg-white p-4 space-y-3">
              <div className="flex gap-4 flex-wrap items-end">
                <label className="text-xs text-slate-600">{isFr ? "Client" : "Client"}
                  <select className={`${inputCls} block mt-1`} value={data.owner} onChange={e => update({ owner: e.target.value as IPData["owner"] })} data-testid="ip-owner">
                    <option value="primary">{ownerName("primary")}</option>
                    {hasSpouse && <option value="spouse">{ownerName("spouse")}</option>}
                    {hasSpouse && <option value="joint">{isFr ? "Conjoint (les deux)" : "Joint (both)"}</option>}
                  </select>
                </label>
                <label className="text-xs text-slate-600">{isFr ? "Date" : "Date"}
                  <input type="date" className={`${inputCls} block mt-1`} value={data.completedOn ?? ""} onChange={e => update({ completedOn: e.target.value })} data-testid="ip-date" />
                </label>
              </div>
              <div>
                <p className="text-xs text-slate-600 mb-1">{isFr ? "Type(s) de régime visé(s)" : "Plan type(s) this questionnaire applies to"}</p>
                <div className="flex gap-x-4 gap-y-1 flex-wrap">
                  {PLAN_TYPES.map(p => (
                    <label key={p.id} className="flex items-center gap-1.5 text-sm text-slate-700">
                      <input type="checkbox" checked={data.planTypes.includes(p.id)} data-testid={`ip-plan-${p.id}`}
                        onChange={e => update({ planTypes: e.target.checked ? [...data.planTypes, p.id] : data.planTypes.filter(x => x !== p.id) })} />
                      {L(p)}
                    </label>
                  ))}
                </div>
              </div>
            </div>

            {sections.map(sec => (
              <div key={sec} className="border border-slate-200 rounded-lg bg-white overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200">
                  <h3 className="text-sm font-bold text-slate-800">{L(sectionHead[sec])}</h3>
                  <p className="text-xs text-slate-500">{L(sectionHead[sec].hint)}</p>
                </div>
                <div className="divide-y divide-slate-100">
                  {QUESTIONS.filter(q => q.section === sec).map(q => {
                    const sg = suggestion(q);
                    return (
                      <div key={q.n} className="px-4 py-3" data-testid={`ip-q${q.n}`}>
                        <p className="text-sm font-medium text-slate-900 mb-2"><span className="text-violet-700 font-bold">{q.n}.</span> {L(q)}</p>
                        {q.chart === "q13" && <div className="mb-2"><Q13Chart /></div>}
                        {q.chart === "q15" && <Q15Charts isFr={isFr} />}
                        {sg && data.answers["q" + q.n] !== sg.id && (
                          <p className="text-xs text-violet-700 mb-2" data-testid={`ip-suggest-${q.n}`}>
                            {isFr ? "Dossier client : " : "From client file: "}{sg.text}{" — "}
                            <button type="button" className="underline font-semibold" onClick={() => setAnswer(q.n, sg.id)} data-testid={`ip-use-${q.n}`}>{isFr ? "Utiliser" : "Use"}</button>
                          </p>
                        )}
                        <div className={q.options.length > 5 || q.n === 4 ? "grid sm:grid-cols-2 gap-x-6 gap-y-1" : "space-y-1"}>
                          {q.options.map(op => (
                            <label key={op.id} className={`flex items-start gap-2 text-sm rounded-md px-2 py-1 cursor-pointer ${data.answers["q" + q.n] === op.id ? "bg-violet-50" : "hover:bg-slate-50"}`}>
                              <input type="radio" name={`ip-q${q.n}`} className="mt-1" checked={data.answers["q" + q.n] === op.id} onChange={() => setAnswer(q.n, op.id)} data-testid={`ip-q${q.n}-${op.id}`} />
                              <span className="text-slate-800">
                                {L(op)}{q.n >= 4 && <span className="text-xs text-slate-400"> ({op.points} {isFr ? "pts" : "pts"})</span>}
                                {op.sub && <span className="block text-xs text-slate-500">{L(op.sub)}</span>}
                              </span>
                            </label>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          <aside className="lg:sticky lg:top-4 space-y-4" data-testid="ip-summary">
            <div className="border border-slate-200 rounded-lg bg-white p-4">
              <h3 className="text-sm font-bold text-slate-800 mb-2">{isFr ? "Résultat" : "Result"}</h3>
              <p className="text-xs text-slate-500 mb-2" data-testid="ip-progress">{result.answered} / {result.total} {isFr ? "questions répondues" : "questions answered"}</p>
              <div className="flex gap-4 text-xs text-slate-600 mb-3">
                <div>{isFr ? "Capacité" : "Capacity"}<div className="text-lg font-bold text-slate-900" data-testid="ip-score-capacity">{result.capacity}</div></div>
                <div>{isFr ? "Attitude" : "Attitude"}<div className="text-lg font-bold text-slate-900" data-testid="ip-score-attitude">{result.attitude}</div></div>
              </div>
              <table className="w-full text-xs mb-3">
                <tbody>
                  {result.factors.map(f => (
                    <tr key={f.key} className={result.limiting.includes(f.key) ? "font-semibold" : ""} data-testid={`ip-factor-${f.key}`}>
                      <td className="py-0.5 text-slate-600">{L(factorLabel[f.key])}</td>
                      <td className="py-0.5 text-right">{f.level ? <span className={`px-1.5 py-0.5 rounded border ${LEVEL_COLOR[f.level]}`}>{L(LEVEL_LABEL[f.level])}</span> : <span className="text-slate-300">—</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {result.final ? (
                <div className={`rounded-lg border p-3 ${LEVEL_COLOR[result.final]}`} data-testid="ip-result">
                  <p className="text-[11px] uppercase tracking-wide opacity-70">{data.override ? (isFr ? "Profil retenu (modifié)" : "Selected profile (override)") : (isFr ? "Profil recommandé" : "Recommended profile")}</p>
                  <p className="text-lg font-bold" data-testid="ip-result-level">{L(LEVEL_LABEL[result.final])}</p>
                  <div className="flex h-2.5 rounded overflow-hidden my-2 bg-white/60" title={L(LEVEL_ALLOC[result.final].note)}>
                    <div style={{ width: `${LEVEL_ALLOC[result.final].fixed}%`, background: "#64748b" }} />
                    <div style={{ width: `${LEVEL_ALLOC[result.final].equity}%`, background: BAR_COLOR[result.final] }} />
                  </div>
                  <p className="text-xs font-semibold" data-testid="ip-result-alloc">{L(LEVEL_ALLOC[result.final].note)}</p>
                  <p className="text-xs mt-1 opacity-90">{L(LEVEL_DESC[result.final])}</p>
                </div>
              ) : (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-500" data-testid="ip-result-pending">
                  {isFr ? "Répondez à toutes les questions pour obtenir le profil recommandé." : "Answer all questions to see the recommended profile."}
                </div>
              )}
              {result.recommended && result.limiting.length > 0 && (
                <p className="text-xs text-slate-500 mt-2" data-testid="ip-limiting">
                  {isFr ? "Facteur(s) déterminant(s) : " : "Limited by: "}{result.limiting.map(k => L(factorLabel[k])).join(", ")}
                </p>
              )}
              {result.complete && result.factors.some(f => f.level && f.level !== result.recommended && Math.abs(PROFILE_LEVELS.indexOf(f.level) - PROFILE_LEVELS.indexOf(result.recommended!)) >= 2) && (
                <p className="text-xs text-amber-700 mt-2" data-testid="ip-mismatch">
                  {isFr ? "Écart important entre les facteurs — à discuter avec le client." : "Large gap between factors — worth discussing with the client."}
                </p>
              )}
            </div>

            <div className="border border-slate-200 rounded-lg bg-white p-4 space-y-2">
              <h3 className="text-sm font-bold text-slate-800">{isFr ? "Conseiller" : "Advisor"}</h3>
              <label className="text-xs text-slate-600 block">{isFr ? "Modifier le profil (facultatif)" : "Override profile (optional)"}
                <select className={`${inputCls} block mt-1 w-full`} value={data.override ?? ""} onChange={e => update({ override: e.target.value as any })} data-testid="ip-override">
                  <option value="">{isFr ? "— Utiliser le profil recommandé —" : "— Use recommended —"}</option>
                  {PROFILE_LEVELS.map(l => <option key={l} value={l}>{L(LEVEL_LABEL[l])}</option>)}
                </select>
              </label>
              {data.override && (
                <label className="text-xs text-slate-600 block">{isFr ? "Justification" : "Reason for override"}
                  <textarea className={`${inputCls} block mt-1 w-full`} rows={2} value={data.overrideReason ?? ""} onChange={e => update({ overrideReason: e.target.value })} data-testid="ip-override-reason" />
                </label>
              )}
              <label className="text-xs text-slate-600 block">{isFr ? "Notes" : "Notes"}
                <textarea className={`${inputCls} block mt-1 w-full`} rows={3} value={data.advisorNotes ?? ""} onChange={e => update({ advisorNotes: e.target.value })} data-testid="ip-notes" />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="text-xs text-slate-600">{isFr ? "Signé par le client" : "Client signed"}
                  <input type="date" className={`${inputCls} block mt-1 w-full`} value={data.clientSignedOn ?? ""} onChange={e => update({ clientSignedOn: e.target.value })} data-testid="ip-client-signed" />
                </label>
                <label className="text-xs text-slate-600">{isFr ? "Signé par le conseiller" : "Advisor signed"}
                  <input type="date" className={`${inputCls} block mt-1 w-full`} value={data.advisorSignedOn ?? ""} onChange={e => update({ advisorSignedOn: e.target.value })} data-testid="ip-advisor-signed" />
                </label>
              </div>
              <div className="flex gap-2 pt-1">
                <button type="button" onClick={printIt} data-testid="button-ip-print" className="flex-1 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700">{isFr ? "Imprimer" : "Print"}</button>
                <button type="button" onClick={deleteProfile} data-testid="button-ip-delete" className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-red-200 text-red-700 hover:bg-red-50">{isFr ? "Supprimer" : "Delete"}</button>
              </div>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
