import { useQuery } from "@tanstack/react-query";
import supabase from "../../utils/supabase";
import { mergeRowsChronologically } from "../../utils/mergeTrackerRows";
import { tokenizeLoose, buildPgLooseToken } from "../../utils/looseSearch";
import { fetchAllRows } from "../../utils/fetchAllRows";

// Local YYYY-MM-DD, NOT `date.toISOString().split("T")[0]` -- toISOString()
// converts to UTC first, so in any timezone ahead of UTC (IST, +5:30) local
// midnight becomes the previous day's evening in UTC, silently shifting
// every "today" cutoff back by a day. Same fix as
// call-tracker/queries.js's getLocalTodayStr.
function getLocalTodayStr() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

// enquiry_pending_view derives its quotation/validation/order columns from a
// single tracker row per enquiry/lead (almost certainly the newest one) --
// but lto_enquiry_tracker / lto_enquiry_tracker_for_leads are append-only,
// one new row per stage submission, and each stage form only writes the few
// columns it actually collects. So e.g. once a record reaches "Make
// Quotation" (which sets quotation_number/quotation_value_without_tax/...)
// and is later followed up via "Order Expected" (a new row that only sets
// next_call_date/next_call_time), the view's newest-row-wins column picks
// up the Order Expected row and the quotation columns render blank -- even
// though the quotation still exists, it just isn't on the newest row.
//
// This re-fetches every tracker row per enquiry/lead and merges them
// chronologically (see mergeTrackerRows.js: later non-empty value wins per
// field), then overlays that merged, carry-forward-correct result onto the
// view's row for exactly the columns tracker rows actually populate --
// everything else on the view row (company name, phone, assigned_to, ...)
// comes from the parent lead/enquiry table via the view's join and is left
// untouched.
//
// Deliberately NOT customer_feedback / calling_days -- those two live on the
// parent lto_enquiries / lto_leads table (see EnquiryTracker.jsx's
// directEnquiryUpdateData, which writes them there, not to the tracker
// tables), so the view already gets them correctly via its join and they'd
// error out of this select if included. Every field below is confirmed to
// exist on BOTH tracker tables via EnquiryTracker.jsx's own History-tab
// update payload (`updateData`, written to whichever of
// lto_enquiry_tracker / lto_enquiry_tracker_for_leads applies) and is one
// mapPendingRow actually renders in the Pending table.
const TRACKER_FIELDS = [
  "current_stage", "enquiry_status",
  "next_call_date", "next_call_time",
  "send_quotation_no", "quotation_shared_by", "quotation_number",
  "quotation_value_without_tax", "quotation_value_with_tax", "quotation_remarks", "quotation_upload",
  "quotation_validator_name", "quotation_send_status", "quotation_validation_remark",
  "send_faq_video", "send_product_video", "send_offer_video", "send_product_catalog", "send_product_image",
  "is_order_received_status", "if_no_reason_status", "if_no_reason_remark",
  "acceptance_via", "transport_mode", "order_location",
  "acceptance_file_upload", "order_no", "conveyed_for_registration_form",
  "destination", "po_number",
];

