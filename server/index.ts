import "dotenv/config";
import express from "express";

process.on("unhandledRejection", (reason) => { console.error("[unhandledRejection]", reason); });
process.on("uncaughtException",  (err)    => { console.error("[uncaughtException]", err); });

import cors            from "cors";
import helmet          from "helmet";
import rateLimit       from "express-rate-limit";
import path            from "path";
import fs              from "fs";
import { createRequire } from "module";
import { fileURLToPath } from "url";
import { pool, poolCA, poolUS, jurisdictionStore } from "./db/index.js";
import { startAiAutoScheduler } from "./aiAuto.js";
import { authRouter }       from "./routes/auth.js";
import { subscriptionsRouter } from "./routes/subscriptions.js";
import { adminRouter }         from "./routes/admin.js";
import { clientsRouter }    from "./routes/clients.js";
import { corporateRouter }  from "./routes/corporate.js";
import { incomeRouter }     from "./routes/income.js";
import { fxRouter }         from "./routes/fx.js";
import { financialRouter }  from "./routes/financial.js";
import { simulateRouter }   from "./routes/simulate.js";
import { simulationRouter } from "./routes/simulation.js";
import { reportsRouter }    from "./routes/reports.js";
import { taxRouter }        from "./routes/tax.js";
import { usTaxRouter }      from "./routes/us-tax.js";
import { lettersRouter }    from "./routes/letters.js";
import { goalsRouter }      from "./routes/goals.js";
import { pensionRouter }    from "./routes/pension.js";
import aiVoiceRouter        from "./routes/ai-voice.js";
import { auditRouter }        from "./routes/audit.js";
import { privacyRouter }      from "./routes/privacy.js";
import { healthAlertsRouter } from "./routes/health-alerts.js";
import { httpLogger, logger } from "./logger.js";
import supportRouter from "./routes/support.js";
import { startMonitor } from "./lib/monitor.js";
import { safeMsg, AppError } from "./lib/errorUtils.js";
import { planningRouter }   from "./planning/routes.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT      = parseInt(process.env.PORT ?? "8080", 10);

