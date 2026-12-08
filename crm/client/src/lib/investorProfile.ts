// Investor Profile Questionnaire — questions, scoring and recommended-profile logic.
// Identical copies live in client/src/lib and crm/client/src/lib. Keep them in sync.

export type Bi = { en: string; fr: string };
export interface IPOption { id: string; points: number; en: string; fr: string; sub?: Bi }
export interface IPQuestion {
  n: number; section: "horizon" | "knowledge" | "objective" | "capacity" | "attitude";
  en: string; fr: string; options: IPOption[]; chart?: "q13" | "q15";
  suggest?: "income" | "networth" | "age";
}

export const PROFILE_LEVELS = ["safety", "income", "balanced", "growth", "aggressive"] as const;
export type ProfileLevel = typeof PROFILE_LEVELS[number];
export const LEVEL_LABEL: Record<ProfileLevel, Bi> = {
  safety: { en: "Safety", fr: "Sécurité" },
  income: { en: "Income", fr: "Revenu" },
  balanced: { en: "Balanced", fr: "Équilibré" },
  growth: { en: "Growth", fr: "Croissance" },
  aggressive: { en: "Aggressive Growth", fr: "Croissance dynamique" },
};
export const LEVEL_ALLOC: Record<ProfileLevel, { fixed: number; equity: number; note: Bi }> = {
  safety:     { fixed: 100, equity: 0,   note: { en: "100% GICs and high-interest savings", fr: "100 % CPG et épargne à intérêt élevé" } },
  income:     { fixed: 75,  equity: 25,  note: { en: "75% fixed income / 25% equities", fr: "75 % revenu fixe / 25 % actions" } },
  balanced:   { fixed: 40,  equity: 60,  note: { en: "40% fixed income / 60% equities", fr: "40 % revenu fixe / 60 % actions" } },
  growth:     { fixed: 20,  equity: 80,  note: { en: "20% fixed income / 80% equities", fr: "20 % revenu fixe / 80 % actions" } },
  aggressive: { fixed: 0,   equity: 100, note: { en: "100% equities (incl. sector or speculative funds)", fr: "100 % actions (y compris fonds sectoriels ou spéculatifs)" } },
};
export const LEVEL_DESC: Record<ProfileLevel, Bi> = {
  safety: { en: "Very low tolerance for risk or a very short time horizon. Capital preservation matters more than returns.", fr: "Très faible tolérance au risque ou horizon très court. La préservation du capital prime sur le rendement." },
  income: { en: "Low tolerance for risk. Accepts small short-term fluctuations for modest returns; income is the main aim, with a small equity portion to offset inflation.", fr: "Faible tolérance au risque. Accepte de petites fluctuations à court terme pour des rendements modestes; le revenu est l'objectif principal, avec une faible part d'actions pour contrer l'inflation." },
  balanced: { en: "Moderate tolerance for risk and loss of capital, at least a medium-term horizon. Seeks income and long-term growth, with at least 40% in fixed income.", fr: "Tolérance modérée au risque et aux pertes, horizon d'au moins moyen terme. Recherche revenu et croissance à long terme, avec au moins 40 % en revenu fixe." },
  growth: { en: "High tolerance for risk and loss of capital, no significant income needs, at least a medium-term horizon. Seeks long-term capital appreciation.", fr: "Tolérance élevée au risque et aux pertes, aucun besoin de revenu important, horizon d'au moins moyen terme. Recherche une plus-value du capital à long terme." },
  aggressive: { en: "Very high tolerance for volatility and large, sustained losses, extensive investment knowledge, no income needs and a long horizon.", fr: "Tolérance très élevée à la volatilité et aux pertes importantes et soutenues, connaissances approfondies, aucun besoin de revenu et horizon long." },
};

export const PLAN_TYPES: { id: string; en: string; fr: string }[] = [
  { id: "nonreg", en: "Non-Registered", fr: "Non enregistré" },
  { id: "tfsa", en: "TFSA", fr: "CELI" },
  { id: "rsp", en: "RSP / SRSP / GRSP", fr: "REER / REER autogéré / REER collectif" },
  { id: "rif", en: "RIF / SRIF", fr: "FERR / FERR autogéré" },
  { id: "lira", en: "LIRA", fr: "CRI" },
  { id: "lif", en: "LIF", fr: "FRV" },
  { id: "resp", en: "RESP", fr: "REEE" },
  { id: "rdsp", en: "RDSP", fr: "REEI" },
  { id: "other", en: "Other", fr: "Autre" },
];

