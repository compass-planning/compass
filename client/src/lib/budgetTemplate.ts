// Household budget template — adapted from the Office of the Superintendent of Bankruptcy Canada
// "Budgeting Template" (v1.1). Keys are stable: saved budgets store amounts by key, so never rename one.

export type BudgetFreq = "weekly" | "biweekly" | "semimonthly" | "monthly" | "quarterly" | "semiannual" | "annual";

export const FREQUENCIES: { value: BudgetFreq; en: string; fr: string; perMonth: number; periodic: boolean }[] = [
  { value: "weekly",      en: "Every week",       fr: "Chaque semaine",      perMonth: 52 / 12, periodic: false },
  { value: "biweekly",    en: "Every 2 weeks",    fr: "Aux 2 semaines",      perMonth: 26 / 12, periodic: false },
  { value: "semimonthly", en: "Twice a month",    fr: "Deux fois par mois",  perMonth: 2,       periodic: false },
  { value: "monthly",     en: "Every month",      fr: "Chaque mois",         perMonth: 1,       periodic: false },
  { value: "quarterly",   en: "Every 3 months",   fr: "Aux 3 mois",          perMonth: 1 / 3,   periodic: true  },
  { value: "semiannual",  en: "Every 6 months",   fr: "Aux 6 mois",          perMonth: 1 / 6,   periodic: true  },
  { value: "annual",      en: "Every year",       fr: "Chaque année",        perMonth: 1 / 12,  periodic: true  },
];

export interface BudgetLineDef { key: string; en: string; fr: string; hint?: { en: string; fr: string }; other?: boolean; defaultFreq?: BudgetFreq }
export interface BudgetGroupDef { key: string; en: string; fr: string; lines: BudgetLineDef[] }

const OTHER = (key: string): BudgetLineDef => ({ key, en: "Other", fr: "Autre", other: true });

export const INCOME_LINES: BudgetLineDef[] = [
  { key: "inc_employment", en: "Employment income",            fr: "Revenu d'emploi" },
  { key: "inc_support",    en: "Spousal support, child support", fr: "Pension alimentaire (conjoint, enfants)" },
  { key: "inc_retirement", en: "Retirement income",            fr: "Revenu de retraite" },
  { key: "inc_assistance", en: "Social assistance",            fr: "Aide sociale" },
  OTHER("inc_other"),
];

