import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Upload, Download, Trash2, FileText, Loader2 } from "lucide-react";

type DocRow = {
  id: number; title: string; documentType: string; description: string | null; signedDate: string | null;
  fileName: string | null; status: string; createdAt: string | null;
  hasFile?: boolean; fileSize?: number | null; uploadedName?: string | null;
};

const MAX_BYTES = 20 * 1024 * 1024;
const ACCEPT = ".pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.rtf,.ppt,.pptx,.png,.jpg,.jpeg,.gif,.webp,.heic,.tif,.tiff,.zip,.msg,.eml";

const TYPE_LABELS: Record<string, [string, string]> = {
  beneficiary_change: ["Beneficiary Change", "Changement de bénéficiaire"],
  initial_intake: ["Initial Intake", "Admission initiale"],
  kyc_form: ["KYC Form", "Formulaire KYC"],
  policy_application: ["Policy Application", "Proposition d'assurance"],
  disclosure: ["Disclosure", "Divulgation"],
  consent_form: ["Consent Form", "Formulaire de consentement"],
  carrier_download: ["Carrier Download", "Téléchargement assureur"],
  other: ["Other", "Autre"],
};
const STATUSES: [string, string, string][] = [["pending", "Pending", "En attente"], ["signed", "Signed", "Signé"], ["expired", "Expired", "Expiré"], ["draft", "Draft", "Brouillon"]];

const fmtSize = (n?: number | null) => !n ? "" : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;

