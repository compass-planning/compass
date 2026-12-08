import { storage } from "../storage";

/**
 * Who a report is "from": the company name (the General Manager's company) and the advisor.
 * Advisor = the client's assigned advisor, falling back to the logged-in staff member.
 * Stored on the request so the generator can be primed immediately before it runs.
 */
export async function loadReportContext(req: any, client: any): Promise<{ firm: string; advisor: any | null }> {
  const sessionStaffId = req.session?.staffId;
  const me = sessionStaffId ? await storage.getStaffMember(sessionStaffId) : undefined;
  const companyId = (client as any)?.companyId ?? me?.companyId;
  const company = companyId ? await storage.getCompany(companyId) : undefined;
  let adv: any = me;
  if ((client as any)?.advisorId && (client as any).advisorId !== me?.id) {
    adv = (await storage.getStaffMember((client as any).advisorId)) ?? me;
  }
  const advisor = adv
    ? { firstName: adv.firstName, lastName: adv.lastName, email: adv.email, phone: adv.phone ?? undefined, title: (adv as any).title ?? undefined }
    : null;
  const ctx = { firm: company?.name ?? "", advisor };
  req._reportFirm = ctx.firm;
  req._reportAdvisor = ctx.advisor;
  return ctx;
}
