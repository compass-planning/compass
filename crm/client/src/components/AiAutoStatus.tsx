import { useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import { api } from "@/lib/api";

interface AutoState { available: boolean; enabled: boolean; status: "idle" | "running"; lastRunAt: string | null; lastError: string | null; runsToday: number }

/**
 * Status strip for the automatic AI recommendations. The server refreshes a client's recommendations a couple of
 * minutes after the advisor stops editing planning data; this shows when that last happened, lets the advisor switch it
 * off for the client, and refreshes the recommendation list when a new run lands.
 */
export function AiAutoStatus({ clientId, basePath, recsKey, isFr = false }: { clientId: number; basePath: string; recsKey: unknown[]; isFr?: boolean }) {
  const qc = useQueryClient();
  const url = `${basePath}/${clientId}/ai-auto`;
  const { data, refetch } = useQuery<AutoState>({ queryKey: ["ai-auto", basePath, clientId], queryFn: () => api.get<AutoState>(url), refetchInterval: 15000 });
  const seen = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!data) return;
    if (seen.current !== undefined && seen.current !== data.lastRunAt) qc.invalidateQueries({ queryKey: recsKey });
    seen.current = data.lastRunAt;
  }, [data?.lastRunAt]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!data || !data.available) return null;
  const toggle = async () => { await api.put(url, { enabled: !data.enabled }); refetch(); };
  const when = data.lastRunAt ? new Date(data.lastRunAt).toLocaleString(isFr ? "fr-CA" : "en-CA", { dateStyle: "medium", timeStyle: "short" }) : null;
  return (
    <div className="flex items-center justify-between gap-3 flex-wrap rounded-xl border border-purple-200 bg-purple-50/60 px-4 py-2.5 text-xs" data-testid="ai-auto-status">
      <div className="flex items-center gap-2 text-purple-800">
        <Sparkles className={`w-3.5 h-3.5 ${data.status === "running" ? "animate-pulse" : ""}`} />
        {!data.enabled ? (isFr ? "Mise à jour automatique désactivée pour ce client" : "Automatic updates are off for this client")
          : data.status === "running" ? (isFr ? "Analyse des nouvelles données…" : "Analyzing new data…")
          : when ? (isFr ? `Recommandations mises à jour automatiquement — dernière analyse ${when}` : `Recommendations update automatically as you add information — last analyzed ${when}`)
          : (isFr ? "Les recommandations seront générées automatiquement dès que des données seront saisies" : "Recommendations will be generated automatically once planning data has been entered")}
        {data.lastError && data.enabled && <span className="text-amber-700" data-testid="ai-auto-error"> · {isFr ? "dernière tentative échouée" : "last attempt failed"}</span>}
      </div>
      <button type="button" onClick={toggle} data-testid="button-ai-auto-toggle" className="font-semibold text-purple-700 hover:underline">
        {data.enabled ? (isFr ? "Désactiver" : "Turn off") : (isFr ? "Activer" : "Turn on")}
      </button>
    </div>
  );
}
