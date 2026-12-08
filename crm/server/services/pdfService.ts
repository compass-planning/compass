/**
 * pdfService.ts (CRM)
 * Renders an HTML string to a PDF with headless Chromium (puppeteer-core), same as Compass Planning.
 * puppeteer-core / @sparticuz/chromium are resolved at runtime from the root node_modules and are
 * deliberately not bundled by esbuild.
 */
declare const require: any;

let _browser: any = null;
let _exe: string | null = null;

function load(name: string): any {
  const n = name; // non-literal so the bundler leaves it alone
  return require(n);
}

async function executablePath(): Promise<string> {
  if (_exe) return _exe;
  const fs = load("fs");
  const sys = process.env.PUPPETEER_EXECUTABLE_PATH ?? "/usr/bin/chromium-browser";
  if (fs.existsSync(sys)) return (_exe = sys);
  try {
    const chromium = load("@sparticuz/chromium");
    return (_exe = await (chromium.default ?? chromium).executablePath());
  } catch {
    throw new Error("No Chromium executable found.");
  }
}

async function getBrowser(): Promise<any> {
  if (_browser) {
    try { await _browser.version(); return _browser; } catch { _browser = null; }
  }
  const pptr = load("puppeteer-core");
  _browser = await (pptr.default ?? pptr).launch({
    executablePath: await executablePath(),
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--disable-gpu", "--no-first-run", "--no-zygote", "--disable-extensions"],
  });
  return _browser;
}

const FOOTER =
  "This report is based on information and assumptions provided by you. It is intended as a guide only and does not constitute legal, tax, or investment advice. Projections are hypothetical and not a guarantee of future results. Please consult your tax advisor before implementing any strategies contained herein.";

export async function generatePdfFromHtml(html: string): Promise<Buffer> {
  const browser = await getBrowser();
  const page = await browser.newPage();
  try {
    const ready = html.replace("</head>", `<style>.report-toolbar{display:none!important;}body{padding-top:0!important;}</style></head>`);
    await page.setContent(ready, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await new Promise(r => setTimeout(r, 800));
    const pdf = await page.pdf({
      format: "Letter",
      printBackground: true,
      margin: { top: "15mm", bottom: "18mm", left: "10mm", right: "10mm" },
      displayHeaderFooter: true,
      headerTemplate: `<span></span>`,
      footerTemplate: `<div style="width:100%;font-size:7px;color:#9ca3af;padding:0 10mm;box-sizing:border-box;text-align:center;line-height:1.4;">${FOOTER}</div>`,
    });
    return Buffer.from(pdf);
  } finally {
    await page.close();
  }
}