const o = (id: string, points: number, en: string, fr: string, sub?: Bi): IPOption => ({ id, points, en, fr, sub });

export const QUESTIONS: IPQuestion[] = [
  { n: 1, section: "horizon", en: "When do you expect to need to withdraw a significant portion (1/3 or more) of the money in your investment portfolio?",
    fr: "Quand prévoyez-vous avoir besoin de retirer une part importante (1/3 ou plus) de votre portefeuille de placements?",
    options: [o("h1", 0, "Less than one year", "Moins d'un an"), o("h2", 0, "1–3 years", "1 à 3 ans"), o("h3", 0, "4–5 years", "4 à 5 ans"), o("h4", 0, "6–9 years", "6 à 9 ans"), o("h5", 0, "10+ years", "10 ans et plus")] },
  { n: 2, section: "knowledge", en: "What best describes your knowledge of investing?", fr: "Qu'est-ce qui décrit le mieux vos connaissances en matière de placement?",
    options: [
      o("k1", 0, "Limited", "Limitées", { en: "I have very little knowledge of investments and financial markets.", fr: "J'ai très peu de connaissances des placements et des marchés financiers." }),
      o("k2", 0, "Fair", "Passables", { en: "I have some knowledge and understand the differences between stocks, bonds and GICs.", fr: "J'ai certaines connaissances et je comprends les différences entre actions, obligations et CPG." }),
      o("k3", 0, "Knowledgeable", "Bonnes", { en: "I have a moderate level of knowledge of investments and financial markets and am aware of different options.", fr: "J'ai un niveau modéré de connaissances des placements et des marchés et je connais différentes options." }),
      o("k4", 0, "Sophisticated", "Expert", { en: "I have extensive investment knowledge, understand different investment products and follow financial markets closely.", fr: "J'ai des connaissances approfondies, je comprends divers produits de placement et je suis de près les marchés." })] },
  { n: 3, section: "objective", en: "What is your primary goal for this portfolio?", fr: "Quel est votre objectif principal pour ce portefeuille?",
    options: [
      o("o1", 0, "Safety", "Sécurité", { en: "Keep my money safe from short-term losses or readily available for short-term needs (e.g. GICs, high-interest savings).", fr: "Protéger mon argent des pertes à court terme ou le garder disponible pour des besoins à court terme (p. ex. CPG, épargne à intérêt élevé)." }),
      o("o2", 0, "Income", "Revenu", { en: "Generate income with modest asset growth; less concerned about growing the value (e.g. bond funds).", fr: "Générer un revenu avec une croissance modeste; moins préoccupé par la croissance de la valeur (p. ex. fonds d'obligations)." }),
      o("o3", 0, "Balanced", "Équilibré", { en: "Opportunity for growth plus some income — roughly 40% fixed income and 60% equities, with moderate fluctuations.", fr: "Possibilité de croissance et de revenu — environ 40 % revenu fixe et 60 % actions, avec des fluctuations modérées." }),
      o("o4", 0, "Growth", "Croissance", { en: "Long-term growth; a high proportion in equities, with a long horizon and willingness to accept more risk.", fr: "Croissance à long terme; forte proportion d'actions, horizon long et acceptation d'un risque plus élevé." }),
      o("o5", 0, "Aggressive Growth", "Croissance dynamique", { en: "Very high tolerance for volatility and large losses of capital, extensive knowledge, no income needs and a long horizon.", fr: "Tolérance très élevée à la volatilité et aux pertes importantes, connaissances approfondies, aucun besoin de revenu et horizon long." })] },
  { n: 4, section: "capacity", suggest: "income", en: "Income — What is your annual income from all sources?", fr: "Revenu — Quel est votre revenu annuel de toutes provenances?",
    options: [o("i1", 0, "Less than $25,000", "Moins de 25 000 $"), o("i2", 2, "$25,000 – $49,999", "25 000 $ – 49 999 $"), o("i3", 4, "$50,000 – $74,999", "50 000 $ – 74 999 $"), o("i4", 5, "$75,000 – $99,999", "75 000 $ – 99 999 $"),
      o("i5", 7, "$100,000 – $149,999", "100 000 $ – 149 999 $"), o("i6", 7, "$150,000 – $199,999", "150 000 $ – 199 999 $"), o("i7", 10, "$200,000 – $999,999", "200 000 $ – 999 999 $"), o("i8", 10, "$1,000,000 or more", "1 000 000 $ ou plus")] },
  { n: 5, section: "capacity", en: "Income Stability — How stable are your current and future income sources?", fr: "Stabilité du revenu — Dans quelle mesure vos sources de revenu actuelles et futures sont-elles stables?",
    options: [o("s1", 1, "Unstable", "Instables"), o("s2", 4, "Somewhat stable", "Assez stables"), o("s3", 8, "Stable", "Stables")] },
  { n: 6, section: "capacity", en: "Financial Situation — How do you classify your overall financial situation?", fr: "Situation financière — Comment qualifiez-vous votre situation financière globale?",
    options: [o("f1", 0, "No savings, significant debt", "Aucune épargne, dettes importantes"), o("f2", 2, "Little savings and a fair amount of debt", "Peu d'épargne et dettes assez importantes"), o("f3", 5, "Some savings and some debt", "Une certaine épargne et certaines dettes"),
      o("f4", 7, "Some savings and little or no debt", "Une certaine épargne et peu ou pas de dettes"), o("f5", 10, "Significant savings and little or no debt", "Épargne importante et peu ou pas de dettes")] },
  { n: 7, section: "capacity", suggest: "networth", en: "Net Worth — What is your estimated net worth (cash, investments, home and other assets, less mortgage and all other debt)?", fr: "Valeur nette — Quelle est votre valeur nette estimée (liquidités, placements, maison et autres actifs, moins hypothèque et toutes autres dettes)?",
    options: [o("n1", 0, "Less than $40,000", "Moins de 40 000 $"), o("n2", 2, "$40,000 – $99,999", "40 000 $ – 99 999 $"), o("n3", 4, "$100,000 – $199,999", "100 000 $ – 199 999 $"), o("n4", 6, "$200,000 – $499,999", "200 000 $ – 499 999 $"), o("n5", 8, "$500,000 – $999,999", "500 000 $ – 999 999 $"), o("n6", 10, "$1,000,000 or more", "1 000 000 $ ou plus")] },
  { n: 8, section: "capacity", en: "Total Savings — This investment portfolio represents approximately what percentage of your total savings?", fr: "Épargne totale — Ce portefeuille représente environ quel pourcentage de votre épargne totale?",
    options: [o("t1", 10, "Less than 25%", "Moins de 25 %"), o("t2", 5, "25% – 50%", "25 % – 50 %"), o("t3", 4, "51% – 75%", "51 % – 75 %"), o("t4", 2, "More than 75%", "Plus de 75 %")] },
  { n: 9, section: "capacity", suggest: "age", en: "What is your age group?", fr: "Quel est votre groupe d'âge?",
    options: [o("a1", 1, "65 or older", "65 ans ou plus"), o("a2", 3, "55 – 64", "55 – 64 ans"), o("a3", 8, "35 – 54", "35 – 54 ans"), o("a4", 20, "Under 35", "Moins de 35 ans")] },
  { n: 10, section: "attitude", en: "In making financial and investment decisions you are:", fr: "Lorsque vous prenez des décisions financières et de placement, vous êtes :",
    options: [o("d1", 0, "Very conservative — I try to minimize risk and avoid any possibility of loss", "Très prudent — je cherche à minimiser le risque et à éviter toute possibilité de perte"),
      o("d2", 4, "Conservative, but willing to accept a small amount of risk", "Prudent, mais prêt à accepter un faible risque"),
      o("d3", 6, "Willing to accept a moderate level of risk and tolerate losses for potentially higher returns", "Prêt à accepter un risque modéré et à tolérer des pertes pour des rendements potentiellement plus élevés"),
      o("d4", 10, "Aggressive — I typically take on significant risk and tolerate large losses for potentially higher returns", "Dynamique — je prends habituellement un risque important et tolère de fortes pertes pour des rendements potentiellement plus élevés")] },
  { n: 11, section: "attitude", en: "The value of a portfolio goes up and down over time. If you invested $10,000, how large a decline could you tolerate in a 12-month period?", fr: "La valeur d'un portefeuille fluctue avec le temps. Si vous investissiez 10 000 $, quelle baisse pourriez-vous tolérer sur 12 mois?",
    options: [o("l1", 0, "I could not tolerate any loss", "Je ne pourrais tolérer aucune perte"), o("l2", 3, "-$300 (-3%)", "-300 $ (-3 %)"), o("l3", 6, "-$1,000 (-10%)", "-1 000 $ (-10 %)"), o("l4", 8, "-$2,000 (-20%)", "-2 000 $ (-20 %)"), o("l5", 10, "More than -$2,000 (more than -20%)", "Plus de -2 000 $ (plus de -20 %)")] },
  { n: 12, section: "attitude", en: "When faced with a major financial decision, are you more concerned about the possible losses or the possible gains?", fr: "Face à une décision financière importante, vous préoccupez-vous davantage des pertes possibles ou des gains possibles?",
    options: [o("g1", 0, "Always the possible losses", "Toujours les pertes possibles"), o("g2", 3, "Usually the possible losses", "Habituellement les pertes possibles"), o("g3", 6, "Usually the possible gains", "Habituellement les gains possibles"), o("g4", 10, "Always the possible gains", "Toujours les gains possibles")] },
  { n: 13, section: "attitude", chart: "q13", en: "The chart shows the greatest one-year loss and highest one-year gain on four different investments of $10,000. Which would you most likely invest in?", fr: "Le graphique montre la perte annuelle maximale et le gain annuel maximal de quatre placements de 10 000 $. Dans lequel investiriez-vous le plus probablement?",
    options: [o("r1", 0, "i) Loss of $0 (0%) OR gain of $200 (2%)", "i) Perte de 0 $ (0 %) OU gain de 200 $ (2 %)"), o("r2", 3, "ii) Loss of $200 (-2%) OR gain of $500 (5%)", "ii) Perte de 200 $ (-2 %) OU gain de 500 $ (5 %)"),
      o("r3", 6, "iii) Loss of $800 (-8%) OR gain of $1,200 (12%)", "iii) Perte de 800 $ (-8 %) OU gain de 1 200 $ (12 %)"), o("r4", 10, "iv) Loss of $2,000 (-20%) OR gain of $2,500 (25%)", "iv) Perte de 2 000 $ (-20 %) OU gain de 2 500 $ (25 %)")] },
  { n: 14, section: "attitude", en: "From September to November 2008, North American stock markets lost over 30%. If you owned an investment that lost over 30% in 3 months, you would:", fr: "De septembre à novembre 2008, les marchés boursiers nord-américains ont perdu plus de 30 %. Si un de vos placements perdait plus de 30 % en 3 mois, vous :",
    options: [o("m1", 0, "Sell all of the remaining investment to avoid further losses", "Vendriez tout le reste du placement pour éviter d'autres pertes"), o("m2", 3, "Sell a portion to protect some of your capital", "En vendriez une partie pour protéger une partie de votre capital"),
      o("m3", 5, "Hold on and not sell any, in the hope of higher future returns", "Le conserveriez sans rien vendre, dans l'espoir de rendements futurs plus élevés"), o("m4", 10, "Buy more now that prices are lower", "En achèteriez davantage maintenant que les prix sont plus bas")] },
  { n: 15, section: "attitude", chart: "q15", en: "Higher returns typically involve greater risk. The charts show hypothetical annual returns for four portfolios over 10 years. Which would you be most comfortable holding?", fr: "Des rendements plus élevés comportent généralement plus de risque. Les graphiques montrent des rendements annuels hypothétiques de quatre portefeuilles sur 10 ans. Lequel seriez-vous le plus à l'aise de détenir?",
    options: [o("p1", 0, "Portfolio A", "Portefeuille A"), o("p2", 4, "Portfolio B", "Portefeuille B"), o("p3", 6, "Portfolio C", "Portefeuille C"), o("p4", 10, "Portfolio D", "Portefeuille D")] },
];

