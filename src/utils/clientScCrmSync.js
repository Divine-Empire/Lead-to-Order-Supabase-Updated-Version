// lto_client_master is the source of truth for SC / CRM. When a client's SC or
// CRM changes, its open leads and open enquiries follow (see
// Database/70_client_sc_crm_cascade.sql). Matching is by company name.
import supabase from "./supabase";

const clean = (v) => (v == null ? "" : String(v).trim());

// True when the SC or CRM really changes (a blank new value never clears anything).
export const scCrmChanged = (oldSc, oldCrm, newSc, newCrm) =>
  (clean(newSc) !== "" && clean(newSc) !== clean(oldSc)) || (clean(newCrm) !== "" && clean(newCrm) !== clean(oldCrm));

// Read-only: the open leads / enquiries that WOULD change. Returns
// [{ kind: 'lead'|'enquiry', no, stage, sc, crm }]. Throws on a DB error.
export async function previewScCrmImpact(clientUuid, newSc, newCrm) {
  const { data, error } = await supabase.rpc("lto_client_sc_crm_impact", {
    p_client_uuid: clientUuid,
    p_new_sc: clean(newSc) || null,
    p_new_crm: clean(newCrm) || null,
  });
  if (error) throw error;
  return Array.isArray(data?.records) ? data.records : [];
}

// Writes the client's current SC/CRM onto its open leads / enquiries.
// Returns { leads, enquiries } counts. Throws on a DB error.
export async function applyScCrmToOpenRecords(clientUuid, newSc, newCrm, source = "client master change") {
  const { data, error } = await supabase.rpc("lto_client_apply_sc_crm", {
    p_client_uuid: clientUuid,
    p_new_sc: clean(newSc) || null,
    p_new_crm: clean(newCrm) || null,
    p_source: source,
  });
  if (error) throw error;
  return { leads: Number(data?.leads) || 0, enquiries: Number(data?.enquiries) || 0 };
}

// Plain-text body for the confirm dialog.
export function buildScCrmChangeMessage({ company, oldSc, oldCrm, newSc, newCrm, records }) {
  const arrow = (a, b) => `${clean(a) || "-"}  →  ${clean(b) || "-"}`;
  const lines = [`Client: ${company}`];
  if (clean(newSc) && clean(newSc) !== clean(oldSc)) lines.push(`SC:  ${arrow(oldSc, newSc)}`);
  if (clean(newCrm) && clean(newCrm) !== clean(oldCrm)) lines.push(`CRM:  ${arrow(oldCrm, newCrm)}`);

  const leads = records.filter((r) => r.kind === "lead");
  const enqs = records.filter((r) => r.kind === "enquiry");
  const MAX = 12;
  const list = (items) => {
    const shown = items.slice(0, MAX).map((r) => `${r.no} (${r.stage})`).join(", ");
    return items.length > MAX ? `${shown} +${items.length - MAX} more` : shown;
  };

  lines.push("", `This will also update the SC/CRM of ${leads.length} open lead(s) and ${enqs.length} open enquiry(ies):`);
  if (leads.length) lines.push(`• Leads: ${list(leads)}`);
  if (enqs.length) lines.push(`• Enquiries: ${list(enqs)}`);
  lines.push("", "Closed records and already-converted orders keep their own SC/CRM.");
  return lines.join("\n");
}