export const EXPENSE_GROUPS: BudgetGroupDef[] = [
  { key: "housing", en: "Housing", fr: "Logement", lines: [
    { key: "h_rent",      en: "Rent, mortgage",                               fr: "Loyer, hypothèque" },
    { key: "h_tax",       en: "Property taxes, condo fees",                   fr: "Taxes foncières, frais de copropriété" },
    { key: "h_insurance", en: "House, tenant insurance",                      fr: "Assurance habitation, locataire" },
    { key: "h_repairs",   en: "Repairs, maintenance, furniture, appliances",  fr: "Réparations, entretien, meubles, électroménagers" },
    { key: "h_utilities", en: "Utilities", fr: "Services publics", hint: { en: "electricity, gas, oil, propane, water", fr: "électricité, gaz, mazout, propane, eau" } },
    { key: "h_phone",     en: "Phone, internet, TV",                          fr: "Téléphone, Internet, télévision" },
    OTHER("h_other"),
  ] },
  { key: "food", en: "Food", fr: "Alimentation", lines: [
    { key: "f_groceries",   en: "Food purchased from stores",      fr: "Aliments achetés en magasin" },
    { key: "f_restaurants", en: "Food purchased from restaurants", fr: "Repas au restaurant" },
  ] },
  { key: "transport", en: "Transportation", fr: "Transport", lines: [
    { key: "t_loan",        en: "Vehicle loan or lease payments",   fr: "Prêt ou location de véhicule" },
    { key: "t_insurance",   en: "Vehicle insurance",                fr: "Assurance automobile" },
    { key: "t_fuel",        en: "Fuel",                             fr: "Carburant" },
    { key: "t_maintenance", en: "Maintenance, repairs, plate renewal", fr: "Entretien, réparations, immatriculation" },
    { key: "t_parking",     en: "Parking",                          fr: "Stationnement" },
    { key: "t_public",      en: "Public transportation", fr: "Transport en commun", hint: { en: "bus, train, taxi, etc.", fr: "autobus, train, taxi, etc." } },
    OTHER("t_other"),
  ] },
  { key: "family", en: "Family", fr: "Famille", lines: [
    { key: "fa_childcare", en: "Childcare",                        fr: "Garde d'enfants" },
    { key: "fa_support",   en: "Spousal support",                  fr: "Pension alimentaire (conjoint)" },
    { key: "fa_childsupport", en: "Child support",                 fr: "Pension alimentaire (enfants)" },
    { key: "fa_allowance", en: "Children's allowance",             fr: "Argent de poche des enfants" },
    OTHER("fa_other"),
  ] },
  { key: "lifestyle", en: "Lifestyle", fr: "Style de vie", lines: [
    { key: "l_entertainment", en: "Entertainment, sports",                    fr: "Divertissements, sports" },
    { key: "l_recreation",    en: "Recreation",                               fr: "Loisirs" },
    { key: "l_vices",         en: "Tobacco, alcohol, marijuana, gambling",    fr: "Tabac, alcool, marijuana, jeux de hasard" },
    { key: "l_vacation",      en: "Vacation",                                 fr: "Vacances" },
    OTHER("l_other"),
  ] },
  { key: "personal", en: "Personal Care", fr: "Soins personnels", lines: [
    { key: "p_clothing", en: "Clothing",                          fr: "Vêtements" },
    { key: "p_laundry",  en: "Laundry, dry cleaning",             fr: "Buanderie, nettoyage à sec" },
    { key: "p_hair",     en: "Haircuts, cosmetics, toiletries",   fr: "Coiffeur, cosmétiques, articles de toilette" },
    OTHER("p_other"),
  ] },
  { key: "health", en: "Health", fr: "Santé", lines: [
    { key: "he_medical",   en: "Medical, dental",                 fr: "Frais médicaux, dentaires" },
    { key: "he_insurance", en: "Various insurance", fr: "Assurances diverses", hint: { en: "life, medical, etc.", fr: "vie, maladie, etc." } },
    OTHER("he_other"),
  ] },
  { key: "misc", en: "Miscellaneous", fr: "Divers", lines: [
    { key: "m_lit",       en: "Payments to LIT / estate",                    fr: "Paiements au syndic / à la succession" },
    { key: "m_student",   en: "Student loan repayment",                      fr: "Remboursement de prêt étudiant" },
    { key: "m_education", en: "Education and professional development",      fr: "Éducation et perfectionnement professionnel" },
    { key: "m_fees",      en: "Various fees", fr: "Frais divers", hint: { en: "bank, legal, etc.", fr: "bancaires, juridiques, etc." } },
    { key: "m_gifts",     en: "Gifts, donations",                            fr: "Cadeaux, dons" },
    { key: "m_pet",       en: "Pet", fr: "Animaux de compagnie", hint: { en: "food, vet, etc.", fr: "nourriture, vétérinaire, etc." }, defaultFreq: "monthly" },
    OTHER("m_other"),
  ] },
];

export const SAVINGS_LINES: BudgetLineDef[] = [
  { key: "s_emergency", en: "Emergency fund",  fr: "Fonds d'urgence" },
  { key: "s_goals",     en: "Financial goals", fr: "Objectifs financiers" },
];

export interface BudgetLine { amount?: number | null; freq?: BudgetFreq | ""; detail?: string }
export interface BudgetData { period?: BudgetFreq; lines: Record<string, BudgetLine> }

export const perMonth = (f?: string) => FREQUENCIES.find(x => x.value === f)?.perMonth ?? 0;
export const isPeriodicFreq = (f?: string) => !!FREQUENCIES.find(x => x.value === f)?.periodic;
export const monthlyOf = (l?: BudgetLine) => (l && l.freq && Number(l.amount) > 0) ? Number(l.amount) * perMonth(l.freq) : 0;

export const ALL_KEYS = new Set<string>([
  ...INCOME_LINES.map(l => l.key), ...SAVINGS_LINES.map(l => l.key), ...EXPENSE_GROUPS.flatMap(g => g.lines.map(l => l.key)),
]);