// ── Startup migrations (idempotent) ───────────────────────────────────────────
async function runMigrations() {
  const migrations = [
    `ALTER TABLE retirement_projections ADD COLUMN IF NOT EXISTS tfsa_contributions_made decimal(15,2)`,
    `ALTER TABLE education_savings ADD COLUMN IF NOT EXISTS plan_type text DEFAULT 'individual'`,
    `ALTER TABLE education_savings ADD COLUMN IF NOT EXISTS plan_group text`,
    `ALTER TABLE education_savings ADD COLUMN IF NOT EXISTS plan_owner text DEFAULT 'primary'`,
    `ALTER TABLE pension_plans ADD COLUMN IF NOT EXISTS contribution_start_age integer`,
    `ALTER TABLE pension_plans ADD COLUMN IF NOT EXISTS no_longer_contributing boolean DEFAULT false`,
    `ALTER TABLE pension_plans ADD COLUMN IF NOT EXISTS avg_annual_return decimal(5,2)`,
    `ALTER TABLE pension_plans ADD COLUMN IF NOT EXISTS annual_contribution decimal(15,2)`,
    `ALTER TABLE pension_plans ALTER COLUMN accrual_rate TYPE numeric(9,4)`,
    `ALTER TABLE pension_plans ALTER COLUMN employer_match_pct TYPE numeric(9,4)`,
    `ALTER TABLE pension_plans ALTER COLUMN indexing_rate TYPE numeric(9,4)`,
    `ALTER TABLE pension_plans ALTER COLUMN survivor_benefit_pct TYPE numeric(9,4)`,
    `ALTER TABLE retirement_projections ADD COLUMN IF NOT EXISTS person TEXT DEFAULT 'primary'`,
    `ALTER TABLE retirement_projections ADD COLUMN IF NOT EXISTS account_ids jsonb`,
    `ALTER TABLE retirement_projections ADD COLUMN IF NOT EXISTS rrif_balance numeric(15,2)`,
    `ALTER TABLE retirement_projections ADD COLUMN IF NOT EXISTS us_pretax_balance numeric(15,2)`,
    `ALTER TABLE retirement_projections ADD COLUMN IF NOT EXISTS meltdown_scenario_ids jsonb`,
    `ALTER TABLE retirement_projections ADD COLUMN IF NOT EXISTS pension_start_age integer`,
    `ALTER TABLE retirement_projections ADD COLUMN IF NOT EXISTS pension_indexed boolean DEFAULT false`,
    `CREATE TABLE IF NOT EXISTS meltdown_scenarios (
  id serial PRIMARY KEY,
  client_id integer NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  person text NOT NULL DEFAULT 'primary',
  name text NOT NULL,
  description text,
  allocations jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamp DEFAULT now(),
  updated_at timestamp DEFAULT now()
)`,
    `ALTER TABLE ai_recommendations ADD COLUMN IF NOT EXISTS run_id TEXT`,
    `ALTER TABLE clients ADD COLUMN IF NOT EXISTS spouse_pension_type TEXT`,
    `ALTER TABLE clients ADD COLUMN IF NOT EXISTS client_type TEXT NOT NULL DEFAULT 'personal'`,
    `CREATE TABLE IF NOT EXISTS income_sources (
      id serial PRIMARY KEY, client_id integer NOT NULL, owner text NOT NULL DEFAULT 'primary', source_type text NOT NULL,
      label text, annual_amount numeric(14,2) NOT NULL, taxability text NOT NULL DEFAULT 'fully_taxable',
      start_age integer, end_age integer, indexed_to_inflation boolean NOT NULL DEFAULT false,
      is_survivor_benefit boolean NOT NULL DEFAULT false, survivor_percentage numeric(5,2), notes text,
      source_account_id integer, source_account_name text, profile_synced text, created_at timestamp DEFAULT now())`,
    `CREATE INDEX IF NOT EXISTS income_sources_client_idx ON income_sources (client_id)`,
    `ALTER TABLE income_sources ADD COLUMN IF NOT EXISTS source_account_id integer`,
    `ALTER TABLE income_sources ADD COLUMN IF NOT EXISTS source_account_name text`,
    `CREATE TABLE IF NOT EXISTS corporate_profiles (
      client_id INTEGER PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
      legal_name TEXT, operating_name TEXT, business_number TEXT, incorporation_date TEXT, province TEXT, industry TEXT,
      employees INTEGER, website TEXT, address TEXT, city TEXT, postal_code TEXT,
      status TEXT NOT NULL DEFAULT 'active', notes TEXT, updated_at TIMESTAMP DEFAULT NOW()
    )`,
    `CREATE TABLE IF NOT EXISTS corporate_contacts (
      id SERIAL PRIMARY KEY, client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      name TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'owner', title TEXT, email TEXT, phone TEXT,
      ownership_pct NUMERIC(6,2), linked_client_id INTEGER, notes TEXT, created_at TIMESTAMP DEFAULT NOW()
    )`,
    `CREATE INDEX IF NOT EXISTS corporate_contacts_client_idx ON corporate_contacts(client_id)`,
    `CREATE TABLE IF NOT EXISTS corporate_policies (
      id SERIAL PRIMARY KEY, client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      policy_type TEXT NOT NULL DEFAULT 'key_person', carrier TEXT, policy_number TEXT, insured_name TEXT,
      coverage_amount NUMERIC(14,2), premium NUMERIC(12,2), premium_frequency TEXT DEFAULT 'monthly',
      policy_owner TEXT, beneficiary TEXT, start_date TEXT, renewal_date TEXT,
      status TEXT NOT NULL DEFAULT 'active', notes TEXT, created_at TIMESTAMP DEFAULT NOW()
    )`,
    `CREATE INDEX IF NOT EXISTS corporate_policies_client_idx ON corporate_policies(client_id)`,
    `ALTER TABLE clients ADD COLUMN IF NOT EXISTS jurisdiction TEXT NOT NULL DEFAULT 'CA'`,
    `ALTER TABLE clients ADD COLUMN IF NOT EXISTS us_state TEXT`,
    `ALTER TABLE clients ADD COLUMN IF NOT EXISTS filing_status TEXT`,
    `ALTER TABLE clients ADD COLUMN IF NOT EXISTS birth_year INTEGER`,
    `ALTER TABLE clients ADD COLUMN IF NOT EXISTS preferred_language TEXT NOT NULL DEFAULT 'en'`,
    `ALTER TABLE debt_entries ADD COLUMN IF NOT EXISTS institution TEXT`,
    `ALTER TABLE household_expenses ADD COLUMN IF NOT EXISTS owner TEXT NOT NULL DEFAULT 'joint'`,
    `CREATE TABLE IF NOT EXISTS client_ai_auto (client_id integer PRIMARY KEY NOT NULL, enabled boolean NOT NULL DEFAULT true, status text NOT NULL DEFAULT 'idle', last_signature text, last_run_at timestamp, last_error text, runs_day date, runs_today integer NOT NULL DEFAULT 0, started_at timestamp, updated_at timestamp NOT NULL DEFAULT now())`,
    `ALTER TABLE ai_recommendations ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'manual'`,
    `CREATE TABLE IF NOT EXISTS client_budgets (client_id integer PRIMARY KEY NOT NULL, data jsonb NOT NULL DEFAULT '{}'::jsonb, updated_at timestamptz NOT NULL DEFAULT now())`,
    `CREATE TABLE IF NOT EXISTS client_investor_profiles (id serial PRIMARY KEY, client_id integer NOT NULL, data jsonb NOT NULL DEFAULT '{}'::jsonb, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now())`,
    `CREATE INDEX IF NOT EXISTS client_investor_profiles_client_idx ON client_investor_profiles (client_id)`,
    `ALTER TABLE debt_entries ADD COLUMN IF NOT EXISTS credit_limit decimal(15,2)`,
    // ── Subscription columns ────────────────────────────────────────────────
    `ALTER TABLE users DROP COLUMN IF EXISTS role`,
    `ALTER TABLE users DROP COLUMN IF EXISTS level`,
    `ALTER TABLE users DROP COLUMN IF EXISTS ga_id`,
    `ALTER TABLE users DROP COLUMN IF EXISTS agent_id`,
    `ALTER TABLE users DROP COLUMN IF EXISTS agency`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS subscription_tier TEXT NOT NULL DEFAULT 'trial'`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS subscription_status TEXT NOT NULL DEFAULT 'trialing'`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS stripe_customer_id TEXT`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS stripe_subscription_id TEXT`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS trial_ends_at TIMESTAMPTZ`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS current_period_end TIMESTAMPTZ`,
    // ── Admin tables ────────────────────────────────────────────────────────────
    `CREATE TABLE IF NOT EXISTS admin_users (
      id            SERIAL PRIMARY KEY,
      email         TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      name          TEXT NOT NULL,
      role          TEXT NOT NULL DEFAULT 'support',
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    `CREATE TABLE IF NOT EXISTS support_tickets (
      id           SERIAL PRIMARY KEY,
      user_id      INTEGER REFERENCES users(id) ON DELETE SET NULL,
      user_email   TEXT,
      subject      TEXT NOT NULL,
      body         TEXT NOT NULL,
      status       TEXT NOT NULL DEFAULT 'open',
      priority     TEXT NOT NULL DEFAULT 'normal',
      assigned_to  INTEGER REFERENCES admin_users(id) ON DELETE SET NULL,
      resolved_at  TIMESTAMPTZ,
      notes        TEXT,
      created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    `CREATE INDEX IF NOT EXISTS support_tickets_user_id_idx ON support_tickets(user_id)`,
    `CREATE INDEX IF NOT EXISTS support_tickets_status_idx  ON support_tickets(status)`,
    // ── Missing tables ──────────────────────────────────────────────────────────
    `CREATE TABLE IF NOT EXISTS ltc_analyses (
      id         SERIAL PRIMARY KEY,
      client_id  INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      plan_id    INTEGER REFERENCES financial_plans(id) ON DELETE CASCADE,
      data       JSONB NOT NULL DEFAULT '{}',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    `CREATE TABLE IF NOT EXISTS di_analyses (
      id         SERIAL PRIMARY KEY,
      client_id  INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      plan_id    INTEGER REFERENCES financial_plans(id) ON DELETE CASCADE,
      data       JSONB NOT NULL DEFAULT '{}',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    `CREATE TABLE IF NOT EXISTS saved_reports (
      id           SERIAL PRIMARY KEY,
      client_id    INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      plan_id      INTEGER REFERENCES financial_plans(id) ON DELETE CASCADE,
      advisor_id   INTEGER,
      title        TEXT NOT NULL,
      locale       TEXT NOT NULL DEFAULT 'en',
      sections     JSONB NOT NULL DEFAULT '[]',
      html_content TEXT,
      generated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    `ALTER TABLE saved_reports ADD COLUMN IF NOT EXISTS html_content TEXT`,
    `ALTER TABLE saved_reports ADD COLUMN IF NOT EXISTS advisor_id INTEGER`,
    `ALTER TABLE clients ADD COLUMN IF NOT EXISTS preferred_language TEXT NOT NULL DEFAULT 'en'`,
    `ALTER TABLE debt_entries ADD COLUMN IF NOT EXISTS institution TEXT`,
    `ALTER TABLE household_expenses ADD COLUMN IF NOT EXISTS owner TEXT NOT NULL DEFAULT 'joint'`,
    `CREATE TABLE IF NOT EXISTS client_ai_auto (client_id integer PRIMARY KEY NOT NULL, enabled boolean NOT NULL DEFAULT true, status text NOT NULL DEFAULT 'idle', last_signature text, last_run_at timestamp, last_error text, runs_day date, runs_today integer NOT NULL DEFAULT 0, started_at timestamp, updated_at timestamp NOT NULL DEFAULT now())`,
    `ALTER TABLE ai_recommendations ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'manual'`,
    `CREATE TABLE IF NOT EXISTS client_budgets (client_id integer PRIMARY KEY NOT NULL, data jsonb NOT NULL DEFAULT '{}'::jsonb, updated_at timestamptz NOT NULL DEFAULT now())`,
    `CREATE TABLE IF NOT EXISTS client_investor_profiles (id serial PRIMARY KEY, client_id integer NOT NULL, data jsonb NOT NULL DEFAULT '{}'::jsonb, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now())`,
    `CREATE INDEX IF NOT EXISTS client_investor_profiles_client_idx ON client_investor_profiles (client_id)`,
    `ALTER TABLE debt_entries ADD COLUMN IF NOT EXISTS credit_limit decimal(15,2)`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS province TEXT`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS locale TEXT NOT NULL DEFAULT 'en'`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_secret TEXT`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_enabled BOOLEAN NOT NULL DEFAULT false`,
    `CREATE TABLE IF NOT EXISTS audit_log (
      id                 SERIAL PRIMARY KEY,
      user_id            INTEGER,
      user_email         TEXT,
      action             TEXT NOT NULL,
      resource_type      TEXT,
      resource_id        INTEGER,
      client_id          INTEGER,
      external_processor TEXT,
      data_categories    TEXT,
      purpose_code       TEXT,
      record_count       INTEGER,
      ip_address         TEXT,
      user_agent         TEXT,
      correlation_id     TEXT,
      outcome            TEXT NOT NULL DEFAULT 'success',
      error_message      TEXT,
      created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    `CREATE INDEX IF NOT EXISTS audit_log_client_id_idx ON audit_log(client_id)`,
    `CREATE INDEX IF NOT EXISTS audit_log_action_idx ON audit_log(action)`,
    `CREATE INDEX IF NOT EXISTS audit_log_created_at_idx ON audit_log(created_at)`,
    `CREATE INDEX IF NOT EXISTS audit_log_external_processor_idx ON audit_log(external_processor)`,
    `CREATE TABLE IF NOT EXISTS saved_reports (
      id            SERIAL PRIMARY KEY,
      client_id     INTEGER NOT NULL,
      title         TEXT NOT NULL,
      locale        TEXT NOT NULL DEFAULT 'en',
      sections      TEXT NOT NULL DEFAULT 'all',
      html_content  TEXT NOT NULL,
      generated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      advisor_id    INTEGER
    )`,
    `CREATE INDEX IF NOT EXISTS saved_reports_client_idx ON saved_reports(client_id)`,
        // ── Consent / privacy columns ────────────────────────────────────────────
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS consent_data_processing BOOLEAN NOT NULL DEFAULT false`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS consent_marketing BOOLEAN NOT NULL DEFAULT false`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS consent_crm_sharing BOOLEAN NOT NULL DEFAULT false`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS consent_updated_at TIMESTAMPTZ`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS purge_requested_at TIMESTAMPTZ`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS purge_at TIMESTAMPTZ`,
    // ── Auth / TOTP columns ──────────────────────────────────────────────────
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verify_code TEXT`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verify_expires TIMESTAMPTZ`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_pending_secret TEXT`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_enabled_at TIMESTAMPTZ`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_recovery_codes TEXT`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_code TEXT`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_code_expires TIMESTAMPTZ`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS firebase_uid TEXT`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS must_reset_password BOOLEAN NOT NULL DEFAULT false`,
    // ── Account type ──────────────────────────────────────────────────────────
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS account_type TEXT NOT NULL DEFAULT 'solo'`,
  ];

  // ── Data-fix migrations (parameterised, run separately) ───────────────────
  // Reassign orphaned test clients to their advisor owner.
  // This is idempotent: if the client already belongs to the advisor, nothing changes.
  const dataFixes: Array<{ sql: string; params: any[] }> = [
    {
      // Reassign any clients whose user_id no longer has a users row (orphaned)
      // to the first advisor account found, so the advisor can access them.
      sql: `
        UPDATE clients c
        SET user_id = (
          SELECT u.id FROM users u WHERE u.account_type = 'advisor' ORDER BY u.id LIMIT 1
        )
        WHERE NOT EXISTS (SELECT 1 FROM users WHERE id = c.user_id)
          AND EXISTS (SELECT 1 FROM users WHERE account_type = 'advisor')
      `,
      params: [],
    },
  ];
  for (const sql of migrations) {
    for (const p of [poolCA, ...(process.env.DATABASE_URL_US ? [poolUS] : [])]) {
      try { await p.query(sql); }
      catch (e: any) { console.error("[migration]", e.message); }  // ← Item 1: no sql in log (may contain PII via params)
    }
  }
  for (const fix of dataFixes) {
    try { await poolCA.query(fix.sql, fix.params); }
    catch (e: any) { console.error("[data-fix]", e.message); }
  }
  console.log("[migrations] done");
}

const app = express();

// ── Item 2a: Helmet — security headers ────────────────────────────────────────
app.set("trust proxy", 1); // Required for rate limiting behind Fly.io proxy

// ── Helmet / CSP ──────────────────────────────────────────────────────────────
// scriptSrc: no unsafe-inline or unsafe-eval in production.
// Vite's built output uses external <script type="module"> files only — no
// inline scripts needed. unsafe-eval was a dev-HMR artifact; drop it in prod.
// Scripts loaded from gstatic/google for reCAPTCHA
// styleSrc keeps unsafe-inline because CSS-in-JS (Tailwind) injects style tags;
// removing it requires a nonce pipeline that isn't worth the complexity here.
const IS_DEV = process.env.NODE_ENV !== "production";

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc:  ["'self'"],
      scriptSrc:   [
        "'self'",
        "https://www.gstatic.com",
        "https://recaptcha.net",
        "https://www.google.com",
        // unsafe-inline/eval only in dev (Vite HMR). Never in production.
        ...(IS_DEV ? ["'unsafe-inline'", "'unsafe-eval'"] : []),
      ],
      styleSrc:    ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      imgSrc:      ["'self'", "data:", "blob:"],
      connectSrc:  [
        "'self'",
        "blob:",
        "https://identitytoolkit.googleapis.com",
        "https://securetoken.googleapis.com",
        "https://www.googleapis.com",
        "https://www.google.com",
        "https://recaptcha.net",
        "https://recaptcha.google.com",
        // Anthropic API (AI plan generation)
        "https://api.anthropic.com",
      ],
      frameSrc:    ["'self'"],
      fontSrc:     ["'self'", "data:", "https://fonts.gstatic.com"],
      objectSrc:   ["'none'"],
      baseUri:     ["'self'"],           // prevents base tag hijacking
      formAction:  ["'self'"],           // prevents form hijacking to external URLs
      upgradeInsecureRequests: IS_DEV ? null : [],
    },
  },
  crossOriginEmbedderPolicy: false,   // needed for blob: report windows
}));

