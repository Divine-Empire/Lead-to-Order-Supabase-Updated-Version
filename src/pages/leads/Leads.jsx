"use client";

import { useState, useContext, useRef, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { AuthContext } from "../../App";
import supabase from "../../utils/supabase";
import GroupCombobox from "../../components/GroupCombobox";
import FormListsAlert from "../../components/FormListsAlert";
import { FORM_CLIENTS_KEY, clientsOfGroup, findClient, uniqueSorted, useFormClients, useFormDropdowns } from "../../utils/formLists";
import { changedValues, clearAutoFilled } from "../../utils/autoFill";
import { resolveScAndCreForNewCompany, resolveGroupCrm, escapeLike } from "../../utils/scAssignment";
import { getStateCodeFromName } from "../../utils/gstStateCodes";
import useDialogBehavior from "../../components/useDialogBehavior";
import useDuplicateOpenRecordsDialog from "../../components/DuplicateOpenRecordsDialog";
import { fetchOpenRecordsForCompany } from "../../utils/openRecordsCheck";
import { logDuplicateEnquiry } from "../../utils/duplicateLog";
import { fetchClientContacts, syncClientContact } from "../../utils/clientContacts";

// xlsx is ~140 KB: loaded only when an Excel file is read or written.
const loadXlsx = () => import("xlsx");

const TEMPLATE_HEADERS = [
  "Lead Receiver Name", "Lead Source*", "SC Name", "Group Name", "Company Name", "Person Name", "Person Number", "Location",
  "Email Address", "State", "Address",
  "Person 1 Name", "Person 1 Designation", "Person 1 Phone",
  "Person 2 Name", "Person 2 Designation", "Person 2 Phone",
  "Person 3 Name", "Person 3 Designation", "Person 3 Phone",
  "Nature of Business(NOB)", "Sales Type", "GST Number", "Additional Notes",
];

// Generate next sequential lead numbers for bulk import
const generateNextImportLeadNumbers = async (count) => {
  try {
    const { data, error } = await supabase
      .from("lto_leads")
      .select("lead_no")
      .not("lead_no", "is", null)
      .order("created_at", { ascending: false })
      .limit(1000);

    let startNum = 1;
    if (!error && data && data.length > 0) {
      let maxNum = 0;
      data.forEach((row) => {
        const lastLeadNumber = row.lead_no;
        if (lastLeadNumber && lastLeadNumber.startsWith("LD-")) {
          const match = lastLeadNumber.match(/LD-(\d+)/);
          if (match) {
            const num = Number.parseInt(match[1], 10);
            if (num > maxNum) maxNum = num;
          }
        }
      });
      if (maxNum > 0) startNum = maxNum + 1;
    }

    const numbers = [];
    for (let i = 0; i < count; i++) {
      numbers.push(`LD-${String(startNum + i).padStart(3, "0")}`);
    }
    return numbers;
  } catch (e) {
    console.error(e);
    const numbers = [];
    for (let i = 0; i < count; i++) {
      numbers.push(`LD-IMPORT-${Date.now()}-${i}`);
    }
    return numbers;
  }
};

// Canonicalizes a free-text Sales Type cell to one of the 3 real dropdown
// values (lto_dropdown, category "sales_type": CRR / NBD / NBD_CRR),
// tolerating case and space/hyphen variants ("nbd crr", "NBD-CRR", etc.) --
// mirrors Report.jsx's normalizeCategory exactly, since THAT is what later
// buckets a lead into the SC Pipeline report's CRR/NBD_CRR/NBD columns; if
// the two ever drift apart, a value this validator accepts could still fail
// to classify there. Returns null for blank/unrecognized input, which bulk
// import treats as a hard validation failure (see handleSave) rather than
// silently inserting "" the way it used to.
const normalizeSalesTypeValue = (raw) => {
  const s = String(raw || "").trim().toUpperCase().replace(/[\s-]+/g, "_");
  if (s === "NBD_CRR") return "NBD_CRR";
  if (s === "CRR") return "CRR";
  if (s === "NBD") return "NBD";
  return null;
};

// ─── Excel Import Modal ───────────────────────────────────────────────────────
function ExcelImportModal({ onClose, onSaved }) {
  const dialogRef = useDialogBehavior(onClose);
  // Group Name no longer needs its own upfront step -- it's just a column
  // on the uploaded Excel now (see COLUMN_MAP_RAW below), so a row can set
  // its own and the modal goes straight to picking a file.
  const [importedRows, setImportedRows] = useState([]);
  const [fileName, setFileName] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [saveProgress, setSaveProgress] = useState("");
  const [saveError, setSaveError] = useState("");
  const fileInputRef = useRef(null);
  const authContext = useContext(AuthContext) || {};
  const { showNotification = () => {} } = authContext;

  // Column mapping: Excel header → internal key
  const COLUMN_MAP_RAW = {
    "Lead Receiver Name": "receiverName",
    "Lead Source*": "source",
    "Lead Source": "source",
    "SC Name": "scName",
    "Company Name": "companyName",
    "Person Name": "personName",
    "Person Number": "phoneNumber",
    Location: "location",
    "Email Address": "email",
    State: "state",
    Address: "address",
    "Person 1 Name": "person1Name",
    "Person 1 Designation": "person1Designation",
    "Person 1 Phone": "person1Phone",
    "Person 2 Name": "person2Name",
    "Person 2 Designation": "person2Designation",
    "Person 2 Phone": "person2Phone",
    "Person 3 Name": "person3Name",
    "Person 3 Designation": "person3Designation",
    "Person 3 Phone": "person3Phone",
    "Nature of Business(NOB)": "nob",
    "Nature of Business (NOB)": "nob",
    NOB: "nob",
    "Sales Type": "salesType",
    "Handle Person": "handlePerson",
    "Handle Person*": "handlePerson",
    "GST Number": "gstNumber",
    "GST No": "gstNumber",
    "Additional Notes": "additionalNotes",
    "Additional Note": "additionalNotes",
    "Group Name": "groupName",
  };

  const normalizeCol = (str) =>
    String(str).toLowerCase().replace(/\*/g, "").replace(/\s+/g, " ").trim();

  const COLUMN_MAP = Object.fromEntries(
    Object.entries(COLUMN_MAP_RAW).map(([k, v]) => [normalizeCol(k), v])
  );

  const DISPLAY_COLUMNS = [
    { key: "receiverName", label: "Lead Receiver Name" },
    { key: "source", label: "Lead Source*" },
    { key: "scName", label: "SC Name" },
    { key: "companyName", label: "Company Name" },
    { key: "personName", label: "Person Name" },
    { key: "phoneNumber", label: "Person Number" },
    { key: "location", label: "Location" },
    { key: "email", label: "Email Address" },
    { key: "state", label: "State" },
    { key: "address", label: "Address" },
    { key: "person1Name", label: "Person 1 Name" },
    { key: "person1Designation", label: "Person 1 Designation" },
    { key: "person1Phone", label: "Person 1 Phone" },
    { key: "person2Name", label: "Person 2 Name" },
    { key: "person2Designation", label: "Person 2 Designation" },
    { key: "person2Phone", label: "Person 2 Phone" },
    { key: "person3Name", label: "Person 3 Name" },
    { key: "person3Designation", label: "Person 3 Designation" },
    { key: "person3Phone", label: "Person 3 Phone" },
    { key: "nob", label: "Nature of Business(NOB)" },
    { key: "salesType", label: "Sales Type" },
    { key: "gstNumber", label: "GST Number" },
    { key: "additionalNotes", label: "Additional Notes" },
    { key: "groupName", label: "Group Name" },
  ];

  const handleFileChange = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setFileName(file.name);

    const reader = new FileReader();
    reader.onload = async (evt) => {
      try {
        const XLSX = await loadXlsx();
        const data = new Uint8Array(evt.target.result);
        const workbook = XLSX.read(data, { type: "array" });
        const sheet = workbook.Sheets[workbook.SheetNames[0]];
        const rawRows = XLSX.utils.sheet_to_json(sheet, { defval: "" });

        const mapped = rawRows.map((row) => {
          const obj = {};
          Object.keys(row).forEach((rawHeader) => {
            const normHeader = normalizeCol(rawHeader);
            if (COLUMN_MAP[normHeader] !== undefined) {
              const internalKey = COLUMN_MAP[normHeader];
              if (!obj[internalKey]) {
                obj[internalKey] =
                  row[rawHeader] !== undefined && row[rawHeader] !== null
                    ? String(row[rawHeader]).trim()
                    : "";
              }
            }
          });
          return obj;
        });

        setImportedRows(mapped);
      } catch (err) {
        console.error("Excel parse error:", err);
        setSaveError("Failed to parse Excel file. Please check the format.");
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const handleSave = async () => {
    if (importedRows.length === 0) {
      setSaveError("No data to save. Please upload an Excel file first.");
      return;
    }

    // Sales Type is required on the single-lead form (HTML `required` on
    // its <select>) but bulk import previously had NO validation at all --
    // a blank "Sales Type" cell silently inserted as "" (confirmed: 1184 of
    // 1188 production lto_leads rows ended up this way), which is also why
    // those leads could never classify into the SC Pipeline report's
    // CRR/NBD_CRR/NBD columns. Reject the WHOLE file up front (nothing
    // inserted) rather than a partial/inconsistent import, so the uploader
    // can fix the file once and re-upload.
    const invalidRows = [];
    importedRows.forEach((row, idx) => {
      if (!normalizeSalesTypeValue(row.salesType)) {
        invalidRows.push({ excelRow: idx + 2, companyName: row.companyName || "(no company name)" });
      }
    });
    if (invalidRows.length > 0) {
      const preview = invalidRows.slice(0, 10).map((r) => `row ${r.excelRow} (${r.companyName})`).join(", ");
      const more = invalidRows.length > 10 ? `, and ${invalidRows.length - 10} more` : "";
      setSaveError(
        `Sales Type is required for every row and must be CRR, NBD, or NBD_CRR. ` +
        `${invalidRows.length} row(s) missing/invalid: ${preview}${more}. Fix the file and re-upload.`
      );
      return;
    }

    setIsSaving(true);
    setSaveProgress("Preparing data...");
    setSaveError("");
    try {
      // Fetch TAT for Stage='Call-Tracker for Leads' (defaults to 1 hr if null/missing)
      let tatDurationMinutes = 60;
      try {
        const { data: tatData } = await supabase
          .from("lto_tat_config")
          .select("tat_duration")
          .eq("stage_name", "Call-Tracker for Leads")
          .maybeSingle();

        if (tatData && tatData.tat_duration !== null && tatData.tat_duration !== undefined) {
          tatDurationMinutes = Number(tatData.tat_duration) || 60;
        }
      } catch (tatErr) {
        console.error("Error fetching TAT config for bulk import:", tatErr);
      }

      const tatOffsetMs = tatDurationMinutes * 60000;
      const leadNumbers = await generateNextImportLeadNumbers(importedRows.length);

      // Unlike the single-lead form (handleSubmit above), bulk import never
      // touched lto_client_master at all -- no existingClient lookup, no SC/
      // CRE round-robin for brand-new companies, no already_in_tracker
      // update. Mirror that same logic here, batched: one paginated fetch
      // of every client_master row (PostgREST caps unbounded selects at
      // 1000) instead of a lookup per imported row, matched case-
      // insensitively since Excel company-name casing varies.
      const norm = (s) => String(s || "").trim().toLowerCase();
      let existingClients = [];
      {
        let from = 0;
        const step = 1000;
        for (;;) {
          const { data, error: fetchErr } = await supabase
            .from("lto_client_master")
            .select("uuid, company_name, sc_name, crm_name, company_group_name, state, state_code, sales_type")
            .range(from, from + step - 1);
          if (fetchErr) { console.error("Error fetching client_master for bulk import:", fetchErr); break; }
          if (!data || data.length === 0) break;
          existingClients = existingClients.concat(data);
          if (data.length < step) break;
          from += step;
        }
      }
      const existingByName = new Map(existingClients.map((c) => [norm(c.company_name), c]));

      // Resolve SC/CRE once per unique brand-new company (same rule as
      // DirectEnquiryForm.jsx/Leads.jsx's single-lead path), and feed the
      // resolved SC back into that company's own row(s) below so a bulk-
      // imported new company doesn't silently end up with a blank SC.
      const resolvedScByCompany = new Map();
      for (const row of importedRows) {
        const compName = (row.companyName || "").trim();
        if (!compName || resolvedScByCompany.has(norm(compName))) continue;
        const existing = existingByName.get(norm(compName));
        if (existing) {
          // Existing client: Client Master's SC/CRM win. Only a CRM the master
          // lacks is looked up (the group's), without touching SC rotation.
          if (existing.sc_name && !existing.crm_name) {
            const groupCrm = await resolveGroupCrm(existing.company_group_name || row.groupName);
            if (groupCrm) resolvedScByCompany.set(norm(compName), { scName: null, crmName: groupCrm });
          }
          continue;
        }
        const ownSc = (row.scName || row.handlePerson || "").trim();
        if (ownSc) {
          // The sheet names the SC; the group's CRM (if any) still applies.
          const groupCrm = await resolveGroupCrm(row.groupName);
          if (groupCrm) resolvedScByCompany.set(norm(compName), { scName: null, crmName: groupCrm });
          continue;
        }
        const resolved = await resolveScAndCreForNewCompany({
          // row.groupName is already resolved (its own column, falling back
          // to the Step 1 default) during the Excel-parse step above.
          groupName: row.groupName,
          salesType: row.salesType,
          leadSource: row.source,
          nob: row.nob,
        });
        resolvedScByCompany.set(norm(compName), resolved);
      }

      const rowsToInsert = importedRows.map((row, idx) => {
        const createdAtDate = new Date();
        const plannedAtDate = new Date(createdAtDate.getTime() + tatOffsetMs);
        const compName = (row.companyName || "").trim();
        const resolved = resolvedScByCompany.get(norm(compName));
        const existingMaster = existingByName.get(norm(compName));
        // Existing client -> the master's SC/CRM; new client -> the sheet's SC
        // (if given), else the resolved one.
        const scName = existingMaster?.sc_name || row.scName || row.handlePerson || resolved?.scName || "";
        const crmName = existingMaster?.crm_name || resolved?.crmName || null;

        return {
          created_at: createdAtDate.toISOString(),
          planned_at: plannedAtDate.toISOString(),
          lead_no: leadNumbers[idx],
          lead_receiver_name: row.receiverName || "",
          lead_source: row.source || "",
          company_name: compName,
          phone_number: row.phoneNumber || "",
          person_name: row.personName || "",
          sc_name: scName,
          crm_name: crmName,
          location: row.location || "",
          email_address: row.email || "",
          state: row.state || "",
          address: row.address || "",
          nob: row.nob || "",
          gst_number: row.gstNumber || "",
          // Already validated above -- normalizeSalesTypeValue is guaranteed
          // non-null for every row here, so this always lands exactly one of
          // CRR/NBD/NBD_CRR rather than whatever free-text casing/spacing the
          // uploaded file happened to use.
          sales_type: normalizeSalesTypeValue(row.salesType),
          additional_notes: row.additionalNotes || "",
          customer_registration_form: "",
          credit_access: "",
          credit_days: null,
          credit_limit: null,
          company_group_name: row.groupName || "",
        };
      });

      // Insert leads in batches of 30 to avoid PostgreSQL statement timeout
      // from the row-level trg_leads_status trigger on lto_leads
      const LEADS_BATCH_SIZE = 30;
      for (let i = 0; i < rowsToInsert.length; i += LEADS_BATCH_SIZE) {
        const chunk = rowsToInsert.slice(i, i + LEADS_BATCH_SIZE);
        setSaveProgress(
          `Saving leads (${Math.min(i + chunk.length, rowsToInsert.length)} of ${rowsToInsert.length})...`
        );
        const { error: insertError } = await supabase.from("lto_leads").insert(chunk);
        if (insertError) throw insertError;
      }

      // Now sync lto_client_master for every imported company: new ones get
      // inserted (with the SC/CRE just resolved above), existing ones get
      // already_in_tracker updated -- same as the
      // single-lead path's post-insert update, just batched by unique
      // company instead of one `.ilike` call per row.
      const byCompany = new Map();
      rowsToInsert.forEach((r) => {
        if (r.company_name && !byCompany.has(norm(r.company_name))) {
          byCompany.set(norm(r.company_name), r);
        }
      });

      const newCompanies = [];
      const newCompanyPeople = [];
      const existingUpdates = [];

      [...byCompany.values()].forEach((r) => {
        const existing = existingByName.get(norm(r.company_name));
        const resolved = resolvedScByCompany.get(norm(r.company_name));
        if (existing) {
          const updatePayload = {
            already_in_tracker: `Call-Tracker (${r.lead_no})`,
            updated_at: new Date().toISOString(),
            state: r.state || existing.state || null,
            state_code: getStateCodeFromName(r.state) || existing.state_code || null,
          };
          if (r.company_group_name && !existing.company_group_name) updatePayload.company_group_name = r.company_group_name;
          if (!existing.sc_name && r.sc_name) updatePayload.sc_name = r.sc_name;
          if (!existing.crm_name && resolved?.crmName) updatePayload.crm_name = resolved.crmName;
          // Backfill client_master's Sales Type from this lead only when
          // client_master itself has none yet -- never overwrite a value
          // that's already there. (The reverse direction -- a blank lead
          // inheriting client_master's Sales Type -- can't happen here since
          // every row's sales_type is already validated/non-blank above.)
          if (!existing.sales_type && r.sales_type) updatePayload.sales_type = r.sales_type;
          existingUpdates.push({ uuid: existing.uuid, payload: updatePayload, person: { name: r.person_name, mobile: r.phone_number, email: r.email_address } });
        } else {
          newCompanyPeople.push({ name: r.person_name, mobile: r.phone_number, email: r.email_address });
          newCompanies.push({
            company_name: r.company_name,
            company_group_name: r.company_group_name || null,
            state: r.state || null,
            state_code: getStateCodeFromName(r.state),
            billing_address: r.address || null,
            gst_number: r.gst_number || null,
            sc_name: r.sc_name || null,
            crm_name: resolved?.crmName || null,
            sales_type: r.sales_type || null,
            isRelevant: true,
            category: "sales",
            already_in_tracker: `Call-Tracker (${r.lead_no})`,
          });
        }
      });

      // Insert new companies in batches of 30
      if (newCompanies.length > 0) {
        const CM_BATCH = 30;
        for (let i = 0; i < newCompanies.length; i += CM_BATCH) {
          const chunk = newCompanies.slice(i, i + CM_BATCH);
          setSaveProgress(`Adding new clients (${Math.min(i + chunk.length, newCompanies.length)} of ${newCompanies.length})...`);
          const { data: inserted, error: cmErr } = await supabase.from("lto_client_master").insert(chunk).select("uuid");
          if (cmErr) console.error("Error syncing new client_master during bulk import:", cmErr);
          // PostgREST returns inserted rows in insert order, so index i maps to chunk[i].
          const contactRows = (inserted || [])
            .map((c, idx) => ({ c, p: newCompanyPeople[i + idx] }))
            .filter(({ p }) => p && ((p.name || "").trim() || (p.mobile || "").trim()))
            .map(({ c, p }) => ({ client_id: c.uuid, person_name: (p.name || "").trim() || null, mobile: (p.mobile || "").trim() || null, email: (p.email || "").trim() || null, is_primary: true }));
          if (contactRows.length) {
            const { error: ctErr } = await supabase.from("lto_client_contacts").insert(contactRows);
            if (ctErr) console.error("Error creating contacts during bulk import:", ctErr);
          }
        }
      }

      // Update existing companies in concurrent batches of 10
      if (existingUpdates.length > 0) {
        const CONCURRENCY = 10;
        for (let i = 0; i < existingUpdates.length; i += CONCURRENCY) {
          const chunk = existingUpdates.slice(i, i + CONCURRENCY);
          setSaveProgress(`Updating existing clients (${Math.min(i + chunk.length, existingUpdates.length)} of ${existingUpdates.length})...`);
          await Promise.all(
            chunk.map(async ({ uuid, payload, person }) => {
              const { error: upErr } = await supabase.from("lto_client_master").update(payload).eq("uuid", uuid);
              if (upErr) console.error("Error updating client_master during bulk import:", upErr);
              await syncClientContact(uuid, person);
            })
          );
        }
      }

      showNotification(`${importedRows.length} lead(s) imported successfully!`, "success");
      // Rows can each carry their own Group Name now, so there's no longer
      // a single group to hand back to the main form.
      onSaved();
      onClose();
    } catch (err) {
      console.error(err);
      setSaveError("An error occurred: " + err.message);
    } finally {
      setIsSaving(false);
      setSaveProgress("");
    }
  };

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} aria-hidden="true" />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="lead-import-title"
        className="relative z-10 bg-card border rounded-lg shadow-lg w-full mx-4"
        style={{
          maxWidth: "95vw",
          maxHeight: "92vh",
          display: "flex",
          flexDirection: "column",
        }}
      >
        <div className="px-4 py-3 border-b">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-md bg-accent text-primary flex items-center justify-center flex-shrink-0">
                <svg aria-hidden="true" className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M9 19l3 3m0 0l3-3m-3 3V10" />
                </svg>
              </div>
              <h2 id="lead-import-title" className="text-base font-semibold text-foreground">Import Leads from Excel</h2>
            </div>
            <button type="button" onClick={onClose} aria-label="Close" className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground flex-shrink-0">
              <svg aria-hidden="true" className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4 min-h-[180px]">
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="h-9 px-4 rounded-md bg-primary text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    Select File
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".xlsx, .xls"
                    aria-label="Excel file"
                    className="hidden"
                    onChange={handleFileChange}
                  />
                  <span className="text-xs text-muted-foreground truncate max-w-[200px]" title={fileName}>
                    {fileName || "No file chosen"}
                  </span>
                </div>
              </div>

              {importedRows.length > 0 && (
                <div className="border rounded-lg overflow-hidden bg-secondary/50">
                  <div className="overflow-x-auto max-h-[300px]">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-secondary text-foreground font-semibold border-b">
                          <th className="px-3 py-2 text-muted-foreground font-bold w-10">#</th>
                          {DISPLAY_COLUMNS.map((col) => (
                            <th key={col.key} className="px-3 py-2 font-bold whitespace-nowrap">
                              {col.label}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {importedRows.map((row, idx) => (
                          <tr
                            key={idx}
                            className="border-b bg-card hover:bg-secondary transition-colors"
                          >
                            <td className="px-3 py-2 text-muted-foreground font-medium">{idx + 1}</td>
                            {DISPLAY_COLUMNS.map((col) => (
                              <td
                                key={col.key}
                                className={`px-3 py-2 whitespace-nowrap max-w-[140px] truncate ${col.key === "groupName" ? "text-foreground font-semibold bg-accent" : "text-foreground"}`}
                                title={row[col.key] || ""}
                              >
                                {row[col.key] || <span className="text-muted-foreground">—</span>}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {saveError && (
                <div className="flex items-center gap-2 px-4 py-3 bg-destructive/10 border border-destructive/30 rounded-md text-sm text-destructive" role="alert">
                  {saveError}
                </div>
              )}
            </div>
        </div>

        <div className="flex items-center justify-between px-4 py-3 border-t bg-secondary/50 rounded-b-lg">
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 rounded-md border border-input bg-card text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={isSaving || importedRows.length === 0}
            className="h-9 px-4 rounded-md bg-primary text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isSaving ? (saveProgress || "Saving...") : `Save ${importedRows.length > 0 ? `(${importedRows.length})` : ""} Leads`}
          </button>
        </div>
      </div>
    </div>
  );
}

// scroll-mb keeps a focused field clear of the sticky Save bar.
const inputClass = "w-full scroll-mb-24 rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none";
const gridClass = "grid grid-cols-1 gap-x-4 gap-y-3 @md:grid-cols-2 @5xl:grid-cols-4";

function Field({ id, label, required, className = "", children }) {
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-foreground">
        {label} {required && <span className="text-destructive">*</span>}
      </label>
      {children}
    </div>
  );
}

// px-2: browsers indent a select's text by 4px, so it lines up with px-3 inputs.
function Select({ id, value, onChange, options, placeholder, required }) {
  return (
    <select id={id} value={value} onChange={onChange} required={required} className={`h-9 ${inputClass.replace("px-3", "px-2")}`}>
      <option value="">{options ? placeholder : "Loading..."}</option>
      {(options || []).map((o) => <option key={o} value={o}>{o}</option>)}
    </select>
  );
}

function Section({ title, action, children }) {
  return (
    <section className="space-y-3 p-4">
      <div className="flex min-h-8 items-center justify-between">
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

// ─── Main Leads Component ─────────────────────────────────────────────────────
function Leads() {
  const [searchParams] = useSearchParams();
  const initialCompanyName = searchParams.get("companyName") || "";
  const initialPhoneNumber = searchParams.get("phoneNumber") || "";
  const initialPersonName = searchParams.get("personName") || "";
  const initialLocation = searchParams.get("location") || "";
  const initialEmail = searchParams.get("email") || "";
  const initialState = searchParams.get("state") || "";
  const initialGroupName = searchParams.get("groupName") || "";
  const initialGst = searchParams.get("gstNumber") || "";
  const initialAddress = searchParams.get("billingAddress") || "";
  const initialScName = searchParams.get("scName") || "";

  const [isSubmitting, setIsSubmitting] = useState(false);
  const { askDuplicate, duplicateDialog } = useDuplicateOpenRecordsDialog();
  const [showImportModal, setShowImportModal] = useState(false);
  const [formData, setFormData] = useState({
    receiverName: "",
    source: "",
    companyName: initialCompanyName,
    phoneNumber: initialPhoneNumber,
    salespersonName: initialPersonName,
    location: initialLocation,
    email: initialEmail,
    contactPersons: [{ name: initialPersonName, designation: "", number: initialPhoneNumber }],
    state: initialState,
    address: initialAddress,
    nob: "",
    salesType: "",
    gst: initialGst,
    notes: "",
    scName: initialScName,
    groupName: initialGroupName,
    customerRegistrationForm: "",
    creditAccess: "",
    creditDays: "",
    creditLimit: "",
  });

  // Both lists fill in behind the form; it can be typed into meanwhile.
  const queryClient = useQueryClient();
  const dropdownsQuery = useFormDropdowns();
  const clientsQuery = useFormClients();
  const dropdowns = dropdownsQuery.data;
  const clients = clientsQuery.data;

  // Persons of the company picked in the form, for the "Pick contact person" selector.
  const [companyContacts, setCompanyContacts] = useState([]);
  const pickedClientRef = useRef(null); // uuid; a late contacts reply for another company is dropped
  // What the current company filled in (or Client Master, via the URL): taken back when the company changes.
  const autoFilledRef = useRef({
    phoneNumber: initialPhoneNumber,
    salespersonName: initialPersonName,
    location: initialLocation,
    email: initialEmail,
    state: initialState,
    address: initialAddress,
    gst: initialGst,
    scName: initialScName,
    groupName: initialGroupName,
  });

  const { showNotification = () => {}, currentUser = null } = useContext(AuthContext) || {};

  // SC (and, for group companies, CRE) assignment for a brand-new company
  // used to be computed here via a useEffect writing to React state, gated
  // on Sales Type + NOB + company name all being filled + clientMasterRecords
  // already loaded -- if that hadn't resolved by submit time, the new
  // company/lead silently got no SC assigned, with no visible error. Now
  // computed atomically inside handleSubmit via resolveScAndCreForNewCompany
  // (src/utils/scAssignment.js), right before the lto_client_master insert
  // that actually needs the value -- see handleSubmit.

  const handleChange = (e) => {
    const { id, value } = e.target;
    setFormData((prevData) => ({
      ...prevData,
      [id]: value,
    }));
  };

  const groupNames = useMemo(() => uniqueSorted((clients || []).map((c) => c.company_group_name)), [clients]);

  // Companies of the selected group (all of them when no group is selected).
  const availableCompanyRecords = useMemo(() => clientsOfGroup(clients, formData.groupName), [clients, formData.groupName]);
  const companyNames = useMemo(() => uniqueSorted(availableCompanyRecords.map((c) => c.company_name)), [availableCompanyRecords]);

  // Call when the company changes: returns the form without the previous company's details.
  const dropPickedCompany = () => {
    const auto = autoFilledRef.current;
    pickedClientRef.current = null;
    autoFilledRef.current = {};
    setCompanyContacts([]);
    return {
      ...clearAutoFilled(formData, auto),
      contactPersons: formData.contactPersons.map((p) => clearAutoFilled(p, { name: auto.salespersonName, number: auto.phoneNumber })),
    };
  };

  const handleSelectGroup = (groupName) => {
    if (groupName) setFormData({ ...dropPickedCompany(), groupName, companyName: "" });
    else setFormData((prev) => ({ ...prev, groupName: "" }));
  };

  const handleTypeCompany = (companyName) => setFormData({ ...dropPickedCompany(), companyName });

  const handleSelectCompany = async (companyName) => {
    const client = findClient(availableCompanyRecords, companyName);
    const base = { ...dropPickedCompany(), companyName };
    if (!client) {
      setFormData(base);
      return;
    }

    const details = changedValues({
      groupName: client.company_group_name?.trim(),
      state: client.state,
      address: client.billing_address,
      gst: client.gst_number,
      scName: client.sc_name,
      creditDays: client.credit_days && String(client.credit_days),
      creditLimit: client.credit_limit && String(client.credit_limit),
    }, base);
    autoFilledRef.current = details;
    setFormData({ ...base, ...details });

    // Persons of this company: the primary one prefills the form, the rest
    // are offered in the "Pick contact person" selector.
    pickedClientRef.current = client.uuid;
    try {
      const people = await fetchClientContacts(client.uuid);
      if (pickedClientRef.current !== client.uuid) return;
      setCompanyContacts(people);
      const person = changedValues({ salespersonName: people[0]?.person_name, phoneNumber: people[0]?.mobile, email: people[0]?.email }, base);
      autoFilledRef.current = { ...autoFilledRef.current, ...person };
      // Leave alone whatever was typed while the request was running.
      setFormData((prev) => ({ ...prev, ...Object.fromEntries(Object.entries(person).filter(([key]) => prev[key] === base[key])) }));
    } catch (error) {
      console.error("Error fetching client contacts:", error);
      if (pickedClientRef.current === client.uuid) showNotification("Could not load this company's contact persons. Please type them in.", "error");
    }
  };

  // Fills Person Name / Phone / Email from one of the company's saved persons.
  const handlePickContact = (idx) => {
    const person = companyContacts[Number(idx)];
    if (!person) return;
    const values = { salespersonName: person.person_name || "", phoneNumber: person.mobile || "", email: person.email || "" };
    autoFilledRef.current = { ...autoFilledRef.current, ...values };
    setFormData((prev) => ({ ...prev, ...values }));
  };

  const handleContactPersonChange = (index, field, value) => {
    const updatedContactPersons = [...formData.contactPersons];
    updatedContactPersons[index] = {
      ...updatedContactPersons[index],
      [field]: value,
    };
    setFormData({
      ...formData,
      contactPersons: updatedContactPersons,
    });
  };

  const addContactPerson = () => {
    if (formData.contactPersons.length < 3) {
      setFormData({
        ...formData,
        contactPersons: [...formData.contactPersons, { name: "", designation: "", number: "" }],
      });
    }
  };

  const removeContactPerson = (index) => {
    const updatedContactPersons = [...formData.contactPersons];
    updatedContactPersons.splice(index, 1);
    setFormData({
      ...formData,
      contactPersons: updatedContactPersons,
    });
  };

  const downloadTemplate = async () => {
    try {
      const XLSX = await loadXlsx();
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.aoa_to_sheet([TEMPLATE_HEADERS]);
      ws["!cols"] = TEMPLATE_HEADERS.map(() => ({ wch: 24 }));
      XLSX.utils.book_append_sheet(wb, ws, "Lead Import Template");
      XLSX.writeFile(wb, "Lead_Import_Template.xlsx");
    } catch (error) {
      console.error("Template download failed:", error);
      showNotification("Could not create the template. Refresh the page and try again.", "error");
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!formData.groupName || !formData.groupName.trim()) {
      showNotification("Group Name is required.", "error");
      return;
    }
    setIsSubmitting(true);

    try {
      // 0. Same company already has open leads / enquiries in Enquiry Tracker
      //    Pending? Warn (before anything is written); the user can still go on.
      const dupCompany = (formData.companyName || "").trim();
      let openRecords = []; // also logged once the lead is created (below)
      if (dupCompany) {
        try {
          openRecords = await fetchOpenRecordsForCompany(dupCompany);
        } catch (checkErr) {
          console.warn("Open-records check failed, continuing:", checkErr);
        }
        if (openRecords.length > 0) {
          const proceed = await askDuplicate({ companyName: dupCompany, records: openRecords });
          if (!proceed) return;
        }
      }

      // 1. Check if company exists in client_master. If it's brand new,
      //    resolve SC (and, for group companies, CRE) BEFORE inserting, so
      //    the assignment lands in the SAME atomic insert -- see
      //    src/utils/scAssignment.js for the group-copy vs round-robin rule.
      let assignedScName = formData.scName ? formData.scName.trim() : null;
      let assignedCrmName = null;
      // Mutual backfill between lto_leads and lto_client_master for Sales
      // Type: whichever side is missing it inherits from the other, neither
      // overwrites a value that's already present. finalSalesType is what
      // actually gets written to THIS lead; existingClientSalesType (read
      // below, for an existing company only) is what client_master's
      // post-insert update (further down) checks before writing back.
      let finalSalesType = formData.salesType ? formData.salesType.trim() : "";
      let existingClientSalesType = null;
      const clientMasterBackfill = {};
      const compNameTrimmed = (formData.companyName || "").trim();
      if (compNameTrimmed) {
        // Literal (wildcard-escaped), duplicate-safe lookup: a name containing
        // % or _, or two master rows with the same name, must not make the
        // client look "not found" and skip the master's SC/CRM.
        const { data: existingRows, error: clientCheckErr } = await supabase
          .from("lto_client_master")
          .select("uuid, company_name, sales_type, sc_name, crm_name, company_group_name")
          .ilike("company_name", escapeLike(compNameTrimmed))
          .order("updated_at", { ascending: false })
          .limit(1);
        const existingClient = existingRows && existingRows.length > 0 ? existingRows[0] : null;

        if (!clientCheckErr && existingClient) {
          existingClientSalesType = existingClient.sales_type ? existingClient.sales_type.trim() : "";
          if (!finalSalesType && existingClientSalesType) finalSalesType = existingClientSalesType;

          // Existing company (e.g. added manually via Master > Add Client)
          // may still have no SC/CRM. Same rule as a brand-new company:
          // real group -> copy the group's SC+CRM; OTHER CLIENTS/no group
          // -> sc_distribution round-robin for SC only (CRM comes later,
          // at order conversion).
          // Client Master is the source of truth: its SC/CRM win over whatever
          // the form carried (the form value is only a fallback when the
          // master has none).
          if (existingClient.sc_name) {
            assignedScName = existingClient.sc_name;
          }
          assignedCrmName = existingClient.crm_name || null;
          if (existingClient.sc_name && !existingClient.crm_name) {
            // SC is known but CRM is not: take the group's CRM (no SC rotation).
            const groupCrm = await resolveGroupCrm(existingClient.company_group_name || formData.groupName);
            if (groupCrm) {
              assignedCrmName = groupCrm;
              clientMasterBackfill.crm_name = groupCrm;
            }
          }
          if (!existingClient.sc_name) {
            const resolved = await resolveScAndCreForNewCompany({
              groupName: existingClient.company_group_name || formData.groupName,
              salesType: finalSalesType,
              leadSource: formData.source,
              nob: formData.nob,
            });
            if (resolved.scName) {
              assignedScName = resolved.scName;
              clientMasterBackfill.sc_name = resolved.scName;
            }
            if (!existingClient.crm_name && resolved.crmName) {
              assignedCrmName = resolved.crmName;
              clientMasterBackfill.crm_name = resolved.crmName;
            }
          }
        }

        if (!clientCheckErr && existingClient?.uuid) {
          // Record this lead's person against the client (no overwrite).
          await syncClientContact(existingClient.uuid, { name: formData.salespersonName, mobile: formData.phoneNumber, email: formData.email });
        }

        if (!clientCheckErr && !existingClient) {
          const resolved = await resolveScAndCreForNewCompany({
            groupName: formData.groupName,
            salesType: formData.salesType,
            leadSource: formData.source,
            nob: formData.nob,
          });
          assignedScName = resolved.scName || assignedScName;
          assignedCrmName = resolved.crmName;

          // Insert new row into client_master
          const newClientPayload = {
            company_name: compNameTrimmed,
            company_group_name: formData.groupName ? formData.groupName.trim() : null,
            state: formData.state ? formData.state.trim() : null,
            state_code: getStateCodeFromName(formData.state),
            billing_address: formData.address ? formData.address.trim() : null,
            gst_number: formData.gst ? formData.gst.trim() : null,
            sc_name: assignedScName,
            crm_name: assignedCrmName,
            credit_days: formData.creditDays ? parseInt(formData.creditDays, 10) : null,
            credit_limit: formData.creditLimit ? parseFloat(formData.creditLimit) : null,
            sales_type: finalSalesType || null,
            "isRelevant": true,
            category: "sales"
          };

          const { data: newClientRow, error: cmInsertErr } = await supabase
            .from("lto_client_master")
            .insert([newClientPayload])
            .select("uuid")
            .single();

          if (cmInsertErr) {
            console.error("Error inserting into client_master:", cmInsertErr);
          } else {
            queryClient.invalidateQueries({ queryKey: FORM_CLIENTS_KEY });
            await syncClientContact(newClientRow?.uuid, { name: formData.salespersonName, mobile: formData.phoneNumber, email: formData.email });
          }
        }
      }

      // Fetch TAT for Stage='Call-Tracker for Leads' (defaults to 1 hr if null/missing)
      let tatDurationMinutes = 60;
      try {
        const { data: tatData } = await supabase
          .from("lto_tat_config")
          .select("tat_duration")
          .eq("stage_name", "Call-Tracker for Leads")
          .maybeSingle();

        if (tatData && tatData.tat_duration !== null && tatData.tat_duration !== undefined) {
          tatDurationMinutes = Number(tatData.tat_duration) || 60;
        }
      } catch (tatErr) {
        console.error("Error fetching TAT config:", tatErr);
      }

      const createdAtDate = new Date();
      const plannedAtDate = new Date(
        createdAtDate.getTime() + (tatDurationMinutes * 60000)
      );

      // 2. Fetch freshest lead number right before insert to prevent duplicate key error
      const [authoritiveLeadNo] = await generateNextImportLeadNumbers(1);

      const leadData = {
        created_at: createdAtDate.toISOString(),
        planned_at: plannedAtDate.toISOString(),
        lead_no: authoritiveLeadNo,
        lead_receiver_name: formData.receiverName || "",
        lead_source: formData.source || "",
        company_name: formData.companyName || "",
        phone_number: formData.phoneNumber || "",
        person_name: formData.salespersonName || "",
        sc_name: assignedScName || "",
        crm_name: assignedCrmName || null,
        location: formData.location || "",
        email_address: formData.email || "",
        state: formData.state || "",
        address: formData.address || "",
        nob: formData.nob || "",
        gst_number: formData.gst || "",
        sales_type: finalSalesType || "",
        additional_notes: formData.notes || "",
        customer_registration_form: formData.customerRegistrationForm || "",
        credit_access: formData.creditAccess || "",
        credit_days: formData.creditDays ? parseInt(formData.creditDays, 10) : null,
        credit_limit: formData.creditLimit ? parseFloat(formData.creditLimit) : null,
        company_group_name: formData.groupName || "",
      };

      const { data: insertedLead, error } = await supabase
        .from("lto_leads")
        .insert([leadData])
        .select("id")
        .single();
      if (error) throw error;

      // Contact persons were being collected in the form but never actually
      // persisted -- lto_lead_contacts had no insert path at all. Only
      // rows with a name filled in are worth saving.
      const contactRows = (formData.contactPersons || [])
        .filter((person) => person.name && person.name.trim())
        .map((person) => ({
          lead_id: insertedLead.id,
          person_name: person.name.trim(),
          designation: person.designation ? person.designation.trim() : null,
          phone_number: person.number ? person.number.trim() : null,
        }));

      if (contactRows.length > 0) {
        const { error: contactsError } = await supabase
          .from("lto_lead_contacts")
          .insert(contactRows);

        if (contactsError) {
          console.error("Error inserting lead contacts:", contactsError);
        }
      }

      if (compNameTrimmed) {
        const clientMasterUpdate = {
          ...clientMasterBackfill,
          already_in_tracker: `Call-Tracker (${authoritiveLeadNo})`,
        };
        // Backfill client_master's Sales Type from this lead only if
        // client_master had none yet -- never overwrite an existing value.
        if (!existingClientSalesType && finalSalesType) {
          clientMasterUpdate.sales_type = finalSalesType;
        }
        await supabase
          .from("lto_client_master")
          .update(clientMasterUpdate)
          .ilike("company_name", compNameTrimmed);
      }

      // SC/CRE round-robin rotation for brand-new companies already happened
      // atomically in step 1, inside resolveScAndCreForNewCompany -- no
      // separate post-hoc rotation step needed here anymore.

      // The user confirmed "Create anyway" over existing open records: log it
      // (bell + Duplicate Enquiry Logs). Best-effort -- never blocks the lead.
      if (openRecords.length > 0) {
        try {
          await logDuplicateEnquiry({
            companyName: dupCompany,
            newRecordType: "lead",
            newRecordId: insertedLead.id,
            newRecordNo: authoritiveLeadNo,
            createdBy: currentUser?.fullName || currentUser?.username,
            openRecords,
          });
        } catch (logErr) {
          console.warn("Could not write the duplicate-enquiry log:", logErr);
        }
      }

      showNotification(`Lead created successfully! Lead No: ${authoritiveLeadNo}`, "success");
      setFormData({
        receiverName: "",
        source: "",
        companyName: "",
        phoneNumber: "",
        salespersonName: "",
        location: "",
        email: "",
        contactPersons: [{ name: "", designation: "", number: "" }],
        state: "",
        address: "",
        customerRegistrationForm: "",
        creditAccess: "",
        creditDays: "",
        creditLimit: "",
        nob: "",
        salesType: "",
        gst: "",
        notes: "",
        scName: "",
        groupName: "",
      });
      dropPickedCompany();
    } catch (error) {
      console.error("Error submitting lead:", error);
      showNotification("Error creating lead: " + error.message, "error");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="@container w-full">
      {duplicateDialog}
      {showImportModal && (
        <ExcelImportModal
          onClose={() => setShowImportModal(false)}
          onSaved={() => queryClient.invalidateQueries({ queryKey: FORM_CLIENTS_KEY })}
        />
      )}

      <div className="rounded-lg border bg-card">
        <div className="px-4 py-3 border-b flex items-center justify-between flex-wrap gap-2">
          <div>
            <h2 className="text-base font-semibold text-foreground">New Lead</h2>
            <p className="text-xs text-muted-foreground">Fill in the lead information below</p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={downloadTemplate}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-input bg-card px-3 text-xs font-medium text-foreground transition-colors hover:bg-accent"
            >
              <svg aria-hidden="true" className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
              </svg>
              Download Template
            </button>
            <button
              type="button"
              onClick={() => setShowImportModal(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90"
            >
              <svg aria-hidden="true" className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M9 19l3 3m0 0l3-3m-3 3V10" />
              </svg>
              Import Excel
            </button>
          </div>
        </div>

        <FormListsAlert queries={[dropdownsQuery, clientsQuery]} />

        <form onSubmit={handleSubmit}>
          <div className="divide-y">
            <Section title="Lead">
              <div className={gridClass}>
                <Field id="receiverName" label="Lead Receiver Name" required>
                  <Select id="receiverName" value={formData.receiverName} onChange={handleChange} options={dropdowns?.lead_receiver_name} placeholder="Select receiver" required />
                </Field>
                <Field id="source" label="Lead Source" required>
                  <Select id="source" value={formData.source} onChange={handleChange} options={dropdowns?.lead_source} placeholder="Select source" required />
                </Field>
                <Field id="salesType" label="Sales Type" required>
                  <Select id="salesType" value={formData.salesType} onChange={handleChange} options={dropdowns?.sales_type} placeholder="Select sales type" required />
                </Field>
                <Field id="nob" label="Nature of Business (NOB)" required>
                  <Select id="nob" value={formData.nob} onChange={handleChange} options={dropdowns?.nob} placeholder="Select nature of business" required />
                </Field>
              </div>
            </Section>

            <Section title="Company">
              <div className={gridClass}>
                <Field id="groupName" label="Group Name" required>
                  <GroupCombobox
                    id="groupName"
                    value={formData.groupName}
                    options={groupNames}
                    onChange={handleSelectGroup}
                    allowCreate={false}
                    placeholder="Search or select group"
                    emptyText={clients ? "No groups found" : "Loading groups..."}
                    noMatchText="No matching group found"
                    required
                  />
                </Field>
                <Field id="companyName" label="Company Name" required>
                  <GroupCombobox
                    id="companyName"
                    value={formData.companyName}
                    options={companyNames}
                    onChange={handleSelectCompany}
                    onType={handleTypeCompany}
                    allowCreate={false}
                    placeholder="Select or type a new company"
                    emptyText={clients ? "No company in this group yet. Type a new one to add it." : "Loading companies..."}
                    noMatchText="Not in the list. It will be added as a new company."
                    required
                  />
                </Field>
                <Field id="state" label="State">
                  <Select id="state" value={formData.state} onChange={handleChange} options={dropdowns?.state} placeholder="Select state" />
                </Field>
                <Field id="gst" label="GST Number">
                  <input id="gst" value={formData.gst} onChange={handleChange} className={`h-9 ${inputClass}`} placeholder="GST number" />
                </Field>
                <Field id="address" label="Address" className="@md:col-span-2">
                  <textarea id="address" value={formData.address} onChange={handleChange} className={`resize-none py-2 ${inputClass}`} placeholder="Enter complete address" rows="2" />
                </Field>
                <Field id="creditDays" label="Credit Days">
                  <Select id="creditDays" value={formData.creditDays} onChange={handleChange} options={dropdowns?.credit_days} placeholder="Select credit days" />
                </Field>
                <Field id="creditLimit" label="Credit Limit">
                  <input
                    type="number"
                    step="1"
                    min="0"
                    id="creditLimit"
                    value={formData.creditLimit}
                    onChange={(e) => {
                      if (/^\d*$/.test(e.target.value)) handleChange(e);
                    }}
                    className={`h-9 ${inputClass}`}
                    placeholder="Enter whole number"
                  />
                </Field>
              </div>
            </Section>

            <Section
              title="Contact"
              action={formData.contactPersons.length < 3 && (
                <button
                  type="button"
                  onClick={addContactPerson}
                  className="inline-flex h-8 items-center rounded-md border border-primary/30 px-3 text-xs font-medium text-primary transition-colors hover:bg-accent hover:text-accent-foreground"
                >
                  Add Person
                </button>
              )}
            >
              <div className={gridClass}>
                <Field id="salespersonName" label="Person Name" required>
                  <input id="salespersonName" value={formData.salespersonName} onChange={handleChange} className={`h-9 ${inputClass}`} placeholder="Enter person name" required />
                  {companyContacts.length > 1 && (
                    <select
                      aria-label="Pick contact person"
                      value=""
                      onChange={(e) => handlePickContact(e.target.value)}
                      className="mt-1 h-8 w-full rounded-md border border-input bg-card px-2 text-xs text-muted-foreground focus:border-primary focus:outline-none"
                    >
                      <option value="">Pick another contact person ({companyContacts.length})</option>
                      {companyContacts.map((c, i) => (
                        <option key={i} value={i}>{[c.person_name, c.mobile].filter(Boolean).join(" - ")}{c.is_primary ? " (primary)" : ""}</option>
                      ))}
                    </select>
                  )}
                </Field>
                <Field id="phoneNumber" label="Person Number" required>
                  <input id="phoneNumber" type="tel" value={formData.phoneNumber} onChange={handleChange} className={`h-9 ${inputClass}`} placeholder="Enter phone number" required />
                </Field>
                <Field id="email" label="Email Address">
                  <input id="email" type="email" value={formData.email} onChange={handleChange} className={`h-9 ${inputClass}`} placeholder="Enter email address" />
                </Field>
                <Field id="location" label="Location">
                  <input id="location" value={formData.location} onChange={handleChange} className={`h-9 ${inputClass}`} placeholder="Enter location" />
                </Field>
              </div>

              {formData.contactPersons.map((person, index) => (
                <div key={index} className="rounded-lg border bg-secondary/50 p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <h4 className="text-xs font-semibold text-foreground">Contact Person {index + 1}</h4>
                    {index > 0 && (
                      <button
                        type="button"
                        onClick={() => removeContactPerson(index)}
                        className="rounded-md px-2 py-1 text-xs font-medium text-destructive transition-colors hover:bg-destructive/10"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-1 gap-3 @xl:grid-cols-3">
                    <Field id={`person-${index}-name`} label="Name">
                      <input id={`person-${index}-name`} value={person.name} onChange={(e) => handleContactPersonChange(index, "name", e.target.value)} className={`h-9 ${inputClass}`} placeholder="Contact name" />
                    </Field>
                    <Field id={`person-${index}-designation`} label="Designation">
                      <Select id={`person-${index}-designation`} value={person.designation} onChange={(e) => handleContactPersonChange(index, "designation", e.target.value)} options={dropdowns?.designation} placeholder="Select designation" />
                    </Field>
                    <Field id={`person-${index}-number`} label="Phone Number">
                      <input id={`person-${index}-number`} type="tel" value={person.number} onChange={(e) => handleContactPersonChange(index, "number", e.target.value)} className={`h-9 ${inputClass}`} placeholder="Contact number" />
                    </Field>
                  </div>
                </div>
              ))}

              <Field id="notes" label="Additional Notes">
                <textarea id="notes" value={formData.notes} onChange={handleChange} className={`resize-none py-2 ${inputClass}`} placeholder="Enter any additional information" rows="2" />
              </Field>
            </Section>
          </div>

          <div className="sticky -bottom-4 z-10 flex justify-end rounded-b-lg border-t bg-card px-4 py-3 md:-bottom-6">
            <button
              type="submit"
              disabled={isSubmitting}
              className="h-9 px-4 rounded-md bg-primary text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSubmitting ? "Saving..." : "Save Lead"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default Leads;
