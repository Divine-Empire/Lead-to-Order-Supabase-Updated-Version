import { useRef, useState } from "react";
import { Download, Upload, Loader2 } from "lucide-react";
import useDialogBehavior from "../../components/useDialogBehavior";
import ClientImportPreview from "./ClientImportPreview";
import { downloadClientTemplate, analyzeClientImport, applyClientImport, CLIENT_IMPORT_MAX_ROWS } from "../../utils/clientMasterImport";

// Small chooser opened from the Client Master toolbar: Template (download) or
// Import (pick a CSV -> preview -> confirm). Owns the import state; the
// writes live in utils/clientMasterImport.js.
function Chooser({ onClose, onTemplate, onPick, busy, error }) {
  const dialogRef = useDialogBehavior(onClose);
  return (
    <div className="fixed inset-0 lg:left-56 2xl:left-60 z-[100] flex items-center justify-center bg-black/50 p-4 animate-in fade-in duration-200">
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Bulk import clients" className="w-full max-w-sm rounded-lg border bg-card p-4 shadow-lg animate-in zoom-in-95 duration-200">
        <h2 className="text-base font-semibold text-foreground">Bulk import clients</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Download the template, fill it in (up to {CLIENT_IMPORT_MAX_ROWS} rows), then import it. You will see a preview before anything is saved.
        </p>
        <div className="mt-4 grid grid-cols-2 gap-3">
          <button type="button" onClick={onTemplate} className="flex h-20 flex-col items-center justify-center gap-1 rounded-md border border-input bg-card text-sm font-medium text-foreground transition-colors hover:bg-accent">
            <Download size={18} aria-hidden="true" />
            Template
          </button>
          <button type="button" onClick={onPick} disabled={busy} className="flex h-20 flex-col items-center justify-center gap-1 rounded-md bg-primary text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-60">
            {busy ? <Loader2 size={18} className="animate-spin" aria-hidden="true" /> : <Upload size={18} aria-hidden="true" />}
            {busy ? "Reading file…" : "Import"}
          </button>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">Rows starting with "(SAMPLE)" in the template are ignored. Companies that already exist are skipped.</p>
        {error && <p role="alert" className="mt-3 rounded-md border border-destructive/30 bg-destructive/10 p-2 text-xs text-destructive">{error}</p>}
        <button type="button" onClick={onClose} className="mt-4 h-9 w-full rounded-md border border-input bg-card text-sm font-medium text-foreground transition-colors hover:bg-accent">Close</button>
      </div>
    </div>
  );
}

/**
 * @param {{ isOpen: boolean, onClose: () => void, options: {states,scs,crms,serviceCrms,groups}, onImported: (result) => void, showNotification: Function }} props
 */
export default function ClientImportDialog({ isOpen, onClose, options, onImported, showNotification }) {
  const fileRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [fileName, setFileName] = useState("");
  const [analysis, setAnalysis] = useState(null);
  const [phase, setPhase] = useState("preview"); // preview | importing | done
  const [progress, setProgress] = useState(null);
  const [result, setResult] = useState(null);
  const [acknowledged, setAcknowledged] = useState(false);

  const reset = () => {
    setBusy(false); setError(""); setFileName(""); setAnalysis(null); setPhase("preview");
    setProgress(null); setResult(null); setAcknowledged(false);
  };
  const close = () => { reset(); onClose(); };

  const handleFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      const text = await file.text();
      const a = await analyzeClientImport(text, options);
      setFileName(file.name);
      setAcknowledged(false);
      setAnalysis(a);
      setPhase("preview");
    } catch (err) {
      setError(err.message || "Could not read this file.");
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    setPhase("importing");
    try {
      const res = await applyClientImport(analysis, setProgress);
      setResult(res);
      setPhase("done");
      showNotification?.(
        `${res.inserted} client(s) imported${res.skipped ? `, ${res.skipped} skipped` : ""}${res.failed.length ? `, ${res.failed.length} failed` : ""}.`,
        res.failed.length ? "error" : "success"
      );
      onImported?.(res);
    } catch (err) {
      console.error("Client import failed:", err);
      showNotification?.("Import failed: " + (err.message || "unknown error"), "error");
      setPhase("preview");
    }
  };

  if (!isOpen) return null;
  return (
    <>
      <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={handleFile} />
      {analysis ? (
        <ClientImportPreview
          analysis={analysis}
          fileName={fileName}
          phase={phase}
          progress={progress}
          result={result}
          acknowledged={acknowledged}
          onAcknowledge={setAcknowledged}
          onConfirm={confirm}
          onClose={close}
        />
      ) : (
        <Chooser onClose={close} onTemplate={() => downloadClientTemplate(options)} onPick={() => fileRef.current?.click()} busy={busy} error={error} />
      )}
    </>
  );
}