// ── Request logging (pino) ───────────────────────────────────────────────────────
app.use(httpLogger);

// ── Compass CRM ────────────────────────────────────────────────────────────────
// Compass CRM is a separate app in ./crm (own dependencies, own login, own Postgres
// schema "crm") served by this same server and the same Fly app:
//   /crm/*      → CRM web client (login, register, app)
//   /api/crm/*  → CRM API (session cookie auth, independent of Compass Planning's JWT)
// Mounted BEFORE Compass's CORS / body parsers / rate limiters — the CRM brings its own.
// It starts in the background after the server is listening; Compass Planning never
// depends on it, and a CRM failure is logged, not fatal.
let crmApi:    express.RequestHandler | null = null;
let crmClient: express.RequestHandler | null = null;
app.use("/api/crm", (req, res, next) =>
  crmApi ? crmApi(req, res, next) : res.status(503).json({ message: "Compass CRM is not available" }));
app.use("/crm", (req, res, next) =>
  crmClient ? crmClient(req, res, next) : res.status(503).type("text/plain").send("Compass CRM is not available"));

async function startCrm() {
  if (process.env.CRM_ENABLED === "false") { logger.info("Compass CRM disabled (CRM_ENABLED=false)"); return; }
  const bundle = path.resolve(process.cwd(), "crm/dist/server.cjs");
  if (!fs.existsSync(bundle)) {
    logger.warn({ bundle }, "Compass CRM bundle not found — run `npm run build:crm`; /crm is disabled");
    return;
  }
  try {
    const crm  = createRequire(import.meta.url)(bundle);
    const app_ = await crm.createCrmApp();
    crmApi    = crm.crmApiHandler(app_);
    crmClient = crm.crmStaticHandler();
    logger.info("Compass CRM mounted at /crm");
  } catch (err) {
    logger.error({ err }, "Compass CRM failed to start — Compass Planning is unaffected");
  }
}

