import { Router } from "express";
import { isAuthenticated } from "../auth/index.js";

/** GET /usd-cad → { rate, date, source } — latest USD→CAD from the Bank of Canada (cached 6h; falls back to the last good / default rate). */
const r = Router();
r.use(isAuthenticated);
let cache = { rate: 1.37, date: "default", source: "default", at: 0 };

r.get("/usd-cad", async (_req, res) => {
  if (Date.now() - cache.at > 6 * 3600 * 1000) {
    try {
      const resp = await fetch("https://www.bankofcanada.ca/valet/observations/FXUSDCAD/json?recent=1", { signal: AbortSignal.timeout(5000) });
      const j: any = await resp.json();
      const o = j?.observations?.[j.observations.length - 1];
      const rate = Number(o?.FXUSDCAD?.v);
      if (rate > 0.5 && rate < 3) cache = { rate, date: String(o.d), source: "Bank of Canada", at: Date.now() };
      else cache.at = Date.now() - 5 * 3600 * 1000; // retry in ~1h
    } catch {
      cache.at = Date.now() - 5 * 3600 * 1000;
    }
  }
  res.json({ rate: cache.rate, date: cache.date, source: cache.source });
});

export { r as fxRouter };
