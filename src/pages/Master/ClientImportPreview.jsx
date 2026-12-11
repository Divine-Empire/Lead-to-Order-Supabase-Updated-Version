import { useState } from "react";
import { CheckCircle2, AlertCircle, MinusCircle, Loader2 } from "lucide-react";
import useDialogBehavior from "../../components/useDialogBehavior";
import { CLIENT_IMPORT_MAX_ROWS } from "../../utils/clientMasterImport";

// Preview of a Client Master CSV import: every row as it WILL be saved (after
// casing / spacing / format fixes), what was reformatted, what is skipped or
// invalid, and the confirm step. Pure presentation -- ClientImportDialog owns
// the state and the writes.

const FIELD_LABEL = {
  company_name: "Company", company_group_name: "Group", sc_name: "SC", crm_name: "CRM", service_crm_name: "Service CRM",
  state: "State", state_code: "State Code", gst_number: "GST", credit_days: "Credit Days", credit_limit: "Credit Limit",
  sales_type: "Sales Type", billing_address: "Billing Address", client_type: "Client Type",
  contact_name: "Contact Name", contact_mobile: "Contact Mobile", contact_email: "Contact Email",
};

const STATUS = {
  valid: { label: "Valid", icon: CheckCircle2, cls: "text-success" },
  skip: { label: "Skipped", icon: MinusCircle, cls: "text-muted-foreground" },
  error: { label: "Error", icon: AlertCircle, cls: "text-destructive" },
};