// ── Item 2b: CORS — locked to configured origin ────────────────────────────────
const allowedOrigins = [
  process.env.CLIENT_URL ?? "http://localhost:5173",
  process.env.CUSTOM_DOMAIN,
  // Always allow the canonical domains
  "https://compassplanning.app",
  "https://www.compassplanning.app",
  "https://compass-feaspq.fly.dev",
].filter(Boolean) as string[];

app.use(cors({
  origin: (origin, cb) => {
    // Allow requests with no origin (mobile apps, curl, server-to-server)
    if (!origin || allowedOrigins.includes(origin)) return cb(null, true);
    cb(new Error(`CORS: origin ${origin} not allowed`));
  },
  credentials: true,
}));

// ── Item 4: Body limit — 1 MB (was 10 MB) ─────────────────────────────────────
// Audio uploads use multipart/form-data via multer and are unaffected.
// ── Stripe webhook — must receive raw body before express.json parses it ─────
app.use("/api/subscription/webhook", express.raw({ type: "application/json" }));

app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true, limit: "1mb" }));

// ── Item 2c: Rate limiting ─────────────────────────────────────────────────────
// Global limiter — generous ceiling, stops runaway clients
const globalLimiter = rateLimit({
  windowMs:          15 * 60 * 1000,  // 15 minutes
  max:               1500,
  standardHeaders:   true,
  legacyHeaders:     false,
  message:           { message: "Too many requests, please try again later." },
  // Offices share one public IP: count signed-in traffic per session token, everything else per IP.
  keyGenerator: (req: any) => {
    const h = req.headers?.authorization;
    if (typeof h === "string" && h.startsWith("Bearer ")) {
      const sig = h.slice(7).split(".")[2];
      if (sig) return `t:${sig.slice(0, 32)}`;
    }
    return req.ip ?? "unknown";
  },
});