export function ClientDocumentsTab({ clientId, isFr = false }: { clientId: number; isFr?: boolean }) {
  const L = (en: string, fr: string) => (isFr ? fr : en);
  const qc = useQueryClient();
  const key = ["/api/crm/clients", clientId, "documents"];
  const { data: docs = [], isLoading } = useQuery<DocRow[]>({
    queryKey: key,
    queryFn: async () => {
      const r = await fetch(`/api/crm/clients/${clientId}/documents`, { credentials: "include" });
      if (!r.ok) throw new Error("Failed to load documents");
      return r.json();
    },
  });
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [documentType, setDocumentType] = useState("other");
  const [status, setStatus] = useState("pending");
  const [signedDate, setSignedDate] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => { setFile(null); setTitle(""); setDocumentType("other"); setStatus("pending"); setSignedDate(""); setDescription(""); if (fileRef.current) fileRef.current.value = ""; };

  const pick = (f: File | null) => {
    setError(null); setFile(f);
    if (f && !title) setTitle(f.name.replace(/\.[^.]+$/, ""));
    if (f && f.size > MAX_BYTES) setError(L("File is larger than 20 MB", "Le fichier dépasse 20 Mo"));
  };

  const upload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file || file.size > MAX_BYTES) return;
    setBusy(true); setError(null);
    try {
      const qs = new URLSearchParams({ name: encodeURIComponent(file.name), title, documentType, status, signedDate, description });
      const r = await fetch(`/api/crm/clients/${clientId}/documents/upload?${qs}`, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/octet-stream" }, body: file,
      });
      if (!r.ok) { const j = await r.json().catch(() => ({})); setError(j.message || L("Upload failed", "Échec du téléversement")); return; }
      reset();
      qc.invalidateQueries({ queryKey: key });
    } finally { setBusy(false); }
  };

  const download = async (d: DocRow) => {
    const r = await fetch(`/api/crm/documents/${d.id}/file`, { credentials: "include" });
    if (!r.ok) { setError(L("Could not download the file", "Impossible de télécharger le fichier")); return; }
    const url = URL.createObjectURL(await r.blob());
    const a = document.createElement("a");
    a.href = url; a.download = d.uploadedName || d.fileName || d.title;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  const remove = async (d: DocRow) => {
    if (!window.confirm(L(`Delete "${d.title}"? This cannot be undone.`, `Supprimer « ${d.title} » ? Cette action est irréversible.`))) return;
    const r = await fetch(`/api/crm/documents/${d.id}`, { method: "DELETE", credentials: "include" });
    if (!r.ok) { setError(L("Could not delete the document", "Impossible de supprimer le document")); return; }
    qc.invalidateQueries({ queryKey: key });
  };

  const input = "w-full px-3 py-2 rounded-xl border border-border bg-background text-sm focus:ring-2 focus:ring-violet-400/30 focus:border-violet-400";
  const label = "text-xs font-semibold text-foreground mb-1 block";

  return (
    <div className="space-y-6" data-testid="client-documents-tab">
      <div>
        <h2 className="text-xl font-display font-bold">{L("Documents", "Documents")}</h2>
        <p className="text-sm text-muted-foreground">{L("Upload statements, signed forms, ID and other files into this client's file (max 20 MB each).", "Téléversez relevés, formulaires signés, pièces d'identité et autres fichiers au dossier du client (20 Mo max chacun).")}</p>
      </div>

      <form onSubmit={upload} className="rounded-2xl border border-border bg-muted/20 p-4 space-y-3" data-testid="form-upload-document">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className={label}>{L("File", "Fichier")}</label>
            <input ref={fileRef} type="file" accept={ACCEPT} data-testid="input-doc-file" onChange={e => pick(e.target.files?.[0] || null)}
              className="w-full text-sm file:mr-3 file:px-3 file:py-2 file:rounded-lg file:border-0 file:bg-primary/10 file:text-primary file:font-semibold" />
          </div>
          <div>
            <label className={label}>{L("Title", "Titre")}</label>
            <input value={title} onChange={e => setTitle(e.target.value)} data-testid="input-doc-title" className={input} placeholder={L("e.g. Void cheque", "p. ex. Chèque annulé")} />
          </div>
          <div>
            <label className={label}>{L("Type", "Type")}</label>
            <select value={documentType} onChange={e => setDocumentType(e.target.value)} data-testid="select-doc-type" className={input}>
              {Object.entries(TYPE_LABELS).filter(([k]) => k !== "carrier_download").map(([k, v]) => <option key={k} value={k}>{isFr ? v[1] : v[0]}</option>)}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={label}>{L("Status", "Statut")}</label>
              <select value={status} onChange={e => setStatus(e.target.value)} data-testid="select-doc-status" className={input}>
                {STATUSES.map(([k, en, fr]) => <option key={k} value={k}>{isFr ? fr : en}</option>)}
              </select>
            </div>
            <div>
              <label className={label}>{L("Date signed", "Date de signature")}</label>
              <input type="date" value={signedDate} onChange={e => setSignedDate(e.target.value)} data-testid="input-doc-signed-date" className={input} />
            </div>
          </div>
        </div>
        <div>
          <label className={label}>{L("Notes", "Notes")}</label>
          <input value={description} onChange={e => setDescription(e.target.value)} data-testid="input-doc-description" className={input} placeholder={L("Optional", "Facultatif")} />
        </div>
        <div className="flex items-center justify-end gap-3">
          {error && <p className="text-sm text-red-600 mr-auto" data-testid="text-upload-error">{error}</p>}
          <button type="submit" disabled={!file || busy || (file?.size ?? 0) > MAX_BYTES} data-testid="button-submit-document"
            className="flex items-center gap-2 px-4 py-2 rounded-xl font-semibold bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
            {busy ? L("Uploading…", "Téléversement…") : L("Upload", "Téléverser")}
          </button>
        </div>
      </form>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm" data-testid="table-documents">
          <thead>
            <tr className="border-b border-border text-xs text-muted-foreground">
              <th className="pb-3 font-semibold">{L("Document", "Document")}</th>
              <th className="pb-3 font-semibold">{L("Type", "Type")}</th>
              <th className="pb-3 font-semibold">{L("Added", "Ajouté")}</th>
              <th className="pb-3 font-semibold">{L("Status", "Statut")}</th>
              <th className="pb-3 w-20" />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {isLoading && <tr><td colSpan={5} className="py-8 text-center text-muted-foreground">…</td></tr>}
            {docs.map(d => (
              <tr key={d.id} className="group hover:bg-muted/40" data-testid={`row-document-${d.id}`}>
                <td className="py-3">
                  <div className="flex items-start gap-2">
                    <FileText className="w-4 h-4 mt-0.5 text-muted-foreground flex-shrink-0" />
                    <div>
                      <p className="font-medium" data-testid={`text-doc-title-${d.id}`}>{d.title}</p>
                      {d.description && <p className="text-xs text-muted-foreground">{d.description}</p>}
                      {d.hasFile && <p className="text-xs text-muted-foreground font-mono">{d.uploadedName}{d.fileSize ? ` · ${fmtSize(d.fileSize)}` : ""}</p>}
                      {!d.hasFile && <p className="text-xs text-muted-foreground italic">{L("No file attached", "Aucun fichier joint")}</p>}
                    </div>
                  </div>
                </td>
                <td className="py-3"><span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-violet-50 text-violet-700">{(TYPE_LABELS[d.documentType] ? TYPE_LABELS[d.documentType][isFr ? 1 : 0] : d.documentType)}</span></td>
                <td className="py-3 text-muted-foreground">{d.signedDate || (d.createdAt ? d.createdAt.slice(0, 10) : "—")}</td>
                <td className="py-3 capitalize">{d.status}</td>
                <td className="py-3">
                  <div className="flex items-center justify-end gap-1">
                    {d.hasFile && (
                      <button onClick={() => download(d)} data-testid={`button-download-file-${d.id}`} title={L("Download", "Télécharger")} className="p-1.5 rounded-lg text-primary hover:bg-primary/10"><Download className="w-4 h-4" /></button>
                    )}
                    <button onClick={() => remove(d)} data-testid={`button-delete-doc-${d.id}`} title={L("Delete", "Supprimer")} className="p-1.5 rounded-lg text-muted-foreground hover:text-red-500 hover:bg-red-50"><Trash2 className="w-4 h-4" /></button>
                  </div>
                </td>
              </tr>
            ))}
            {!isLoading && docs.length === 0 && <tr><td colSpan={5} className="py-10 text-center text-muted-foreground">{L("No documents yet. Upload the first file above.", "Aucun document. Téléversez le premier fichier ci-dessus.")}</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