// Illustrative figures for the question 13 / 15 charts (hypothetical, for comparing outcomes only).
export const Q13_OUTCOMES = [{ id: "r1", loss: 0, gain: 200 }, { id: "r2", loss: -200, gain: 500 }, { id: "r3", loss: -800, gain: 1200 }, { id: "r4", loss: -2000, gain: 2500 }];
export const Q15_SERIES: Record<string, number[]> = {
  p1: [1.5, 2, 1.5, 2, 1, 2, 1.5, 2, 1.5, 2],
  p2: [4, -2, 8, 5, -1, 7, 3, 6, -2, 5],
  p3: [8, -5, 11, 6, -3, 13, 4, 9, -4, 12],
  p4: [18, -14, 22, 9, -9, 25, 6, 20, -16, 24],
};

// ── Answers & scoring ────────────────────────────────────────────────────────
export interface IPData {
  owner: "primary" | "spouse" | "joint";
  planTypes: string[];
  answers: Record<string, string>;        // "q1" → option id
  override?: ProfileLevel | "";
  overrideReason?: string;
  advisorNotes?: string;
  completedOn?: string;                   // YYYY-MM-DD
  clientSignedOn?: string;
  advisorSignedOn?: string;
  result?: { complete: boolean; recommended: ProfileLevel | null; final: ProfileLevel | null; capacity: number; attitude: number };
}
export const emptyProfile = (): IPData => ({ owner: "primary", planTypes: [], answers: {}, override: "", overrideReason: "", advisorNotes: "", completedOn: "", clientSignedOn: "", advisorSignedOn: "" });

