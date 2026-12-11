// Client Master > Bulk Import: CSV template, parse + normalize + validate, and
// the write step. Nothing is written until the admin confirms the preview.
//
// Rules (agreed with the admin):
//   - a company that already exists (name match ignoring case / spacing) is
//     SKIPPED, never updated; a repeat inside the file is an error;
//   - State / SC / CRM / Service CRM / Group are matched to the dropdown's
//     own spelling after fixing casing and spacing; no match = row error
//     (a brand-new Group is allowed, as in the Add Client form);
//   - a real (not OTHER CLIENTS) group that already has an SC/CRM locks this
//     client to it, like the Add Client form;
//   - Client Type: New / Existing / Lost (blank = New). Existing generates the
//     Client Code after the insert; one the system would not call Existing
//     (no order yet) gets a warning with the reason (lto_client_type_preview);
//   - one contact person per row (Contact Name / Mobile / Email / Designation);
//   - rows whose Company Name starts with "(SAMPLE)" (the template's examples)
//     are ignored; at most CLIENT_IMPORT_MAX_ROWS data rows per file.
import supabase from "./supabase";
import { fetchAllRows } from "./fetchAllRows";
import { parseCsv, downloadCsvText } from "./itemSpecsCsv";
import { getStateCodeFromName } from "./gstStateCodes";
import { isOtherClientsGroup } from "./scAssignment";
import { generateAndAssignClientCode } from "../pages/Master/ClientCodeGen";

export const CLIENT_IMPORT_MAX_ROWS = 500;
const SAMPLE_PREFIX = "(SAMPLE)";
const SALES_TYPES = ["NBD", "NBD_CRR", "CRR"];
const CLIENT_TYPES = ["New", "Existing", "Lost"];

const COLS = [
  { key: "company", label: "Company Name", required: true },
  { key: "group", label: "Company Group" },
  { key: "sc", label: "SC Name" },
  { key: "crm", label: "CRM Name" },
  { key: "serviceCrm", label: "Service CRM" },
  { key: "state", label: "State" },
  { key: "stateCode", label: "State Code" },
  { key: "gst", label: "GST Number" },
  { key: "creditDays", label: "Credit Days" },
  { key: "creditLimit", label: "Credit Limit" },
  { key: "salesType", label: "Sales Type" },
  { key: "billing", label: "Billing Address" },
  { key: "clientType", label: "Client Type" },
  { key: "contactName", label: "Contact Name" },
  { key: "contactMobile", label: "Contact Mobile" },
  { key: "contactEmail", label: "Contact Email" },
  { key: "contactDesignation", label: "Contact Designation" },
];
export const CLIENT_IMPORT_COLUMNS = COLS;

// ---- small normalizers ------------------------------------------------------