// Auth limiter — tight, stops brute force on login/register/forgot
const authLimiter = rateLimit({
  windowMs:          15 * 60 * 1000,  // 15 minutes
  max:               20,              // 20 failed attempts per account+IP per 15 min (per-account lockout is separate)
  skip: (req) => req.path === "/me" || req.path === "/me/profile",  // don't rate-limit profile reads
  standardHeaders:   true,
  legacyHeaders:     false,
  message:           { message: "Too many authentication attempts. Please wait 15 minutes." },
  skipSuccessfulRequests: true,       // only count failures
  // Key on IP + email so one person's failures never block colleagues on the same office network
  keyGenerator: (req: any) => `${req.ip ?? "unknown"}|${String(req.body?.email ?? "").trim().toLowerCase()}`,
});
// Whole-IP backstop for credential stuffing across many accounts (high enough for a busy office)
const authIpLimiter = rateLimit({
  windowMs:          15 * 60 * 1000,
  max:               300,
  skip: (req) => req.path === "/me" || req.path === "/me/profile",
  standardHeaders:   true,
  legacyHeaders:     false,
  message:           { message: "Too many authentication attempts from this network. Please wait 15 minutes." },
  skipSuccessfulRequests: true,
});

// AI limiter — Whisper + Claude calls are expensive
const aiLimiter = rateLimit({
  windowMs:          60 * 1000,       // 1 minute
  max:               10,
  standardHeaders:   true,
  legacyHeaders:     false,
  message:           { message: "AI rate limit reached. Please wait a moment." },
});