const Chip = ({ label, value, tone, active, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    aria-pressed={active}
    className={`rounded-md border px-3 py-1.5 text-left transition-colors ${active ? "border-primary bg-primary/10" : "border-input bg-card hover:bg-accent"}`}
  >
    <span className={`block text-lg font-semibold leading-tight ${tone}`}>{value}</span>
    <span className="block text-xs text-muted-foreground">{label}</span>
  </button>
);

export default function ClientImportPreview({ analysis, fileName, phase, progress, result, acknowledged, onAcknowledge, onConfirm, onClose }) {
  const [filter, setFilter] = useState("all");
  const dialogRef = useDialogBehavior(phase === "importing" ? () => {} : onClose);
  const { summary, rows } = analysis;
  const needsAck = summary.typeMismatch > 0;
  const canImport = phase === "preview" && summary.valid > 0 && (!needsAck || acknowledged);
  const shown = filter === "all" ? rows : rows.filter((r) => r.status === filter);

  return (
    <div className="fixed inset-0 lg:left-56 2xl:left-60 z-[110] flex items-center justify-center bg-black/50 p-3 md:p-4 animate-in fade-in duration-200">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Import preview"
        className="flex max-h-[90vh] w-full max-w-6xl flex-col overflow-hidden rounded-lg border bg-card shadow-lg animate-in zoom-in-95 duration-200"
      >
        <div className="flex-shrink-0 border-b px-4 py-3">
          <h2 className="text-base font-semibold text-foreground">{phase === "done" ? "Import complete" : "Import preview"}</h2>
          <p className="text-xs text-muted-foreground">{fileName}{analysis.ignoredSamples ? ` · ${analysis.ignoredSamples} sample row(s) ignored` : ""}</p>
        </div>

        {phase === "done" && result ? (
          <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
            <div className="flex items-start gap-3 rounded-md border border-success/30 bg-success/10 p-3">
              <CheckCircle2 className="mt-0.5 text-success" size={20} aria-hidden="true" />
              <div className="text-sm">
                <p className="font-semibold text-foreground">{result.inserted} client(s) imported successfully.</p>
                {result.skipped > 0 && <p className="text-muted-foreground">{result.skipped} already existed and were skipped.</p>}
                {summary.errors > 0 && <p className="text-muted-foreground">{summary.errors} row(s) with errors were not imported.</p>}
              </div>
            </div>
            {result.codeFailed.length > 0 && (
              <div className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm">
                <p className="font-medium text-foreground">Client Code could not be generated for {result.codeFailed.length} client(s):</p>
                <p className="text-muted-foreground">{result.codeFailed.join(", ")}</p>
              </div>
            )}
            {result.failed.length > 0 && (
              <div className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm">
                <p className="font-medium text-destructive">{result.failed.length} row(s) failed:</p>
                <ul className="mt-1 list-disc pl-5 text-muted-foreground">
                  {result.failed.map((f, i) => <li key={i}>Row {f.rowNo} · {f.company} — {f.error}</li>)}
                </ul>
              </div>
            )}
          </div>
        ) : (
          <>
            <div className="flex flex-shrink-0 flex-wrap items-stretch gap-2 border-b px-4 py-3">
              <Chip label="All rows" value={summary.total} tone="text-foreground" active={filter === "all"} onClick={() => setFilter("all")} />
              <Chip label="Valid" value={summary.valid} tone="text-success" active={filter === "valid"} onClick={() => setFilter("valid")} />
              <Chip label="Already exist (skipped)" value={summary.skipped} tone="text-muted-foreground" active={filter === "skip"} onClick={() => setFilter("skip")} />
              <Chip label="Errors" value={summary.errors} tone="text-destructive" active={filter === "error"} onClick={() => setFilter("error")} />
              <p className="ml-auto max-w-xs self-center text-xs text-muted-foreground">
                Values are shown as they will be saved. Only valid rows are imported (max {CLIENT_IMPORT_MAX_ROWS} per file).
              </p>
            </div>

            <div className="min-h-0 flex-1 overflow-auto modal-scrollbar">
              <table className="w-full min-w-[960px] text-left text-xs">
                <thead className="sticky top-0 z-10 bg-muted text-muted-foreground">
                  <tr>
                    {["Row", "Status", "Company", "Type", "Group", "SC / CRM", "State", "Contact", "Notes"].map((h) => (
                      <th key={h} scope="col" className="px-3 py-2 font-medium">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {shown.length === 0 && (
                    <tr><td colSpan={9} className="px-3 py-6 text-center text-muted-foreground">No rows in this view.</td></tr>
                  )}
                  {shown.map((r) => {
                    const st = STATUS[r.status];
                    const Icon = st.icon;
                    const p = r.payload;
                    return (
                      <tr key={r.rowNo} className={`border-t align-top ${r.status === "error" ? "bg-destructive/5" : r.status === "skip" ? "bg-muted/40" : ""}`}>
                        <td className="px-3 py-2 text-muted-foreground">{r.rowNo}</td>
                        <td className="px-3 py-2">
                          <span className={`inline-flex items-center gap-1 font-medium ${st.cls}`}><Icon size={14} aria-hidden="true" />{st.label}</span>
                        </td>
                        <td className="px-3 py-2 font-medium text-foreground">{r.companyName || "—"}</td>
                        <td className="px-3 py-2">{r.clientType}</td>
                        <td className="px-3 py-2">{p.company_group_name || "—"}</td>
                        <td className="px-3 py-2">{[p.sc_name, p.crm_name].filter(Boolean).join(" / ") || "—"}</td>
                        <td className="px-3 py-2">{[p.state, p.state_code].filter(Boolean).join(" · ") || "—"}</td>
                        <td className="px-3 py-2">{r.contact ? [r.contact.person_name, r.contact.mobile].filter(Boolean).join(" · ") : "—"}</td>
                        <td className="max-w-xs space-y-0.5 px-3 py-2">
                          {r.errors.map((e, i) => <p key={`e${i}`} className="text-destructive">{e}</p>)}
                          {r.warnings.map((w, i) => <p key={`w${i}`} className="text-warning-foreground">{w}</p>)}
                          {r.typeCheck && <p className="text-warning-foreground">{r.typeCheck.reason}</p>}
                          {r.status === "valid" && r.changes.map((c, i) => (
                            <p key={`c${i}`} className="text-muted-foreground">
                              {FIELD_LABEL[c.field] || c.field}: <span className="line-through">{c.from || "(blank)"}</span> → <span className="text-foreground">{c.to}</span>
                            </p>
                          ))}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}

        <div className="flex-shrink-0 space-y-2 border-t bg-card px-4 py-3">
          {phase === "preview" && summary.toGenerateCodes > 0 && (
            <p className="text-xs text-muted-foreground">{summary.toGenerateCodes} client(s) marked Existing will get a Client Code generated.</p>
          )}
          {phase === "preview" && needsAck && (
            <label className="flex items-start gap-2 text-sm text-foreground">
              <input type="checkbox" checked={acknowledged} onChange={(e) => onAcknowledge(e.target.checked)} className="mt-0.5" />
              <span>{summary.typeMismatch} row(s) are marked Existing but the system would classify them differently (see Notes). Import them as Existing anyway.</span>
            </label>
          )}
          {phase === "importing" && (
            <div role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 size={16} className="animate-spin" aria-hidden="true" />
              {progress ? `${progress.label}… ${progress.done}/${progress.total}` : "Importing…"}
            </div>
          )}
          <div className="flex gap-3">
            {phase === "done" ? (
              <button type="button" onClick={onClose} className="h-9 w-full rounded-md bg-primary text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90">Close</button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onClose}
                  disabled={phase === "importing"}
                  className="h-9 flex-1 rounded-md border border-input bg-card text-sm font-medium text-foreground transition-colors hover:bg-accent disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={onConfirm}
                  disabled={!canImport}
                  className="h-9 flex-1 rounded-md bg-primary text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {phase === "importing" ? "Importing…" : `Import ${summary.valid} client${summary.valid === 1 ? "" : "s"}`}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