const findOpt = (n: number, id?: string) => QUESTIONS.find(q => q.n === n)?.options.find(x => x.id === id);
const pts = (a: Record<string, string>, n: number) => findOpt(n, a["q" + n])?.points ?? 0;

export const CAPACITY_QS = [4, 5, 6, 7, 8, 9];
export const ATTITUDE_QS = [10, 11, 12, 13, 14, 15];

export function capacityLevel(score: number): ProfileLevel { return score > 40 ? "aggressive" : score >= 26 ? "growth" : score >= 15 ? "balanced" : "income"; }
export function attitudeLevel(score: number): ProfileLevel { return score > 45 ? "aggressive" : score >= 31 ? "growth" : score >= 25 ? "balanced" : score >= 20 ? "income" : "safety"; }
const HORIZON: Record<string, ProfileLevel> = { h1: "safety", h2: "income", h3: "balanced", h4: "growth", h5: "aggressive" };
const KNOWLEDGE: Record<string, ProfileLevel> = { k1: "balanced", k2: "growth", k3: "growth", k4: "aggressive" };
const OBJECTIVE: Record<string, ProfileLevel> = { o1: "safety", o2: "income", o3: "balanced", o4: "growth", o5: "aggressive" };
const idx = (l: ProfileLevel) => PROFILE_LEVELS.indexOf(l);