app.use(globalLimiter);
// Only rate-limit actual auth actions, not profile reads
app.use("/api/auth/login", authLimiter, authIpLimiter);
app.use("/api/auth/register", authLimiter, authIpLimiter);
app.use("/api/auth/forgot", authLimiter, authIpLimiter);
app.use("/api/ai",   aiLimiter);

// ── Jurisdiction context middleware ────────────────────────────────────────────
app.use((req: any, _res: any, next: any) => {
  let jur: "CA" | "US" = "CA";
  try {
    const h = req.headers.authorization;
    if (h?.startsWith("Bearer ")) {
      const raw = h.slice(7).split(".")[1];
      if (raw) {
        const payload = JSON.parse(Buffer.from(raw, "base64url").toString());
        if (payload.jur === "US") jur = "US";
      }
    }
  } catch { /* ignore — defaults to CA */ }
  jurisdictionStore.run(jur, next);
});

// ── Routes ─────────────────────────────────────────────────────────────────────
app.get("/api/health",    (_req, res) => res.json({ ok: true }));
app.use("/api/auth",      authRouter);
app.use("/api/audit",         auditRouter);
app.use("/api/privacy",       privacyRouter);
app.use("/api/support",       supportRouter);
app.use("/api/health-alerts", healthAlertsRouter);
app.use("/api/subscription", subscriptionsRouter);
app.use("/api/admin",        adminRouter);
app.use("/api",           goalsRouter);
app.use("/api",           incomeRouter);
app.use("/api/fx",        fxRouter);
app.use("/api",           pensionRouter);
app.use("/api/tax",       taxRouter);
app.use("/api/us-tax",    usTaxRouter);
app.use("/api",           financialRouter);
app.use("/api/clients",   clientsRouter);
app.use("/api/corporate", corporateRouter);
app.use("/api",           simulateRouter);
app.use("/api",           simulationRouter);
app.use("/api/reports",   reportsRouter);
app.use("/api",           lettersRouter);
app.use("/api/ai",        aiVoiceRouter);
app.use("/api/planning",  planningRouter);

