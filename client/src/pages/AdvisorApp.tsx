/**
 * AdvisorApp — the shell for advisor-tier accounts.
 *
 * Layout: AdvisorSidebar + content area.
 *
 * Top-level tabs (no client needed):
 *   • clients → AdvisorDashboard (client list; advisor is NOT a household)
 *   • setup   → AdvisorSetup    (account info, billing, subscription)
 *
 * Per-client tabs (after selecting a client from the dashboard):
 *   overview, dashboard, networth, goals, debt, retirementhub,
 *   protection, expenses, taxestate, ai, documents, fp, profile
 *   → delegate to FPApp in advisor mode with the selected client pre-loaded.
 */
import { isNewHousehold } from "@/lib/newHousehold";
import { useState } from "react";
import { AdvisorSidebar, type AdvisorTab } from "./AdvisorSidebar";
import { AdvisorSetup } from "./AdvisorSetup";
import CorporateClients from "./CorporateClients";
import { useAuth } from "../lib/auth";
import FPApp, { ClientsTab } from "./App";

interface SelectedClient {
  id: number;
  name: string;
}

export default function AdvisorApp() {
  const { user, logout, accessToken } = useAuth();

  const [activeTab, setActiveTab]         = useState<AdvisorTab>("clients");
  const [selectedClient, setSelectedClient] = useState<SelectedClient | null>(null);
  const [locale, setLocale]               = useState<"en" | "fr">("en");

  // Advisor's display name for the sidebar footer
  const advisorName = user
    ? `${(user as any).firstName ?? ""} ${(user as any).lastName ?? ""}`.trim() || user.email
    : undefined;

  // ── Tab handler ───────────────────────────────────────────────────────────
  const handleTab = (tab: AdvisorTab) => {
    // "clients" always clears the active client and returns to the dashboard
    if (tab === "clients" || tab === "corporate") setSelectedClient(null);
    setActiveTab(tab);
  };

  // ── Client selection ──────────────────────────────────────────────────────
  const handleSelectClient = (clientId: number, clientName: string) => {
    setSelectedClient({ id: clientId, name: clientName });
    setActiveTab(isNewHousehold(clientId) ? "profile" : "overview");   // brand-new household → straight to the profile (opens in edit mode)
  };

  // Selecting a client from ClientsTab (which passes a Client object)
  const handleSelectClientObj = (c: { id: number; firstName: string; lastName: string }) => {
    handleSelectClient(c.id, `${c.firstName} ${c.lastName}`);
  };

  // ── Content area ──────────────────────────────────────────────────────────
  let content: React.ReactNode;

  if (selectedClient && activeTab !== "clients" && activeTab !== "corporate" && activeTab !== "setup") {
    // Per-client view: delegate to the existing FPApp with advisor mode on
    content = (
      <FPApp
        advisorMode
        preSelectedClientId={selectedClient.id}
        activeTab={activeTab as any}
        onTabChange={(t: string) => setActiveTab(t as AdvisorTab)}
        onBackToClients={() => {
          setSelectedClient(null);
          setActiveTab("clients");
        }}
      />
    );
  } else if (activeTab === "corporate") {
    content = <CorporateClients locale={locale} />;
  } else if (activeTab === "setup") {
    content = <AdvisorSetup />;
  } else {
    // Clients tab — full add/search/delete flow from App
    content = (
      <div className="flex-1 h-full overflow-y-auto" style={{ background: "#0f0a1e" }}>
        <ClientsTab onSelect={handleSelectClientObj} />
      </div>
    );
  }

  return (
    <div className="flex h-screen overflow-hidden">
      <AdvisorSidebar
        activeTab={activeTab}
        onTab={handleTab}
        clientName={selectedClient?.name}
        advisorName={advisorName}
        onLogout={logout}
        locale={locale}
        onLocaleChange={setLocale}
      />
      <div className="flex-1 overflow-hidden">
        {content}
      </div>
    </div>
  );
}