export interface IPResult {
  capacity: number; attitude: number;
  factors: { key: "horizon" | "knowledge" | "objective" | "capacity" | "attitude"; level: ProfileLevel | null }[];
  complete: boolean; answered: number; total: number;
  recommended: ProfileLevel | null;        // most conservative of the five factors (null until all answered)
  limiting: string[];                      // factor keys that set the result
  final: ProfileLevel | null;              // advisor override if set, else recommended
}

export function scoreProfile(d: IPData): IPResult {
  const a = d.answers ?? {};
  const capacity = CAPACITY_QS.reduce((s, n) => s + pts(a, n), 0);
  const attitude = ATTITUDE_QS.reduce((s, n) => s + pts(a, n), 0);
  const capDone = CAPACITY_QS.every(n => a["q" + n]);
  const attDone = ATTITUDE_QS.every(n => a["q" + n]);
  const factors: IPResult["factors"] = [
    { key: "horizon", level: HORIZON[a.q1] ?? null },
    { key: "knowledge", level: KNOWLEDGE[a.q2] ?? null },
    { key: "objective", level: OBJECTIVE[a.q3] ?? null },
    { key: "capacity", level: capDone ? capacityLevel(capacity) : null },
    { key: "attitude", level: attDone ? attitudeLevel(attitude) : null },
  ];
  const answered = QUESTIONS.filter(q => a["q" + q.n]).length;
  const complete = factors.every(f => f.level) && answered === QUESTIONS.length;
  const recommended = complete ? PROFILE_LEVELS[Math.min(...factors.map(f => idx(f.level!)))] : null;
  const limiting = recommended ? factors.filter(f => f.level === recommended).map(f => f.key) : [];
  const final = (d.override && PROFILE_LEVELS.includes(d.override as ProfileLevel)) ? (d.override as ProfileLevel) : recommended;
  return { capacity, attitude, factors, complete, answered, total: QUESTIONS.length, recommended, limiting, final };
}

// ── Suggestions from the client file ─────────────────────────────────────────
export function suggestIncome(v: number | null | undefined): string | undefined {
  if (v == null || !(v >= 0)) return undefined;
  return v < 25000 ? "i1" : v < 50000 ? "i2" : v < 75000 ? "i3" : v < 100000 ? "i4" : v < 150000 ? "i5" : v < 200000 ? "i6" : v < 1000000 ? "i7" : "i8";
}
export function suggestNetWorth(v: number | null | undefined): string | undefined {
  if (v == null || !Number.isFinite(v)) return undefined;
  return v < 40000 ? "n1" : v < 100000 ? "n2" : v < 200000 ? "n3" : v < 500000 ? "n4" : v < 1000000 ? "n5" : "n6";
}
export function suggestAge(age: number | null | undefined): string | undefined {
  if (age == null || !(age >= 0)) return undefined;
  return age >= 65 ? "a1" : age >= 55 ? "a2" : age >= 35 ? "a3" : "a4";
}