const squash = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
const keyOf = (v) => squash(v).toLowerCase();
const headerKey = (v) => String(v ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const titleCase = (v) => squash(v).toLowerCase().replace(/(^|[\s.'-])([a-z])/g, (_, p, c) => p + c.toUpperCase());

const csvEscape = (v) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

// Canonical-spelling lookup for a dropdown list: "khushi  khemani" -> "KHUSHI KHEMANI".
const canonMap = (list) => new Map((list || []).map((o) => [keyOf(o), squash(o)]));

// ---- template ---------------------------------------------------------------

// Sample rows use real dropdown values, so every header shows what is allowed.
export function buildClientTemplateCsv({ states = [], scs = [], crms = [], serviceCrms = [], groups = [] } = {}) {
  const pick = (list, i, fallback = "") => (list.length ? list[i % list.length] : fallback);
  const state1 = pick(states, 0);
  const state2 = pick(states, 1);
  const rows = [
    // Full row: every column filled, Existing client in a group.
    {
      company: `${SAMPLE_PREFIX} ABC Constructions Pvt Ltd`, group: pick(groups, 0, "ABC GROUP"), sc: pick(scs, 0), crm: pick(crms, 0),
      serviceCrm: pick(serviceCrms, 0), state: state1, stateCode: getStateCodeFromName(state1) || "22", gst: "22AAAAA0000A1Z5",
      creditDays: "30", creditLimit: "500000", salesType: "NBD_CRR", billing: "Plot 12, Industrial Area, City - 492001",
      clientType: "Existing", contactName: "Ramesh Kumar", contactMobile: "9876543210", contactEmail: "ramesh@abc.com", contactDesignation: "Purchase Manager",
    },
    // Minimal row: only the required column + a type.
    {
      company: `${SAMPLE_PREFIX} XYZ Traders`, group: "", sc: "", crm: "", serviceCrm: "", state: "", stateCode: "", gst: "",
      creditDays: "", creditLimit: "", salesType: "", billing: "", clientType: "New",
      contactName: "", contactMobile: "", contactEmail: "", contactDesignation: "",
    },
    // Another type / sales type / state.
    {
      company: `${SAMPLE_PREFIX} PQR Enterprises`, group: "OTHER CLIENTS", sc: pick(scs, 1), crm: pick(crms, 1),
      serviceCrm: pick(serviceCrms, 1), state: state2, stateCode: getStateCodeFromName(state2) || "", gst: "",
      creditDays: "0", creditLimit: "0", salesType: "NBD", billing: "Main Road, Town", clientType: "Lost",
      contactName: "Suresh Patel", contactMobile: "9123456780", contactEmail: "", contactDesignation: "Owner",
    },
    {
      company: `${SAMPLE_PREFIX} LMN Industries`, group: "", sc: pick(scs, 2), crm: pick(crms, 2), serviceCrm: "", state: pick(states, 2), stateCode: "",
      gst: "", creditDays: "15", creditLimit: "250000.50", salesType: "CRR", billing: "", clientType: "New",
      contactName: "", contactMobile: "9000000001", contactEmail: "info@lmn.com", contactDesignation: "",
    },
  ];
  const lines = [COLS.map((c) => csvEscape(c.label)).join(",")];
  rows.forEach((r) => lines.push(COLS.map((c) => csvEscape(r[c.key])).join(",")));
  return lines.join("\r\n");
}

export function downloadClientTemplate(options) {
  downloadCsvText("client_master_import_template.csv", buildClientTemplateCsv(options));
}

// ---- analyze ----------------------------------------------------------------

const GST_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalizeNumber(raw, { integer }) {
  const s = squash(raw).replace(/[₹,\s]/g, "").replace(/^rs\.?/i, "");
  if (s === "") return { value: null };
  if (!/^-?\d+(\.\d+)?$/.test(s)) return { error: "not a number" };
  const n = Number(s);
  if (n < 0) return { error: "cannot be negative" };
  if (integer && !Number.isInteger(n)) return { error: "must be a whole number" };
  return { value: n };
}

function normalizeMobile(raw) {
  let d = String(raw ?? "").replace(/\D/g, "");
  if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  return d;
}

const chunk = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));

/**
 * @param {string} text CSV text
 * @param {{states,scs,crms,serviceCrms,groups}} options dropdown lists (same ones the Add Client form uses)
 * @returns {Promise<{rows, summary, ignoredSamples}>}
 */
export async function analyzeClientImport(text, options) {
  const table = parseCsv(text).filter((r) => r.some((c) => String(c).trim() !== ""));
  if (table.length === 0) throw new Error("The file is empty.");

  const headerCells = table[0].map(headerKey);
  const colIdx = {};
  COLS.forEach((c) => { colIdx[c.key] = headerCells.indexOf(headerKey(c.label)); });
  if (colIdx.company < 0) throw new Error('This file has no "Company Name" column. Please download the template and use it.');
  const dataRows = table.slice(1);
  if (dataRows.length === 0) throw new Error("The file has a header but no data rows.");
  if (dataRows.length > CLIENT_IMPORT_MAX_ROWS) {
    throw new Error(`The file has ${dataRows.length} rows. At most ${CLIENT_IMPORT_MAX_ROWS} rows can be imported at a time. Please split the file.`);
  }
  const cell = (r, key) => (colIdx[key] >= 0 ? String(r[colIdx[key]] ?? "") : "");

  const stateMap = canonMap(options.states);
  const scMap = canonMap(options.scs);
  const crmMap = canonMap(options.crms);
  const serviceCrmMap = canonMap(options.serviceCrms);

  // Existing companies + groups (canonical spelling) in the database.
  const { data: existing, error: exErr } = await fetchAllRows(() =>
    supabase.from("lto_client_master").select("company_name, company_group_name").order("uuid")
  );
  if (exErr) throw exErr;
  const existingCompanies = new Set((existing || []).map((r) => keyOf(r.company_name)));
  const groupMap = new Map();
  [...(options.groups || []), ...(existing || []).map((r) => r.company_group_name)].forEach((g) => {
    const s = squash(g);
    if (s && !groupMap.has(s.toLowerCase())) groupMap.set(s.toLowerCase(), s);
  });

  // SC/CRM of each referenced real group (one small lookup per group).
  const groupSibling = new Map();
  const neededGroups = new Set();
  dataRows.forEach((r) => {
    const g = groupMap.get(keyOf(cell(r, "group")));
    if (g && !isOtherClientsGroup(g)) neededGroups.add(g);
  });
  await Promise.all([...neededGroups].map(async (g) => {
    const { data } = await supabase
      .from("lto_client_master").select("sc_name, crm_name").ilike("company_group_name", g)
      .not("sc_name", "is", null).neq("sc_name", "").order("created_at", { ascending: false }).limit(1);
    if (data && data[0]) groupSibling.set(g, data[0]);
  }));

  const seenInFile = new Map();
  let ignoredSamples = 0;
  const rows = [];

  dataRows.forEach((r, i) => {
    const rowNo = i + 2; // spreadsheet row number (header is row 1)
    if (squash(cell(r, "company")).toLowerCase().startsWith(SAMPLE_PREFIX.toLowerCase())) { ignoredSamples++; return; }
    if (COLS.every((c) => squash(cell(r, c.key)) === "")) return;

    const errors = [];
    const warnings = [];
    const changes = []; // { field, from, to } -- where we reformatted what the admin typed
    const out = {};
    const set = (field, raw, value) => {
      out[field] = value;
      if (squash(raw) !== "" && String(raw).trim() !== String(value ?? "")) changes.push({ field, from: String(raw).trim(), to: String(value ?? "") });
    };

    // Company
    const companyRaw = cell(r, "company");
    const company = squash(companyRaw);
    if (!company) errors.push("Company Name is required");
    set("company_name", companyRaw, company);

    // Dropdown-backed fields
    const matchList = (rawVal, map, label, field) => {
      const v = squash(rawVal);
      if (!v) { out[field] = null; return; }
      const canon = map.get(v.toLowerCase());
      if (canon) set(field, rawVal, canon);
      else if (map.size === 0) set(field, rawVal, v);
      else { out[field] = v; errors.push(`${label} "${v}" is not in the ${label} list`); }
    };
    matchList(cell(r, "state"), stateMap, "State", "state");
    matchList(cell(r, "sc"), scMap, "SC Name", "sc_name");
    matchList(cell(r, "crm"), crmMap, "CRM Name", "crm_name");
    matchList(cell(r, "serviceCrm"), serviceCrmMap, "Service CRM", "service_crm_name");

    // Group (new groups are allowed)
    const groupRaw = cell(r, "group");
    const groupSq = squash(groupRaw);
    let group = null;
    if (groupSq) {
      const known = groupMap.get(groupSq.toLowerCase());
      if (known) group = known;
      else { group = groupSq; warnings.push(`New group "${groupSq}" will be created`); }
      set("company_group_name", groupRaw, group);
    } else out.company_group_name = null;

    // A real group that already has SC/CRM locks this client to it (Add Client form rule).
    if (group && !isOtherClientsGroup(group) && groupSibling.has(group)) {
      const sib = groupSibling.get(group);
      if ((out.sc_name && out.sc_name !== sib.sc_name) || (out.crm_name && out.crm_name !== (sib.crm_name || null))) {
        warnings.push(`SC/CRM replaced by the group's (${sib.sc_name}${sib.crm_name ? " / " + sib.crm_name : ""})`);
      }
      // Drop errors about SC/CRM we are about to overwrite anyway.
      for (let k = errors.length - 1; k >= 0; k--) if (/^(SC Name|CRM Name) /.test(errors[k])) errors.splice(k, 1);
      out.sc_name = sib.sc_name;
      out.crm_name = sib.crm_name || null;
    }

    // State code
    const scodeRaw = squash(cell(r, "stateCode"));
    if (scodeRaw) {
      const d = scodeRaw.replace(/\D/g, "");
      if (!d || d.length > 2) { errors.push(`State Code "${scodeRaw}" is not valid`); out.state_code = scodeRaw; }
      else set("state_code", scodeRaw, d.padStart(2, "0"));
    } else {
      out.state_code = (out.state && getStateCodeFromName(out.state)) || null;
      if (out.state_code) changes.push({ field: "state_code", from: "", to: out.state_code });
    }

    // GST
    const gstRaw = cell(r, "gst");
    const gst = squash(gstRaw).replace(/\s/g, "").toUpperCase();
    if (gst && !GST_RE.test(gst) && !["NA", "N/A"].includes(gst)) warnings.push(`GST "${gst}" does not look like a valid GSTIN`);
    set("gst_number", gstRaw, gst || null);

    // Credit
    const days = normalizeNumber(cell(r, "creditDays"), { integer: true });
    if (days.error) errors.push(`Credit Days ${days.error}`); else set("credit_days", cell(r, "creditDays"), days.value);
    const limit = normalizeNumber(cell(r, "creditLimit"), { integer: false });
    if (limit.error) errors.push(`Credit Limit ${limit.error}`); else set("credit_limit", cell(r, "creditLimit"), limit.value);

    // Sales type
    const stRaw = squash(cell(r, "salesType"));
    if (stRaw) {
      const st = stRaw.toUpperCase().replace(/[^A-Z]+/g, "_");
      if (SALES_TYPES.includes(st)) set("sales_type", stRaw, st);
      else { errors.push(`Sales Type "${stRaw}" must be NBD, NBD_CRR or CRR`); out.sales_type = stRaw; }
    } else out.sales_type = null;

    // Billing address
    const billRaw = cell(r, "billing");
    set("billing_address", billRaw, squash(billRaw) || null);

    // Client type
    const ctRaw = squash(cell(r, "clientType"));
    let clientType = "New";
    if (ctRaw) {
      const ct = CLIENT_TYPES.find((t) => t.toLowerCase() === ctRaw.toLowerCase());
      if (ct) { clientType = ct; if (ct !== ctRaw) changes.push({ field: "client_type", from: ctRaw, to: ct }); }
      else errors.push(`Client Type "${ctRaw}" must be New, Existing or Lost`);
    }

    // Contact person
    const nameRaw = cell(r, "contactName");
    const mobileRaw = cell(r, "contactMobile");
    const emailRaw = cell(r, "contactEmail");
    const desigRaw = cell(r, "contactDesignation");
    const contact = {
      person_name: titleCase(nameRaw) || null,
      mobile: normalizeMobile(mobileRaw) || null,
      email: squash(emailRaw).toLowerCase() || null,
      designation: squash(desigRaw) || null,
    };
    if (squash(nameRaw) && titleCase(nameRaw) !== String(nameRaw).trim()) changes.push({ field: "contact_name", from: String(nameRaw).trim(), to: contact.person_name });
    if (contact.mobile) {
      if (contact.mobile.length !== 10) errors.push(`Contact Mobile "${squash(mobileRaw)}" must be a 10-digit number`);
      else if (contact.mobile !== String(mobileRaw).trim()) changes.push({ field: "contact_mobile", from: String(mobileRaw).trim(), to: contact.mobile });
    }
    if (contact.email) {
      if (!EMAIL_RE.test(contact.email)) errors.push(`Contact Email "${contact.email}" is not valid`);
      else if (contact.email !== String(emailRaw).trim()) changes.push({ field: "contact_email", from: String(emailRaw).trim(), to: contact.email });
    }
    const hasContact = Object.values(contact).some(Boolean);
    if (hasContact && !contact.person_name && !contact.mobile) errors.push("Contact needs a name or a mobile number");

    // Duplicates
    let status = errors.length ? "error" : "valid";
    const ck = keyOf(company);
    if (company) {
      if (existingCompanies.has(ck)) {
        status = "skip";
        errors.length = 0;
        warnings.length = 0;
        warnings.push("Already exists in Client Master -- will be skipped");
      } else if (seenInFile.has(ck)) {
        status = "error";
        errors.push(`Duplicate of row ${seenInFile.get(ck)} in this file`);
      } else seenInFile.set(ck, rowNo);
    }

    rows.push({
      rowNo, status, errors, warnings, changes, clientType,
      companyName: company,
      payload: { ...out, category: "sales", updated_at: undefined },
      contact: hasContact ? contact : null,
      typeCheck: null, // filled below for Existing rows
    });
  });

  // Existing rows the system would not call Existing -> reason for the preview.
  const existingRows = rows.filter((x) => x.status === "valid" && x.clientType === "Existing");
  for (const part of chunk(existingRows, 10)) {
    await Promise.all(part.map(async (x) => {
      try {
        const { data, error } = await supabase.rpc("lto_client_type_preview", { p_company_name: x.companyName });
        if (error) throw error;
        if (data && data.suggested !== "Existing") {
          const enq = Number(data.enquiries) || 0;
          const leads = Number(data.leads) || 0;
          const open = (Number(data.open_enquiries) || 0) + (Number(data.open_leads) || 0);
          const why = enq + leads === 0
            ? "no enquiry or lead exists for this company"
            : `${enq} enquiry(ies) / ${leads} lead(s) found (${open} open), 0 orders`;
          x.typeCheck = { suggested: data.suggested, reason: `System would mark it ${data.suggested}: ${why}` };
        }
      } catch (err) {
        console.error("Client type preview failed:", err);
      }
    }));
  }

  const count = (s) => rows.filter((x) => x.status === s).length;
  return {
    rows,
    ignoredSamples,
    summary: {
      total: rows.length,
      valid: count("valid"),
      skipped: count("skip"),
      errors: count("error"),
      typeMismatch: rows.filter((x) => x.status === "valid" && x.typeCheck).length,
      toGenerateCodes: rows.filter((x) => x.status === "valid" && x.clientType === "Existing").length,
    },
  };
}

// ---- write ------------------------------------------------------------------

const clean = (payload) => {
  const p = { ...payload };
  delete p.updated_at;
  Object.keys(p).forEach((k) => { if (p[k] === undefined) delete p[k]; });
  return { ...p, updated_at: new Date().toISOString() };
};

/**
 * Inserts the valid rows (batches of 50, falling back to row-by-row when a
 * batch fails so one bad row can't take the others down), their contact
 * persons, then the client type / code. Returns { inserted, failed, codeFailed }.
 */
export async function applyClientImport(analysis, onProgress = () => {}) {
  const todo = analysis.rows.filter((x) => x.status === "valid");
  const failed = [];
  const created = []; // { row, uuid }
  let done = 0;
  const tick = (label) => onProgress({ done, total: todo.length, label });

  tick("Adding clients");
  for (const part of chunk(todo, 50)) {
    const { data, error } = await supabase
      .from("lto_client_master")
      .insert(part.map((x) => ({ ...clean(x.payload), client_type: x.clientType })))
      .select("uuid, company_name");
    if (!error && data && data.length === part.length) {
      const byName = new Map(data.map((d) => [keyOf(d.company_name), d.uuid]));
      part.forEach((x) => created.push({ row: x, uuid: byName.get(keyOf(x.companyName)) }));
    } else {
      // The batch is all-or-nothing in PostgREST -- retry its rows one by one.
      for (const x of part) {
        const { data: one, error: oneErr } = await supabase
          .from("lto_client_master").insert([{ ...clean(x.payload), client_type: x.clientType }]).select("uuid").single();
        if (oneErr || !one) failed.push({ rowNo: x.rowNo, company: x.companyName, error: oneErr?.message || "Insert failed" });
        else created.push({ row: x, uuid: one.uuid });
      }
    }
    done += part.length;
    tick("Adding clients");
  }

  // Contact persons (the first -- only -- one is primary).
  const contacts = created.filter((c) => c.row.contact && c.uuid).map((c) => ({ client_id: c.uuid, ...c.row.contact, is_primary: true }));
  for (const part of chunk(contacts, 100)) {
    const { error } = await supabase.from("lto_client_contacts").insert(part);
    if (error) failed.push({ rowNo: "-", company: `${part.length} contact(s)`, error: `Contacts not saved: ${error.message}` });
  }

  // New / Lost: the insert trigger recomputes client_type from the system's
  // view, so the admin's choice is set explicitly afterwards.
  for (const type of ["New", "Lost"]) {
    const ids = created.filter((c) => c.row.clientType === type && c.uuid).map((c) => c.uuid);
    for (const part of chunk(ids, 100)) {
      const { error } = await supabase.from("lto_client_master").update({ client_type: type }).in("uuid", part);
      if (error) console.error("client_type update failed:", error);
    }
  }

  // Existing: generate the Client Code one by one (each code depends on the
  // previous one); the client becomes Existing automatically once it has one.
  const codeFailed = [];
  const toCode = created.filter((c) => c.row.clientType === "Existing");
  for (let i = 0; i < toCode.length; i++) {
    onProgress({ done: i, total: toCode.length, label: "Generating client codes" });
    const ok = await generateAndAssignClientCode(toCode[i].row.companyName);
    if (!ok) codeFailed.push(toCode[i].row.companyName);
  }

  return { inserted: created.length, failed, codeFailed, skipped: analysis.summary.skipped };
}