// ── Microsoft publisher-domain verification ───────────────────────────────────
// Azure fetches https://<domain>/.well-known/microsoft-identity-association.json and expects the
// app registration's client ID. Served dynamically from MICROSOFT_CLIENT_ID so no file is needed.
app.get("/.well-known/microsoft-identity-association.json", (_req, res) => {
  const id = process.env.MICROSOFT_CLIENT_ID;
  if (!id) { res.status(404).json({ message: "Not configured" }); return; }
  res.type("application/json").json({ associatedApplications: [{ applicationId: id }] });
});

// ── Static (production) ────────────────────────────────────────────────────────
if (process.env.NODE_ENV === "production") {
  const dist = path.join(__dirname, "../client");
  app.use(express.static(dist, {
    setHeaders: (res, filePath) => {
      if (filePath.endsWith(".js"))  res.setHeader("Content-Type", "application/javascript");
      if (filePath.endsWith(".css")) res.setHeader("Content-Type", "text/css");
    },
  }));
  // Public legal pages (static HTML, no sign-in needed) — used by Compass Planning, Compass CRM
  // and the Google / Microsoft OAuth consent screens.
  app.get("/legal/privacy", (_req, res) => res.sendFile(path.join(dist, "legal/privacy.html")));
  app.get("/legal/terms",   (_req, res) => res.sendFile(path.join(dist, "legal/terms.html")));
  // Admin portal — served from public/admin.html in the client build output
  app.get("/admin", (_req, res) => res.sendFile(path.join(dist, "admin.html")));

  app.get("*", (req, res) => {
    if (req.path.startsWith("/api/")) { res.status(404).json({ message: "Not found" }); return; }
    if (req.path.includes("."))       { res.status(404).send("Not found"); return; }
    res.sendFile(path.join(dist, "index.html"));
  });
}

// ── Global JSON error handler ───────────────────────────────────────────────
// Ensures unhandled Express errors return JSON, not HTML error pages.
// Logs full details server-side; sends only safe messages to the client.
app.use((err: any, req: any, res: any, next: any) => {
  if (res.headersSent) return next(err);
  const status = err instanceof AppError ? err.statusCode : (err.status || err.statusCode || 500);
  logger.error({ err, path: req.path, method: req.method }, "[global-error-handler]");
  if (req.path.startsWith("/api/")) {
    return res.status(status).json({ message: safeMsg(err) });
  }
  next(err);
});

runMigrations().then(() => {
  app.listen(PORT, "0.0.0.0", () => logger.info({ port: PORT }, "FP server started"));
  startAiAutoScheduler();
  void startCrm();
  void startMonitor(Number(PORT));
});

export default app;