async function attachMergedTrackerFields(rows) {
  const enquiryIds = Array.from(new Set(
    rows.filter((r) => r.source_type === "enquiry").map((r) => r.record_id).filter(Boolean)
  ));
  const leadIds = Array.from(new Set(
    rows.filter((r) => r.source_type !== "enquiry").map((r) => r.record_id).filter(Boolean)
  ));
  if (enquiryIds.length === 0 && leadIds.length === 0) return rows;

  const selectCols = `created_at, ${TRACKER_FIELDS.join(", ")}`;
  const [{ data: enquiryTrackerRows, error: enqErr }, { data: leadTrackerRows, error: leadErr }] = await Promise.all([
    enquiryIds.length > 0
      ? supabase.from("lto_enquiry_tracker").select(`enquiry_id, ${selectCols}`).in("enquiry_id", enquiryIds)
      : Promise.resolve({ data: [], error: null }),
    leadIds.length > 0
      ? supabase.from("lto_enquiry_tracker_for_leads").select(`lead_id, ${selectCols}`).in("lead_id", leadIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (enqErr) throw enqErr;
  if (leadErr) throw leadErr;

  const rowsByRecordId = new Map();
  (enquiryTrackerRows || []).forEach((t) => {
    if (!t.enquiry_id) return;
    if (!rowsByRecordId.has(t.enquiry_id)) rowsByRecordId.set(t.enquiry_id, []);
    rowsByRecordId.get(t.enquiry_id).push(t);
  });
  (leadTrackerRows || []).forEach((t) => {
    if (!t.lead_id) return;
    if (!rowsByRecordId.has(t.lead_id)) rowsByRecordId.set(t.lead_id, []);
    rowsByRecordId.get(t.lead_id).push(t);
  });

  const mergedByRecordId = new Map();
  // "Last Follow-Up Date" (Pending tab, next to Next Follow-Up Date) --
  // the created_at of the newest tracker row itself, i.e. when the last
  // follow-up/stage submission actually happened. Not the same as the
  // view's own `created_at` (that's the lead/enquiry's own creation time,
  // the "Timestamp" column), and not one of TRACKER_FIELDS below (those are
  // per-field "later non-empty wins", this is unconditionally the latest
  // row regardless of which fields it set).
  const lastFollowUpAtByRecordId = new Map();
  rowsByRecordId.forEach((trackerRows, recordId) => {
    // imported rows share a timestamp; then the later stage is the newer row, as in enquiry_pending_view
    const sorted = [...trackerRows].sort((a, b) =>
      new Date(a.created_at) - new Date(b.created_at)
      || CURRENT_STAGE_OPTIONS.indexOf(a.current_stage) - CURRENT_STAGE_OPTIONS.indexOf(b.current_stage));
    mergedByRecordId.set(recordId, mergeRowsChronologically(sorted));
    lastFollowUpAtByRecordId.set(recordId, sorted[sorted.length - 1]?.created_at || null);
  });

  return rows.map((row) => {
    const merged = mergedByRecordId.get(row.record_id);
    if (!merged) return row;
    const overlay = {};
    TRACKER_FIELDS.forEach((field) => {
      if (merged[field] !== undefined) overlay[field] = merged[field];
    });
    overlay.last_follow_up_at = lastFollowUpAtByRecordId.get(row.record_id) || null;
    return { ...row, ...overlay };
  });
}

// enquiry_pending_view's quotation_number / quotation_value_without_tax /
// quotation_value_with_tax / quotation_upload columns come straight from
// lto_enquiry_tracker, which is only ever written when someone manually
// fills in the "Process" stage form -- a quotation created directly from
// the Quotation module (or a later revision of one) never reaches the
// tracker on its own, so those columns render blank even though a real
// quotation exists. This overlays the true latest quotation (by
// created_at -- always the newest revision, since Quotation.jsx inserts a
// new row per revision rather than updating in place) from
// lto_make_quotations on top of whatever the view (now merge-corrected
// above) already has, per enquiry/lead reference number.
async function attachLatestQuotations(rows) {
  const refs = Array.from(new Set(
    rows.map((r) => String(r.display_no || "").trim().toUpperCase()).filter(Boolean)
  ));
  if (refs.length === 0) return rows;

  const { data: quotations, error: qErr } = await supabase
    .from("lto_make_quotations")
    .select("id, quotation_no, enquiry_reference_no, grand_total, pdf_url, created_at")
    .in("enquiry_reference_no", refs)
    .eq("quotation_type", "normal"); // series quotations not shown here yet
  if (qErr || !quotations || quotations.length === 0) return rows;

  const latestByRef = new Map();
  quotations.forEach((q) => {
    const ref = String(q.enquiry_reference_no || "").trim().toUpperCase();
    if (!ref) return;
    const existing = latestByRef.get(ref);
    if (!existing || new Date(q.created_at) > new Date(existing.created_at)) {
      latestByRef.set(ref, q);
    }
  });

  // lto_make_quotations has no "value without tax" column of its own
  // (grand_total is post-tax) -- it has to be summed from the line items,
  // same approach Report.jsx uses for the same table.
  const latestIds = Array.from(latestByRef.values()).map((q) => q.id);
  const amountByQId = new Map();
  if (latestIds.length > 0) {
    const { data: items } = await supabase
      .from("lto_make_quotation_items")
      .select("quotation_id, amount")
      .in("quotation_id", latestIds);
    (items || []).forEach((it) => {
      const amt = parseFloat(String(it.amount ?? 0).replace(/,/g, "")) || 0;
      amountByQId.set(it.quotation_id, (amountByQId.get(it.quotation_id) || 0) + amt);
    });
  }

  return rows.map((row) => {
    const ref = String(row.display_no || "").trim().toUpperCase();
    const latest = latestByRef.get(ref);
    if (!latest) return row; // no quotation exists yet -- genuinely blank
    return {
      ...row,
      quotation_number: latest.quotation_no,
      quotation_value_without_tax: amountByQId.get(latest.id) ?? row.quotation_value_without_tax,
      quotation_value_with_tax: latest.grand_total ?? row.quotation_value_with_tax,
      quotation_upload: latest.pdf_url || row.quotation_upload,
    };
  });
}

// History rows are past point-in-time snapshots -- each one already carries
// its OWN quotation_number (e.g. a row for "-01" and a separate row for
// "-02" on the same enquiry). Unlike attachLatestQuotations above (which is
// correct for Pending, where there's one "current" row per enquiry),
// blindly overlaying "the latest quotation for this enquiry" here would
// overwrite an OLDER history row's PDF with a completely different, newer
// quotation's file just because they share an enquiry_reference_no. This
// only refreshes quotation_upload, matched by the row's own quotation_number
// against lto_make_quotations.quotation_no, so a revision's PDF getting
// regenerated (same quotation_no, new pdf_url -- e.g. via
// regenerateQuotationPdf) is reflected without touching any other row.
async function attachQuotationPdfsByExactNumber(rows) {
  const numbers = Array.from(new Set(
    rows.map((r) => String(r.quotation_number || "").trim()).filter(Boolean)
  ));
  if (numbers.length === 0) return rows;

  const { data: quotations, error: qErr } = await supabase
    .from("lto_make_quotations")
    .select("quotation_no, pdf_url")
    .in("quotation_no", numbers);
  if (qErr || !quotations || quotations.length === 0) return rows;

  const pdfByNumber = new Map(quotations.map((q) => [q.quotation_no, q.pdf_url]));

  return rows.map((row) => {
    const pdfUrl = pdfByNumber.get(String(row.quotation_number || "").trim());
    if (!pdfUrl) return row;
    return { ...row, quotation_upload: pdfUrl };
  });
}

// "Address" column (Pending tab) -- the Billing Address collected when the
// lead/enquiry was created (prefilled from lto_client_master.billing_address
// at that time, see CallTrackerForm.jsx/DirectEnquiryForm.jsx), stored as
// lto_leads.location / lto_enquiries.location. enquiry_pending_view doesn't
// expose either column at all, so it's fetched and overlaid here the same
// way attachMergedTrackerFields/attachLatestQuotations do above.
async function attachBillingAddress(rows) {
  const enquiryIds = Array.from(new Set(
    rows.filter((r) => r.source_type === "enquiry").map((r) => r.record_id).filter(Boolean)
  ));
  const leadIds = Array.from(new Set(
    rows.filter((r) => r.source_type !== "enquiry").map((r) => r.record_id).filter(Boolean)
  ));
  if (enquiryIds.length === 0 && leadIds.length === 0) return rows;

  const [{ data: enqRows }, { data: leadRows }] = await Promise.all([
    enquiryIds.length > 0
      ? supabase.from("lto_enquiries").select("id, location").in("id", enquiryIds)
      : Promise.resolve({ data: [] }),
    leadIds.length > 0
      ? supabase.from("lto_leads").select("id, location").in("id", leadIds)
      : Promise.resolve({ data: [] }),
  ]);

  const billingById = new Map();
  (enqRows || []).forEach((r) => billingById.set(r.id, r.location || ""));
  (leadRows || []).forEach((r) => billingById.set(r.id, r.location || ""));

  return rows.map((row) => ({
    ...row,
    billing_address: billingById.get(row.record_id) || "",
  }));
}

// Item filter helpers. The views expose item_qty, one text per record built
// as "ITEM A : 2, ITEM B : 1" (see enquiry_history_view / enquiry_pending_view),
// (case-sensitive LIKE: "Freight" and "FREIGHT" are different dropdown options)
// so "record has item X" means the list starts with "X : " or contains
// ", X : " -- anchoring both ends stops "GEAR OIL" from also matching
// "GEAR OIL 90NO : 2", and "LEVEL" from matching "AUTOMATIC LEVEL : 1". The chosen name is
// LIKE-escaped (names contain % and _), then double-quoted for PostgREST's
// or() syntax (names also contain commas, brackets and quotes).
const escapeLike = (s) => String(s).replace(/[\\%_]/g, (c) => `\\${c}`);
const quoteOrValue = (s) => `"${String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

// Applies the filters shared by both the pending and history views. Every
// filter is a real WHERE clause against the view, not a client-side re-scan
// of whatever rows happen to already be loaded -- this is what lets a
// filter surface matches that haven't been paged into the UI yet.
function applySharedFilters(query, { searchTerm, currentStageFilter, itemFilter, valueFilter, scNameFilter, isAdmin, usernamesToFilter, leadSourceRestriction }) {
  let q = query;

  if (searchTerm) {
    // Loose/word-order-independent AND symbol-insensitive match: "jaiswal
    // 9371" finds "jaiswal construction en-9371 ..." (word order doesn't
    // matter), and "ss construction" finds "S.S. CONSTRUCTIONS" (punctuation
    // in the stored name doesn't matter). Each whitespace-separated token is
    // stripped to its own letters/digits, then matched via `imatch` (~*)
    // against search_text with optional punctuation allowed between the
    // token's own characters -- chaining these filters on the same column
    // ANDs them, so every token must appear SOMEWHERE, in any order.
    tokenizeLoose(searchTerm).forEach((token) => {
      q = q.filter("search_text", "imatch", buildPgLooseToken(token));
    });
  }
  if (currentStageFilter && currentStageFilter.length > 0) {
    q = q.in("current_stage", currentStageFilter);
  }
  if (itemFilter && itemFilter.length > 0) {
    // Several selected items = any of them (OR). A second .or() on the same
    // query (e.g. the calling-days one) is ANDed with this one.
    q = q.or(itemFilter.flatMap((name) => [
      `item_qty.like.${quoteOrValue(`${escapeLike(name)} : *`)}`,   // first item in the list
      `item_qty.like.${quoteOrValue(`*, ${escapeLike(name)} : *`)}`, // any later item
    ]).join(","));
  }
  if (valueFilter === "gte100000") {
    q = q.gte("quotation_value_without_tax", 100000);
  } else if (valueFilter === "lt100000") {
    q = q.lt("quotation_value_without_tax", 100000);
  }

  // A lead-source-restricted account (login.restricted_lead_sources) is
  // scoped by lead_source INSTEAD OF the usual assigned_to/name-based
  // scoping below -- they see every record from that source regardless of
  // who it's assigned to, so this branch takes priority and skips the
  // assigned_to filter entirely.
  if (leadSourceRestriction && leadSourceRestriction.length > 0) {
    q = q.in("lead_source", leadSourceRestriction);
  } else if (!isAdmin && usernamesToFilter && usernamesToFilter.length > 0) {
    q = q.in("assigned_to", usernamesToFilter);
  }
  if (scNameFilter?.length > 0) q = q.in("assigned_to", scNameFilter);

  return q;
}

// Pending tab's date filter. follow_up_due is worked out in the view (Database/82_pending_view_follow_up_due.sql)
// by the dashboard's own rule, so a filter here lists exactly the rows behind a dashboard number.
const DUE_VALUES = ["today", "overdue", "first-call-pending", "upcoming"];
function applyPendingCallingDaysFilter(query, callingDaysFilter) {
  const due = (callingDaysFilter || []).filter((f) => DUE_VALUES.includes(f));
  return due.length > 0 ? query.in("follow_up_due", due) : query;
}

// How many pending rows each date filter would list with the other filters as they are.
export function usePendingDueCounts({ enabled, ...filters }) {
  return useQuery({
    queryKey: ["enquiryTracker", "pending", "dueCounts", filters],
    enabled,
    placeholderData: (prev) => prev,
    queryFn: async () => {
      const { data, error } = await fetchAllRows(
        () => applySharedFilters(supabase.from("enquiry_pending_view").select("follow_up_due").order("record_id"), filters),
        2
      );
      if (error) throw error;
      const counts = Object.fromEntries(DUE_VALUES.map((v) => [v, 0]));
      data.forEach((row) => counts[row.follow_up_due]++);
      return counts;
    },
  });
}

// Every SC who has or had an enquiry, for the SC filter.
export function useScNameOptions(enabled) {
  return useQuery({
    queryKey: ["enquiryTracker", "scNameOptions"],
    enabled,
    staleTime: 30 * 60 * 1000,
    queryFn: async () => {
      const [enquiries, pending] = await Promise.all([
        fetchAllRows(() => supabase.from("lto_enquiries").select("sales_coordinator_name").order("id"), 6),
        // the leads among the open records
        fetchAllRows(() => supabase.from("enquiry_pending_view").select("sales_coordinator_name:assigned_to").eq("source_type", "lead").order("record_id"), 1),
      ]);
      if (enquiries.error || pending.error) throw enquiries.error || pending.error;
      return [...new Set([...enquiries.data, ...pending.data].map((r) => r.sales_coordinator_name).filter(Boolean))].sort();
    },
  });
}

// History tab's calling-days filter (Today's Calls/Older Calls) matches on
// Timestamp (created_at) instead -- a closed/history row's next_call_date
// isn't the meaningful date there, the Timestamp column (created_at) is
// what's actually shown and what the filter should match, same as
// CallTracker.jsx's history-tab date filter.
function applyHistoryCallingDaysFilter(query, callingDaysFilter) {
  if (!callingDaysFilter || callingDaysFilter.length === 0) return query;
  const today = getLocalTodayStr();
  const clauses = [];
  if (callingDaysFilter.includes("today")) clauses.push(`created_at.gte.${today}`);
  if (callingDaysFilter.includes("older")) clauses.push(`created_at.lt.${today}`);
  if (clauses.length === 0) return query;
  return query.or(clauses.join(","));
}

// Pending "Quotation Copy: blank" filter. A blank copy is judged on the value
// the table actually shows -- the merged tracker value with the latest
// lto_make_quotations PDF overlaid (attachLatestQuotations) -- which no view
// column holds, so it can't be a plain WHERE clause. Pending is small (~800
// rows), so this loads every pending row matching the other filters, enriches
// them in chunks (keeps the .in() URLs short) and keeps the ones with no copy.
// Callers paginate the result themselves.
const ENRICH_CHUNK = 100;

async function fetchPendingWithoutCopy(params) {
  const { data, error } = await fetchAllRows(() => {
    let q = supabase
      .from("enquiry_pending_view")
      .select("*")
      .order("created_at", { ascending: false })
      .order("record_id", { ascending: true });
    q = applySharedFilters(q, params);
    return applyPendingCallingDaysFilter(q, params.callingDaysFilter);
  });
  if (error) throw error;

  const chunks = [];
  for (let i = 0; i < (data || []).length; i += ENRICH_CHUNK) chunks.push(data.slice(i, i + ENRICH_CHUNK));
  const enriched = (await Promise.all(
    chunks.map(async (chunk) => attachLatestQuotations(await attachMergedTrackerFields(chunk)))
  )).flat();
  return enriched.filter((r) => !String(r.quotation_upload || "").trim());
}

export function usePendingEnquiries({
  page,
  itemsPerPage,
  searchTerm,
  currentStageFilter,
  itemFilter,
  quotationCopyFilter,
  valueFilter,
  callingDaysFilter,
  scNameFilter,
  isAdmin,
  usernamesToFilter,
  leadSourceRestriction,
  enabled = true,
}) {
  return useQuery({
    queryKey: [
      "enquiryTracker",
      "pending",
      page,
      itemsPerPage,
      searchTerm,
      currentStageFilter,
      itemFilter,
      quotationCopyFilter,
      valueFilter,
      callingDaysFilter,
      scNameFilter,
      isAdmin,
      usernamesToFilter,
      leadSourceRestriction,
    ],
    queryFn: async () => {
      const from = (page - 1) * itemsPerPage;
      const to = from + itemsPerPage - 1;

      if (quotationCopyFilter === "blank") {
        const blankRows = await fetchPendingWithoutCopy({ searchTerm, currentStageFilter, itemFilter, valueFilter, callingDaysFilter, scNameFilter, isAdmin, usernamesToFilter, leadSourceRestriction });
        const pageRows = await attachBillingAddress(blankRows.slice(from, to + 1));
        return { rows: pageRows, totalCount: blankRows.length };
      }

      let query = supabase
        .from("enquiry_pending_view")
        .select("*", { count: "exact" })
        // Most-recently-CREATED enquiry/lead first -- not last_activity_at,
        // which is the latest tracker update and would reorder the list
        // every time an older enquiry gets followed up on.
        .order("created_at", { ascending: false })
        .range(from, to);

      query = applySharedFilters(query, { searchTerm, currentStageFilter, itemFilter, valueFilter, scNameFilter, isAdmin, usernamesToFilter, leadSourceRestriction });
      query = applyPendingCallingDaysFilter(query, callingDaysFilter);

      const { data, error, count } = await query;
      if (error) throw error;
      const mergedRows = await attachMergedTrackerFields(data || []);
      const rowsWithQuotations = await attachLatestQuotations(mergedRows);
      const rows = await attachBillingAddress(rowsWithQuotations);
      return { rows, totalCount: count || 0 };
    },
    enabled,
    placeholderData: (prev) => prev,
  });
}

export function useHistoryEnquiries({
  page,
  itemsPerPage,
  searchTerm,
  currentStageFilter,
  itemFilter,
  valueFilter,
  callingDaysFilter,
  scNameFilter,
  isAdmin,
  usernamesToFilter,
  leadSourceRestriction,
  enabled = true,
}) {
  return useQuery({
    queryKey: [
      "enquiryTracker",
      "history",
      page,
      itemsPerPage,
      searchTerm,
      currentStageFilter,
      itemFilter,
      valueFilter,
      callingDaysFilter,
      scNameFilter,
      isAdmin,
      usernamesToFilter,
      leadSourceRestriction,
    ],
    queryFn: async () => {
      const from = (page - 1) * itemsPerPage;
      const to = from + itemsPerPage - 1;

      let query = supabase
        .from("enquiry_history_view")
        .select("*", { count: "exact" })
        .order("created_at", { ascending: false })
        .range(from, to);

      query = applySharedFilters(query, { searchTerm, currentStageFilter, itemFilter, valueFilter, scNameFilter, isAdmin, usernamesToFilter, leadSourceRestriction });
      query = applyHistoryCallingDaysFilter(query, callingDaysFilter);

      const { data, error, count } = await query;
      if (error) throw error;

      // enquiry_history_view's quotation_upload comes from lto_enquiry_tracker,
      // written once at initial quotation submission and never updated when
      // that exact quotation's PDF is later regenerated (e.g. via
      // regenerateQuotationPdf after a description/data fix). This refreshes
      // it from lto_make_quotations, matched by each row's OWN
      // quotation_number -- NOT attachLatestQuotations (that overlays
      // "latest quotation for this enquiry" onto every row, which would wipe
      // an older history row's PDF with an unrelated newer quotation's file).
      const rowsWithQuotations = await attachQuotationPdfsByExactNumber(data || []);

      return { rows: rowsWithQuotations, totalCount: count || 0 };
    },
    enabled,
    placeholderData: (prev) => prev,
  });
}

// Options for the Item filter: every distinct item name actually used on an
// enquiry or lead (NOT the lto_items master -- ~580 used names, e.g. renamed
// or one-off items, are not in it). Reads the small lto_item_name_options
// view (Database/12_item_name_options_view.sql); if that migration hasn't
// been run yet, falls back to de-duplicating the item tables client-side.
export function useItemNameOptions() {
  return useQuery({
    queryKey: ["enquiryTracker", "itemNameOptions"],
    staleTime: 30 * 60 * 1000,
    queryFn: async () => {
      let names = null;
      const viaView = await fetchAllRows(() => supabase.from("lto_item_name_options").select("item_name"));
      if (!viaView.error) {
        names = (viaView.data || []).map((r) => r.item_name);
      } else {
        const [enq, lead] = await Promise.all([
          fetchAllRows(() => supabase.from("lto_enquiry_items").select("item_name")),
          fetchAllRows(() => supabase.from("lto_lead_items").select("item_name")),
        ]);
        names = [...(enq.data || []), ...(lead.data || [])].map((r) => r.item_name);
      }
      return Array.from(new Set(names.filter((n) => n && String(n).trim()))).sort((a, b) => a.localeCompare(b));
    },
  });
}

// current_stage is written by EnquiryTrackerForm.jsx from a small fixed set
// of radio values (plus "Unknown" for migrated rows with no recorded stage).
// Hardcoded rather than queried DISTINCT -- an unpaginated distinct query
// over a large view risks the exact silent-1000-row-cap bug this whole pass
// is fixing, just relocated to a dropdown.
export const CURRENT_STAGE_OPTIONS = [
  "make-quotation",
  "order-expected",
  "order-status",
];

// Export: EVERY row of the CURRENT tab + filters, in the same order as the
// table (created_at desc). Loaded in 1000-row batches (PostgREST's per-request
// cap); each batch is enriched in 100-row chunks (keeps the .in() URLs short)
// exactly like the paged queries. `onProgress(loadedSoFar)` fires after each
// batch. Returns raw view rows -- the caller maps them with its own mappers.
const EXPORT_BATCH = 1000;

export async function fetchEnquiryExportRows(tab, { onProgress, searchTerm, currentStageFilter, itemFilter, quotationCopyFilter, valueFilter, callingDaysFilter, scNameFilter, isAdmin, usernamesToFilter, leadSourceRestriction }) {
  const isPending = tab === "pending";
  const filters = { searchTerm, currentStageFilter, itemFilter, valueFilter, scNameFilter, isAdmin, usernamesToFilter, leadSourceRestriction };
  if (isPending && quotationCopyFilter === "blank") {
    const blankRows = await fetchPendingWithoutCopy({ ...filters, callingDaysFilter });
    const withBilling = await attachBillingAddress(blankRows);
    if (onProgress) onProgress(withBilling.length);
    return withBilling;
  }

  const enrich = async (chunk) => {
    if (!isPending) return attachQuotationPdfsByExactNumber(chunk);
    const merged = await attachMergedTrackerFields(chunk);
    return attachBillingAddress(await attachLatestQuotations(merged));
  };

  const all = [];
  for (let from = 0; ; from += EXPORT_BATCH) {
    let query = supabase
      .from(isPending ? "enquiry_pending_view" : "enquiry_history_view")
      .select("*")
      // record_id as a tie-breaker keeps batch boundaries stable.
      .order("created_at", { ascending: false })
      .order("record_id", { ascending: true })
      .range(from, from + EXPORT_BATCH - 1);
    query = applySharedFilters(query, filters);
    query = isPending
      ? applyPendingCallingDaysFilter(query, callingDaysFilter)
      : applyHistoryCallingDaysFilter(query, callingDaysFilter);
    const { data, error } = await query;
    if (error) throw error;
    const batch = data || [];

    const chunks = [];
    for (let i = 0; i < batch.length; i += ENRICH_CHUNK) chunks.push(batch.slice(i, i + ENRICH_CHUNK));
    all.push(...(await Promise.all(chunks.map(enrich))).flat());
    if (onProgress) onProgress(all.length);
    if (batch.length < EXPORT_BATCH) break;
  }
  return all;
}
