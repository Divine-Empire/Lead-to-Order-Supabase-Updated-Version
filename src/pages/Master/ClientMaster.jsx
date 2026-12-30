import { useState, useEffect, useRef, useContext } from "react";
import { useNavigate } from "react-router-dom";
import { Plus, Pencil, Trash2, RefreshCw, SlidersHorizontal, ChevronDown, Upload } from "lucide-react";
import ColumnSelector from "../../components/ColumnSelector";
import StatusTabs from "../../components/StatusTabs";
import { FilterSearch, filterControlClass } from "../../components/FilterBar";
import DataTable from "../../components/DataTable";
import supabase from "../../utils/supabase";
import { fetchAllRows } from "../../utils/fetchAllRows";
import ModalForm from "../../components/ModalForm";
import GroupCombobox from "../../components/GroupCombobox";
import ClientContactsEditor from "./ClientContactsEditor";
import { emptyContact } from "./clientContactUtils";
import { TABLES, COLUMNS } from "../../constants/dbSchema";
import { AuthContext } from "../../App";
import useConfirmDialog from "../../components/useConfirmDialog";
import { scCrmChanged, previewScCrmImpact, applyScCrmToOpenRecords, buildScCrmChangeMessage } from "../../utils/clientScCrmSync";
import { getStateCodeFromName } from "../../utils/gstStateCodes";
import { isOtherClientsGroup } from "../../utils/scAssignment";
import { generateAndAssignClientCode } from "./ClientCodeGen";
import ClientImportDialog from "./ClientImportDialog";

// Read-only list view (Database/65_*.sql): every lto_client_master column the page
// shows plus the primary contact. OTP, Service-Support and Inbound read it too.
// Tab counts query the real table directly (all their filters are table columns). Every write targets
// TABLES.CLIENT_MASTER; views aren't writable here.
const CLIENT_MASTER_READ_VIEW = "lto_client_master_list";

function ClientMaster() {
  const authContext = useContext(AuthContext) || {};
  const { showNotification = () => {} } = authContext;
  const { askConfirm, confirmAsync, confirmDialog } = useConfirmDialog();
  const {
    isAdmin = () => false,
    getUsernamesToFilter = () => [],
  } = authContext;

  const [searchQuery, setSearchQuery] = useState("");
  const [clientData, setClientData] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const navigate = useNavigate();
  
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState("add");
  const [currentClient, setCurrentClient] = useState(null);

  // Column Visibility State
  const [showColumnToggle, setShowColumnToggle] = useState(false);
  const columnToggleRef = useRef(null);
  const [hiddenColumns, setHiddenColumns] = useState([]);
  // Mobile only: the toolbar (tabs/search/filters/...) is collapsed behind a
  // toggle by default; on md+ it is always shown.
  const [showControls, setShowControls] = useState(false);
  const [activeTab, setActiveTab] = useState("existing"); // "existing" | "new" | "lost" -- maps to client_type

  // "More Filters" popover -- Relevance / Already In Tracker / Status used to
  // each sit in the toolbar as their own <select>, which is what made the
  // row cluttered and caused the longer labels to truncate. Grouped here the
  // same way the Columns toggle already works (ref + click-outside), so it's
  // one more control in the row instead of three.
  const [showFiltersPopover, setShowFiltersPopover] = useState(false);
  const [showImportDialog, setShowImportDialog] = useState(false);
  const filtersPopoverRef = useRef(null);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (columnToggleRef.current && !columnToggleRef.current.contains(event.target)) {
        setShowColumnToggle(false);
      }
      if (filtersPopoverRef.current && !filtersPopoverRef.current.contains(event.target)) {
        setShowFiltersPopover(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const [formData, setFormData] = useState({
    companyName: "",
    state: "",
    billingAddress: "",
    gstNumber: "",
    companyGroupName: "",
    scName: "",
    crmName: "",
    serviceCrmName: "",
    stateCode: "",
    creditDays: "",
    creditLimit: "",
    salesType: "",
    clientType: "New"
  });

  // Filter States -- Company/State dropdowns were removed; the search box
  // already matches company_name and state (see applyCommonFilters' .or()),
  // so they were a second way to do the same thing.
  // "all" | "none" (NULL/blank) | "order_received" |
  // "open" (Call-Tracker/Enquiry Tracker/Make Quotation/.. -- still active) |
  // "safe" (none OR order_received -- clear to start a fresh lead/enquiry)
  const [trackerStatusFilter, setTrackerStatusFilter] = useState("all");
  // "all" | "new" (Existing client with exactly 1 order) | "repeat" (2+ orders)
  const [newStatusFilter, setNewStatusFilter] = useState("all");
  // "all" | "sales" | "service" -- lto_client_master.category
  const [categoryFilter, setCategoryFilter] = useState("all");
  const moreFiltersActiveCount = [trackerStatusFilter, newStatusFilter, categoryFilter].filter((v) => v !== "all").length;

  // Pagination State
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(50); // 50 rows x PAGES_PER_FETCH (5) pages = 250 rows per DB call
  const [totalResults, setTotalResults] = useState(0);
  const [existingCount, setExistingCount] = useState(0);
  const [newCount, setNewCount] = useState(0);
  const [lostCount, setLostCount] = useState(0);

  // Debounce search input so we don't fire a query per keystroke
  const [debouncedSearch, setDebouncedSearch] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 400);
    return () => clearTimeout(timer);
  }, [searchQuery]);
  useEffect(() => {
    setCurrentPage(1);
  }, [debouncedSearch]);

  // Client uuids whose OTHER contact persons match the current search (the
  // master row itself only mirrors the primary person's name/mobile).
  const [contactMatchIds, setContactMatchIds] = useState([]);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!debouncedSearch) { if (!cancelled) setContactMatchIds([]); return; }
      const term = `%${debouncedSearch.replace(/[,()]/g, " ")}%`;
      const { data } = await supabase
        .from("lto_client_contacts")
        .select("client_id")
        .or(`person_name.ilike.${term},mobile.ilike.${term},email.ilike.${term}`)
        .limit(500);
      if (!cancelled) setContactMatchIds([...new Set((data || []).map((r) => r.client_id))]);
    })();
    return () => { cancelled = true; };
  }, [debouncedSearch]);

  // Contact persons being edited in the Add/Edit modal.
  const [contacts, setContacts] = useState([]);

  const fetchIdRef = useRef(0);
  // Block cache: one DB call loads PAGES_PER_FETCH pages (e.g. 5 x 20 rows) for
  // the active tab + filters; paging inside that block is served from memory.
  // Any change of tab / search / filter / page size, or a save / refresh,
  // misses the cache and goes straight to the DB.
  const blockCacheRef = useRef({ key: null, blockIndex: -1, rows: [], total: 0 });

  // Options for the Add/Edit modal's State and Company Group dropdowns.
  const [stateOptions, setStateOptions] = useState([]);
  const [groupOptions, setGroupOptions] = useState([]);
  const [scOptions, setScOptions] = useState([]);
  const [crmOptions, setCrmOptions] = useState([]);
  const [serviceCrmOptions, setServiceCrmOptions] = useState([]);
  useEffect(() => {
    if (!isAdmin()) return;
    (async () => {
      try {
        // State, SC, CRM and Service CRM options all come from lto_dropdown
        // (managed in Master > Dropdowns).
        const { data: ddRows } = await supabase
          .from("lto_dropdown")
          .select("category, value")
          .in("category", ["state", "sc_name", "crm_name", "service_crm_name"]);
        const uniq = (arr) => [...new Set(arr.map((v) => String(v || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
        const byCat = (cat) => uniq((ddRows || []).filter((r) => r.category === cat).map((r) => r.value));
        setStateOptions(byCat("state"));
        setScOptions(byCat("sc_name"));
        setCrmOptions(byCat("crm_name"));
        setServiceCrmOptions(byCat("service_crm_name"));
      } catch (err) {
        console.error("Error loading State/SC/CRM options:", err);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Company Group dropdown options: loaded the first time the Add/Edit modal opens
  // (not on every page load).
  const groupOptionsLoadedRef = useRef(false);
  const loadGroupOptions = async () => {
    if (groupOptionsLoadedRef.current) return;
    groupOptionsLoadedRef.current = true;
    try {
      const { data: rows, error } = await fetchAllRows(
        () => supabase.from(TABLES.CLIENT_MASTER).select("company_group_name").neq("company_group_name", "").order("uuid"), 4);
      if (error) throw error;
      const seen = new Map();
      (rows || []).forEach((r) => {
        const g = (r.company_group_name || "").trim();
        if (g && !seen.has(g.toLowerCase())) seen.set(g.toLowerCase(), g);
      });
      setGroupOptions([...seen.values()].sort((a, b) => a.localeCompare(b)));
    } catch (err) {
      groupOptionsLoadedRef.current = false; // retry on the next open
      console.error("Error loading Company Group options:", err);
    }
  };
  // Add mode + a real group: SC/CRM are pre-selected from the group and
  // locked. OTHER CLIENTS (or no group): admin picks from the rules' lists.
  // A group created in this modal has no SC/CRM to copy yet, so it stays unlocked.
  const groupLocksScCrm =
    modalMode === "add" &&
    !!formData.companyGroupName.trim() &&
    !isOtherClientsGroup(formData.companyGroupName) &&
    groupOptions.some((g) => g.toLowerCase() === formData.companyGroupName.trim().toLowerCase());

  const handleGroupChange = async (group) => {
    const trimmed = group.trim();
    setFormData((prev) => ({ ...prev, companyGroupName: group, ...(modalMode === "add" ? { scName: "", crmName: "" } : {}) }));
    if (modalMode !== "add" || !trimmed || isOtherClientsGroup(trimmed)) return;
    try {
      const { data } = await supabase
        .from(TABLES.CLIENT_MASTER)
        .select("sc_name, crm_name")
        .ilike("company_group_name", trimmed)
        .not("sc_name", "is", null)
        .neq("sc_name", "")
        .order("created_at", { ascending: false })
        .limit(1);
      const sibling = data && data[0];
      if (sibling) {
        setFormData((prev) =>
          prev.companyGroupName === group ? { ...prev, scName: sibling.sc_name || "", crmName: sibling.crm_name || "" } : prev
        );
      }
    } catch (err) {
      console.error("Error fetching group's SC/CRM:", err);
    }
  };

  // Keep the current value selectable even if it isn't in the master lists.
  const withCurrent = (options, current) =>
    current && !options.some((o) => o.toLowerCase() === current.toLowerCase()) ? [current, ...options] : options;

  // Applies the search/company/state/relevance filters shared by the main
  // page query and the tab-count queries.
  const applyCommonFilters = (query) => {
    let q = query;
    if (debouncedSearch) {
      const term = `%${debouncedSearch}%`;
      q = q.or(
        `company_name.ilike.${term},client_code.ilike.${term},gst_number.ilike.${term},state.ilike.${term},company_group_name.ilike.${term},sc_name.ilike.${term},crm_name.ilike.${term}${contactMatchIds.length ? `,uuid.in.(${contactMatchIds.join(",")})` : ""}`
      );
    }
    // already_in_tracker is free text ("Order Received (En-X)", "Call-
    // Tracker (LD-X)", ...) written by several different stages -- bucket
    // it by prefix rather than adding a parallel enum column.
    if (trackerStatusFilter === "none") {
      q = q.or("already_in_tracker.is.null,already_in_tracker.eq.");
    } else if (trackerStatusFilter === "order_received") {
      q = q.ilike("already_in_tracker", "Order Received%");
    } else if (trackerStatusFilter === "safe") {
      q = q.or("already_in_tracker.is.null,already_in_tracker.eq.,already_in_tracker.ilike.Order Received%");
    } else if (trackerStatusFilter === "open") {
      q = q
        .not("already_in_tracker", "is", null)
        .neq("already_in_tracker", "")
        .not("already_in_tracker", "ilike", "Order Received%")
        .not("already_in_tracker", "ilike", "Order Lost%");
    }
    if (categoryFilter !== "all") q = q.eq("category", categoryFilter);
    if (newStatusFilter === "new") q = q.eq("total_orders", 1);
    if (newStatusFilter === "repeat") q = q.gte("total_orders", 2);
    // Role-based access: non-admin (USER) accounts only ever see clients
    // assigned to their own SC name (plus any delegated alternate access).
    if (!isAdmin()) {
      q = q.in("sc_name", getUsernamesToFilter());
    }
    return q;
  };

  // Tabs map 1:1 to lto_client_master.client_type (Database/55_*.sql, kept in
  // sync by DB triggers): Existing = has a client_code or at least one order
  // received; New = no order ever, with open work (or never any work); Lost =
  // no order ever, had a lead/enquiry, nothing open now.
  const TAB_TO_CLIENT_TYPE = { existing: "Existing", new: "New", lost: "Lost" };
  const applyTabFilter = (query, tab) => query.eq("client_type", TAB_TO_CLIENT_TYPE[tab]);

  const PAGES_PER_FETCH = 5;

  const fetchClients = async (force = false) => {
    const blockSize = itemsPerPage * PAGES_PER_FETCH;
    const blockIndex = Math.floor((currentPage - 1) / PAGES_PER_FETCH);
    const pageOffset = ((currentPage - 1) % PAGES_PER_FETCH) * itemsPerPage;
    const cacheKey = JSON.stringify([activeTab, debouncedSearch, contactMatchIds, trackerStatusFilter, newStatusFilter, categoryFilter, itemsPerPage]);
    const cache = blockCacheRef.current;
    if (force !== true && cache.key === cacheKey && cache.blockIndex === blockIndex) {
      fetchIdRef.current += 1; // supersede any in-flight fetch
      setClientData(cache.rows.slice(pageOffset, pageOffset + itemsPerPage));
      setTotalResults(cache.total);
      setIsLoading(false);
      return;
    }

    fetchIdRef.current += 1;
    const currentFetchId = fetchIdRef.current;

    setIsLoading(true);
    try {
      const from = blockIndex * blockSize;
      const to = from + blockSize - 1;

      let query = supabase.from(CLIENT_MASTER_READ_VIEW).select("*", { count: "exact" });
      query = applyCommonFilters(query);
      query = applyTabFilter(query, activeTab);
      query = query.order("company_name", { ascending: true }).range(from, to);

      const { data, error, count } = await query;
      if (currentFetchId !== fetchIdRef.current) return; // a newer fetch superseded this one
      if (error) throw error;

      const formatted = (data || []).map((c, i) => {
        const trackerStatus = c.already_in_tracker && c.already_in_tracker.trim() ? c.already_in_tracker.trim() : "-";
        return {
          id: from + i + 1,
          uuid: c.uuid,
          companyName: c.company_name || "",
          clientCode: c.client_code || "",
          clientName: c.client_name || "",
          clientMobileNumber: c.client_mobile_number || "",
          state: c.state || "",
          billingAddress: c.billing_address || "",
          gstNumber: c.gst_number || "",
          companyGroupName: c.company_group_name || "",
          scName: c.sc_name || "",
          crmName: c.crm_name || "",
          serviceCrmName: c.service_crm_name || "",
          stateCode: c.state_code || "",
          creditDays: c.credit_days ?? "",
          creditLimit: c.credit_limit ?? "",
          salesType: c.sales_type || "",
          trackerStatus,
          totalOrders: c.total_orders ?? 0,
          clientType: c.client_type || "",
          category: c.category || "sales"
        };
      });

      blockCacheRef.current = { key: cacheKey, blockIndex, rows: formatted, total: count || 0 };
      setClientData(formatted.slice(pageOffset, pageOffset + itemsPerPage));
      setTotalResults(count || 0);
    } catch (error) {
      console.error("Error fetching clients:", error);
    } finally {
      if (currentFetchId === fetchIdRef.current) {
        setIsLoading(false);
      }
    }
  };

  const fetchTabCounts = async () => {
    try {
      const baseQuery = () => applyCommonFilters(supabase.from(TABLES.CLIENT_MASTER).select("uuid", { count: "exact", head: true }));
      const [existingRes, newRes, lostRes] = await Promise.all([
        applyTabFilter(baseQuery(), "existing"),
        applyTabFilter(baseQuery(), "new"),
        applyTabFilter(baseQuery(), "lost"),
      ]);
      setExistingCount(existingRes.count || 0);
      setNewCount(newRes.count || 0);
      setLostCount(lostRes.count || 0);
    } catch (error) {
      console.error("Error fetching tab counts:", error);
    }
  };

  useEffect(() => {
    fetchClients();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentPage, itemsPerPage, activeTab, debouncedSearch, contactMatchIds, trackerStatusFilter, newStatusFilter, categoryFilter]);

  useEffect(() => {
    fetchTabCounts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedSearch, contactMatchIds, trackerStatusFilter, newStatusFilter, categoryFilter]);

  const handleOpenModal = (mode, client = null) => {
    if (!isAdmin()) return; // USER role cannot add/edit clients
    loadGroupOptions();
    setModalMode(mode);
    setCurrentClient(client);
    if (client && mode === "edit") {
      setFormData({
        companyName: client.companyName || "",
        state: client.state || "",
        billingAddress: client.billingAddress || "",
        gstNumber: client.gstNumber || "",
        companyGroupName: client.companyGroupName || "",
        scName: client.scName || "",
        crmName: client.crmName || "",
        serviceCrmName: client.serviceCrmName || "",
        stateCode: client.stateCode || "",
        creditDays: client.creditDays !== "" ? String(client.creditDays) : "",
        creditLimit: client.creditLimit !== "" ? String(client.creditLimit) : "",
        salesType: client.salesType || "",
        clientType: client.clientType || "New"
      });
    } else {
      setFormData({
        companyName: "",
        state: "",
        billingAddress: "",
        gstNumber: "",
        companyGroupName: "",
        scName: "",
        crmName: "",
        serviceCrmName: "",
        stateCode: "",
        creditDays: "",
        creditLimit: "",
        salesType: "",
        clientType: "New"
      });
    }
    setContacts(mode === "edit" ? [] : [emptyContact(true)]);
    if (client && mode === "edit") loadContacts(client.uuid);
    setIsModalOpen(true);
  };

  // Loads a client's persons + their events into the modal.
  const loadContacts = async (clientUuid) => {
    try {
      const { data: people, error } = await supabase
        .from("lto_client_contacts")
        .select("id, person_name, mobile, email, designation, is_primary")
        .eq("client_id", clientUuid)
        .order("is_primary", { ascending: false })
        .order("created_at", { ascending: true });
      if (error) throw error;
      const ids = (people || []).map((p) => p.id);
      let events = [];
      if (ids.length) {
        const { data: ev, error: evErr } = await supabase
          .from("lto_client_contact_events")
          .select("contact_id, event_type, event_date")
          .in("contact_id", ids);
        if (evErr) throw evErr;
        events = ev || [];
      }
      const rows = (people || []).map((p) => ({
        key: p.id,
        id: p.id,
        person_name: p.person_name || "",
        mobile: p.mobile || "",
        email: p.email || "",
        designation: p.designation || "",
        is_primary: !!p.is_primary,
        birthday: events.find((e) => e.contact_id === p.id && e.event_type === "birthday")?.event_date || "",
        marriage_anniversary: events.find((e) => e.contact_id === p.id && e.event_type === "marriage_anniversary")?.event_date || "",
      }));
      setContacts(rows.length ? rows : [emptyContact(true)]);
    } catch (err) {
      console.error("Error loading contact persons:", err);
      showNotification("Could not load contact persons: " + (err.message || err), "error");
      setContacts([emptyContact(true)]);
    }
  };

  // Persists the modal's persons/events for a client: removes persons that
  // were deleted in the form, then upserts the rest (primary flag cleared
  // first so the one-primary-per-client index is never violated).
  const saveContacts = async (clientUuid, cleaned) => {
    const keepIds = cleaned.filter((c) => c.id).map((c) => c.id);
    const { data: existing, error: exErr } = await supabase.from("lto_client_contacts").select("id").eq("client_id", clientUuid);
    if (exErr) throw exErr;
    const removeIds = (existing || []).map((r) => r.id).filter((id) => !keepIds.includes(id));
    if (removeIds.length) {
      const { error } = await supabase.from("lto_client_contacts").delete().in("id", removeIds);
      if (error) throw error;
    }
    if ((existing || []).length) {
      const { error } = await supabase.from("lto_client_contacts").update({ is_primary: false }).eq("client_id", clientUuid);
      if (error) throw error;
    }
    for (const c of cleaned) {
      const payload = {
        client_id: clientUuid,
        person_name: c.person_name || null,
        mobile: c.mobile || null,
        email: c.email || null,
        designation: c.designation || null,
        is_primary: c.is_primary,
      };
      let contactId = c.id;
      if (contactId) {
        const { error } = await supabase.from("lto_client_contacts").update(payload).eq("id", contactId);
        if (error) throw error;
      } else {
        const { data, error } = await supabase.from("lto_client_contacts").insert([payload]).select("id").single();
        if (error) throw error;
        contactId = data.id;
      }
      for (const [type, date] of [["birthday", c.birthday], ["marriage_anniversary", c.marriage_anniversary]]) {
        if (date) {
          const { error } = await supabase
            .from("lto_client_contact_events")
            .upsert({ contact_id: contactId, event_type: type, event_date: date }, { onConflict: "contact_id,event_type" });
          if (error) throw error;
        } else if (c.id) {
          const { error } = await supabase.from("lto_client_contact_events").delete().eq("contact_id", contactId).eq("event_type", type);
          if (error) throw error;
        }
      }
    }
  };

  const handleCloseModal = () => {
    setIsModalOpen(false);
    setCurrentClient(null);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (!isAdmin()) return; // USER role cannot add/edit clients

    if (modalMode === "edit" && !currentClient?.uuid) {
      showNotification("Cannot save: this client has no uuid. Please refresh and try again.", "error");
      return;
    }

    // Changing an existing client's group is a data-classification fix
    // (e.g. merging a misspelled/duplicate group into the real one), not by
    // itself a decision to reassign who manages the account -- the SC/CRM
    // already recorded reflects who actually did the work (and any order
    // already converted keeps their own copy of it regardless). So this
    // never updates silently: it's offered as an explicit, opt-in choice
    // each time, and declining leaves SC/CRM untouched. client_code is
    // never touched here either -- it may already be printed on real
    // documents, so renumbering it is a separate, deliberate action, not an
    // automatic side effect of a group edit.
    let scNameToSave = formData.scName || null;
    let crmNameToSave = formData.crmName || null;
    const newGroup = (formData.companyGroupName || "").trim();
    const previousGroup = (currentClient?.companyGroupName || "").trim();
    if (modalMode === "edit" && newGroup && newGroup.toLowerCase() !== previousGroup.toLowerCase()) {
      try {
        const { data: groupSiblings } = await supabase
          .from(TABLES.CLIENT_MASTER)
          .select("sc_name, crm_name")
          .ilike("company_group_name", newGroup)
          .neq("uuid", currentClient.uuid)
          .not("sc_name", "is", null)
          .order("updated_at", { ascending: false })
          .limit(1);
        const sibling = groupSiblings && groupSiblings[0];
        if (sibling?.sc_name && (sibling.sc_name !== scNameToSave || sibling.crm_name !== crmNameToSave)) {
          const applyToo = await confirmAsync({
            title: "Apply group's SC/CRM?",
            confirmText: "Apply SC/CRM",
            destructive: false,
            message:
            `Group "${newGroup}" is currently handled by SC: ${sibling.sc_name}` +
            (sibling.crm_name ? `, CRM: ${sibling.crm_name}` : "") +
            `.\n\nApply the same SC/CRM to this client too? (Client Code will NOT change.)\n\n` +
            `Click Cancel to keep this client's current SC/CRM.`,
          });
          if (applyToo) {
            scNameToSave = sibling.sc_name;
            crmNameToSave = sibling.crm_name || null;
          }
        }
      } catch (groupCheckErr) {
        console.error("Error checking group's existing SC/CRM:", groupCheckErr);
      }
    }

    // New client in a real group (not the OTHER CLIENTS catch-all): inherit
    // the group's existing SC/CRM unless the admin typed their own. For
    // OTHER CLIENTS / no group, SC is assigned by the distribution rules when
    // its first lead/enquiry is created, and CRM at order conversion.
    if (modalMode === "add" && newGroup && !isOtherClientsGroup(newGroup) && !scNameToSave) {
      try {
        const { data: groupSiblings } = await supabase
          .from(TABLES.CLIENT_MASTER)
          .select("sc_name, crm_name")
          .ilike("company_group_name", newGroup)
          .not("sc_name", "is", null)
          .neq("sc_name", "")
          .order("created_at", { ascending: false })
          .limit(1);
        const sibling = groupSiblings && groupSiblings[0];
        if (sibling?.sc_name) {
          scNameToSave = sibling.sc_name;
          if (!crmNameToSave) crmNameToSave = sibling.crm_name || null;
        }
      } catch (groupErr) {
        console.error("Error fetching group's SC/CRM for new client:", groupErr);
      }
    }

    // Client Master is the source of truth for SC/CRM: changing it on an
    // existing client also moves that client's OPEN leads / enquiries. Show the
    // admin exactly which ones before anything is saved.
    const scCrmWillChange =
      modalMode === "edit" &&
      scCrmChanged(currentClient?.scName, currentClient?.crmName, scNameToSave, crmNameToSave);
    if (scCrmWillChange) {
      try {
        const records = await previewScCrmImpact(currentClient.uuid, scNameToSave, crmNameToSave);
        if (records.length > 0) {
          const proceed = await confirmAsync({
            title: "Change SC/CRM?",
            confirmText: "Change and update open records",
            destructive: false,
            message: buildScCrmChangeMessage({
              company: formData.companyName,
              oldSc: currentClient?.scName,
              oldCrm: currentClient?.crmName,
              newSc: scNameToSave,
              newCrm: crmNameToSave,
              records,
            }),
          });
          if (!proceed) return;
        }
      } catch (impactErr) {
        console.error("Could not check the open records for this SC/CRM change:", impactErr);
        const proceed = await confirmAsync({
          title: "Could not check open records",
          confirmText: "Save anyway",
          destructive: false,
          message: "The open leads/enquiries affected by this SC/CRM change could not be checked. Save the client anyway? (Open records will still be updated after saving.)",
        });
        if (!proceed) return;
      }
    }

    // Persons: drop fully blank rows, make sure exactly one is primary.
    const t = (v) => (v || "").trim();
    const cleanedContacts = contacts
      .map((c) => ({ ...c, person_name: t(c.person_name), mobile: t(c.mobile), email: t(c.email), designation: t(c.designation) }))
      .filter((c) => c.person_name || c.mobile || c.email || c.designation || c.birthday || c.marriage_anniversary || c.id);
    if (cleanedContacts.some((c) => !c.person_name && !c.mobile)) {
      showNotification("Each contact person needs a name or a mobile number.", "error");
      return;
    }
    const firstPrimary = cleanedContacts.findIndex((c) => c.is_primary);
    cleanedContacts.forEach((c, i) => { c.is_primary = i === (firstPrimary === -1 ? 0 : firstPrimary); });

    // Admin picks the client type when adding. "Existing" that the system
    // wouldn't derive on its own (no order yet) is allowed, but only after
    // the admin has seen why -- see lto_client_type_preview (Database/67_*.sql).
    const chosenType = modalMode === "add" ? formData.clientType || "New" : null;
    if (chosenType === "Existing") {
      let preview = null;
      try {
        const { data: pv, error: pvErr } = await supabase.rpc("lto_client_type_preview", { p_company_name: formData.companyName });
        if (pvErr) throw pvErr;
        preview = pv;
      } catch (pvErr) {
        console.error("Client type preview failed:", pvErr);
      }
      if (preview && preview.suggested !== "Existing") {
        const lines = [];
        const enqTotal = Number(preview.enquiries) || 0;
        const leadTotal = Number(preview.leads) || 0;
        const openTotal = (Number(preview.open_enquiries) || 0) + (Number(preview.open_leads) || 0);
        if (enqTotal + leadTotal === 0) {
          lines.push("• No enquiry or lead exists for this company name.");
        } else {
          lines.push(`• Found ${enqTotal} enquiry(ies) and ${leadTotal} lead(s) for this company.`);
          lines.push(`• Open: ${openTotal}, closed without an order: ${enqTotal + leadTotal - openTotal}.`);
        }
        lines.push("• Orders received: 0 (a company becomes Existing automatically only after its first order).");
        const proceed = await confirmAsync({
          title: `System would mark this client as "${preview.suggested}"`,
          confirmText: "Create as Existing",
          destructive: false,
          message:
            `"${formData.companyName.trim()}" has no order yet, so the system would classify it as ${preview.suggested}.\n\n` +
            lines.join("\n") +
            `\n\nCreating it as Existing will also generate its Client Code now.`,
        });
        if (!proceed) return;
      }
    }

    setIsSaving(true);
    const supabaseData = {
      company_name: formData.companyName,
      state: formData.state || null,
      billing_address: formData.billingAddress || null,
      gst_number: formData.gstNumber || null,
      company_group_name: formData.companyGroupName || null,
      sc_name: scNameToSave,
      crm_name: crmNameToSave,
      service_crm_name: formData.serviceCrmName || null,
      // Admin's typed value always wins if present; otherwise derive it
      // from State so this table can't end up with one set and not the
      // other (that mismatch is what leaves the Quotation revision
      // loader's Consignee State/State Code blank -- see gstStateCodes.js).
      state_code: formData.stateCode || getStateCodeFromName(formData.state) || null,
      credit_days: formData.creditDays !== "" && formData.creditDays !== null ? parseInt(formData.creditDays, 10) : null,
      credit_limit: formData.creditLimit !== "" && formData.creditLimit !== null ? parseFloat(formData.creditLimit) : null,
      sales_type: formData.salesType || null,
      updated_at: new Date().toISOString()
    };
    // Not a form field: a client added from Master is a 'sales' client (DB default 'sales').
    if (modalMode === "add") {
      supabaseData.category = "sales";
      supabaseData.client_type = chosenType;
    }

    let movedNotified = false;
    try {
      if (modalMode === "add") {
        const { data, error } = await supabase.from(TABLES.CLIENT_MASTER).insert([supabaseData]).select().single();
        if (error) throw error;
        if (!data) throw new Error("Insert did not return the new client row.");
        await saveContacts(data.uuid, cleanedContacts);
        if (chosenType === "Existing") {
          // Code first: client_type then recomputes to Existing on its own
          // (a client with a code is always Existing).
          const codeOk = await generateAndAssignClientCode(formData.companyName);
          if (!codeOk) showNotification("Client added, but its Client Code could not be generated. Please retry.", "error");
        } else {
          // The insert trigger recomputes client_type from the system's view;
          // the admin's explicit New/Lost choice wins.
          await supabase.from(TABLES.CLIENT_MASTER).update({ client_type: chosenType }).eq("uuid", data.uuid);
        }
      } else {
        const { data: existing, error: checkError } = await supabase
          .from(TABLES.CLIENT_MASTER)
          .select("uuid")
          .eq("uuid", currentClient.uuid)
          .maybeSingle();
        if (checkError) throw checkError;
        if (!existing) {
          throw new Error("This client no longer exists in the database (it may have been deleted). Please refresh.");
        }

        const { data, error } = await supabase
          .from(TABLES.CLIENT_MASTER)
          .update(supabaseData)
          .eq("uuid", currentClient.uuid)
          .select()
          .single();
        if (error) throw error;
        if (!data) throw new Error("Update did not affect any row.");
        await saveContacts(currentClient.uuid, cleanedContacts);
        if (scCrmWillChange) {
          try {
            const moved = await applyScCrmToOpenRecords(currentClient.uuid, scNameToSave, crmNameToSave);
            if (moved.leads + moved.enquiries > 0) {
              showNotification(`Client updated. SC/CRM also updated on ${moved.leads} open lead(s) and ${moved.enquiries} open enquiry(ies).`, "success");
              movedNotified = true;
            }
          } catch (applyErr) {
            console.error("Error updating open leads/enquiries for the new SC/CRM:", applyErr);
            showNotification("Client saved, but its open leads/enquiries could not be updated: " + (applyErr.message || applyErr), "error");
            movedNotified = true;
          }
        }
      }

      // A newly created group is now in the DB; offer it next time.
      const savedGroup = (formData.companyGroupName || "").trim();
      if (savedGroup && !groupOptions.some((g) => g.toLowerCase() === savedGroup.toLowerCase())) {
        setGroupOptions((prev) => [...prev, savedGroup].sort((a, b) => a.localeCompare(b)));
      }
      await fetchClients(true);
      handleCloseModal();
      if (!movedNotified) showNotification(modalMode === "add" ? "Client added successfully" : "Client updated successfully", "success");
    } catch (err) {
      console.error("Error saving client:", err);
      showNotification("Failed to save client: " + (err.message || err), "error");
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (client) => {
    if (!isAdmin()) return; // USER role cannot delete clients
    if (!client?.uuid) {
      showNotification("Cannot delete: this client has no uuid.", "error");
      return;
    }
    askConfirm({ title: "Delete client?", message: `Are you sure you want to delete ${client.companyName}?`, confirmText: "Delete" }, async () => {
      setIsLoading(true);
      try {
        const { data, error } = await supabase
          .from(TABLES.CLIENT_MASTER)
          .delete()
          .eq("uuid", client.uuid)
          .select()
          .maybeSingle();
        if (error) throw error;
        if (!data) throw new Error("This client was already removed (no matching uuid found).");
        await fetchClients(true);
        showNotification("Client deleted successfully", "success");
      } catch (err) {
        console.error("Error deleting client:", err);
        showNotification("Failed to delete client: " + (err.message || err), "error");
        setIsLoading(false);
      }
    });
  };
  
  const allHeaders = [
    { key: "actions", label: "Actions" },
    { key: "companyName", label: "Company Name" },
    { key: "clientCode", label: "Client Code" },
    { key: "salesType", label: "Sales Type" },
    { key: "trackerStatus", label: "Already In Tracker" },
    { key: "newStatus", label: "Status" },
    { key: "category", label: "Category" },
    { key: "clientName", label: "Client Name" },
    { key: "clientMobileNumber", label: "Mobile Number" },
    { key: "companyGroupName", label: "Company Group" },
    { key: "scName", label: "SC Name" },
    { key: "crmName", label: "CRM Name" },
    { key: "serviceCrmName", label: "Service CRM" },
    { key: "state", label: "State" },
    { key: "stateCode", label: "State Code" },
    { key: "gstNumber", label: "GST Number" },
    { key: "billingAddress", label: "Billing Address" },
    { key: "creditDays", label: "Credit Days" },
    { key: "creditLimit", label: "Credit Limit" }
  ];

  const visibleHeaders = allHeaders.filter(col => {
    if (hiddenColumns.includes(col.key)) return false;
    return true;
  });
  // The Actions column is frozen on the left while scrolling horizontally.
  const headers = visibleHeaders.map(col =>
    col.key === "actions"
      ? { label: col.label, className: "sticky left-0 z-30 border-r border-brand-200" }
      : col.label
  );

  // Query string used to prefill the Lead / Enquiry forms from a client row.
  const buildPrefillParams = (row) => new URLSearchParams({
    companyName: row.companyName || "",
    phoneNumber: row.clientMobileNumber || "",
    personName: row.clientName || "",
    state: row.state || "",
    groupName: row.companyGroupName || "",
    gstNumber: row.gstNumber || "",
    billingAddress: row.billingAddress || "",
    scName: row.scName || "",
    crmName: row.crmName || "",
    serviceCrmName: row.serviceCrmName || ""
  }).toString();

  const renderRow = (row, index) => {
    const urlParams = buildPrefillParams(row);

    const columnCells = {
      actions: (
        <td key="actions" className="sticky left-0 z-10 border-r border-brand-200 bg-card px-3 py-3 whitespace-nowrap text-sm text-center">
          <div className="flex items-center justify-center gap-1.5">
            {isAdmin() && (
              <>
                <button type="button" onClick={() => handleOpenModal("edit", row)} className="flex h-8 w-8 items-center justify-center rounded-md transition-colors text-info hover:bg-accent" aria-label={`Edit ${row.companyName}`} title="Edit">
                  <Pencil size={16} aria-hidden="true" />
                </button>
                <button type="button" onClick={() => handleDelete(row)} className="flex h-8 w-8 items-center justify-center rounded-md transition-colors text-destructive hover:bg-destructive/10" aria-label={`Delete ${row.companyName}`} title="Delete">
                  <Trash2 size={16} aria-hidden="true" />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => navigate(`/leads?${urlParams}`)}
              className="inline-flex h-7 items-center rounded-md border border-primary/30 px-2.5 text-xs font-medium text-primary transition-colors hover:bg-accent hover:text-accent-foreground"
            >
              Lead
            </button>
            <button
              type="button"
              onClick={() => navigate(`/enquiry-tracker?action=new-enquiry&${urlParams}`)}
              className="inline-flex h-7 items-center rounded-md border border-input bg-card px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-accent"
            >
              Enquiry
            </button>
          </div>
        </td>
      ),
      companyName: (
        <td key="companyName" className="px-4 py-3 whitespace-nowrap text-sm font-medium text-gray-900 text-center">{row.companyName}</td>
      ),
      clientCode: (
        <td key="clientCode" className="px-4 py-3 whitespace-nowrap text-sm font-semibold text-primary text-center">
          {row.clientCode ? (
            <span className="inline-flex items-center px-2.5 py-0.5 rounded border border-primary/20 bg-primary/5 text-primary text-xs font-semibold">
              {row.clientCode}
            </span>
          ) : (
            <span className="text-gray-400">-</span>
          )}
        </td>
      ),
      salesType: (
        <td key="salesType" className="px-4 py-3 whitespace-nowrap text-sm text-center">
          {row.salesType ? (
            <span className="inline-flex items-center px-2.5 py-0.5 rounded text-xs font-medium bg-primary/5 text-primary border border-primary/20">
              {row.salesType}
            </span>
          ) : (
            <span className="text-gray-400">-</span>
          )}
        </td>
      ),
      trackerStatus: (
        <td key="trackerStatus" className="px-4 py-3 whitespace-nowrap text-sm text-center">
          {row.trackerStatus && row.trackerStatus !== "-" ? (
            <span className="inline-flex items-center px-2.5 py-0.5 rounded border border-warning/30 bg-warning/5 text-warning-foreground text-xs font-medium ">
              {row.trackerStatus}
            </span>
          ) : (
            <span className="text-gray-400">-</span>
          )}
        </td>
      ),
      newStatus: (
        <td key="newStatus" className="px-4 py-3 whitespace-nowrap text-sm text-center">
          {row.clientType === "Existing" && row.totalOrders === 1 ? (
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full border border-primary/30 bg-primary/5 text-primary text-xs font-medium">
              New Customer - 1 order
            </span>
          ) : (
            <span className="text-gray-400">-</span>
          )}
        </td>
      ),
      category: (
        <td key="category" className="px-4 py-3 whitespace-nowrap text-sm text-center">
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full border border-gray-200 bg-gray-50 text-gray-700 text-xs font-medium capitalize">
            {row.category || "sales"}
          </span>
        </td>
      ),
      clientName: (
        <td key="clientName" className="px-4 py-3 whitespace-nowrap text-sm text-gray-600 text-center">{row.clientName || "-"}</td>
      ),
      clientMobileNumber: (
        <td key="clientMobileNumber" className="px-4 py-3 whitespace-nowrap text-sm text-primary font-medium text-center">{row.clientMobileNumber || "-"}</td>
      ),
      companyGroupName: (
        <td key="companyGroupName" className="px-4 py-3 whitespace-nowrap text-sm text-gray-600 text-center">{row.companyGroupName || "-"}</td>
      ),
      scName: (
        <td key="scName" className="px-4 py-3 whitespace-nowrap text-sm text-gray-600 text-center">
          {row.scName ? (
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-primary/5 text-primary">
              {row.scName}
            </span>
          ) : (
            <span className="text-gray-400">-</span>
          )}
        </td>
      ),
      serviceCrmName: (
        <td key="serviceCrmName" className="px-4 py-3 whitespace-nowrap text-sm text-gray-600 text-center">{row.serviceCrmName || "-"}</td>
      ),
      crmName: (
        <td key="crmName" className="px-4 py-3 whitespace-nowrap text-sm text-gray-600 text-center">{row.crmName || "-"}</td>
      ),
      state: (
        <td key="state" className="px-4 py-3 whitespace-nowrap text-sm text-gray-600 text-center">{row.state || "-"}</td>
      ),
      stateCode: (
        <td key="stateCode" className="px-4 py-3 whitespace-nowrap text-sm text-gray-600 text-center">{row.stateCode || "-"}</td>
      ),
      gstNumber: (
        <td key="gstNumber" className="px-4 py-3 whitespace-nowrap text-sm text-gray-600 text-center">{row.gstNumber || "-"}</td>
      ),
      billingAddress: (
        <td key="billingAddress" className="px-4 py-3 text-sm text-gray-600 min-w-[200px] truncate max-w-xs text-center" title={row.billingAddress}>{row.billingAddress || "-"}</td>
      ),
      creditDays: (
        <td key="creditDays" className="px-4 py-3 whitespace-nowrap text-sm text-gray-600 text-center">{row.creditDays !== "" ? row.creditDays : "-"}</td>
      ),
      creditLimit: (
        <td key="creditLimit" className="px-4 py-3 whitespace-nowrap text-sm text-gray-600 text-center">{row.creditLimit !== "" ? row.creditLimit : "-"}</td>
      )
    };

    return (
      <tr key={row.uuid || index}>
        {visibleHeaders.map(col => columnCells[col.key])}
      </tr>
    );
  };

  const renderCard = (item, index) => {
    return (
      <div key={item.uuid || index} className="bg-card p-4 rounded-lg border">
        <div className="flex justify-between items-start mb-2">
          <div className="flex flex-col">
            <span className="font-semibold text-gray-800">{item.companyName}</span>
            {item.clientCode && (
              <span className="text-xs font-semibold text-primary mt-0.5">
                Code: {item.clientCode}
              </span>
            )}
            {item.trackerStatus && item.trackerStatus !== "-" && (
              <span className="inline-flex items-center w-fit mt-1 px-2 py-0.5 rounded border border-warning/30 bg-warning/5 text-warning-foreground text-[10px] font-medium">
                {item.trackerStatus}
              </span>
            )}
            {item.clientType === "Existing" && item.totalOrders === 1 && (
              <span className="inline-flex items-center w-fit mt-1 px-2 py-0.5 rounded-full border border-primary/30 bg-primary/5 text-primary text-[10px] font-medium">
                New Customer - 1 order
              </span>
            )}
            {item.salesType && (
              <span className="inline-flex items-center w-fit mt-1 px-2 py-0.5 rounded bg-primary/5 text-primary border border-primary/20 text-[10px] font-medium">
                {item.salesType}
              </span>
            )}
          </div>
          <span className="text-xs font-medium text-primary">{item.clientMobileNumber}</span>
        </div>
        <div className="text-sm text-gray-600 mb-1">
          <span className="font-medium text-gray-800">Client Name:</span> {item.clientName || "-"}
        </div>
        <div className="text-sm text-gray-600 mb-1">
          <span className="font-medium text-gray-800">SC Name:</span> {item.scName || "-"}
        </div>
        <div className="text-sm text-gray-600 mb-1">
          <span className="font-medium text-gray-800">CRM Name:</span> {item.crmName || "-"}
        </div>
        <div className="text-sm text-gray-600 mb-4">
          <span className="font-medium text-gray-800">GST:</span> {item.gstNumber || "-"}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 mt-2 pt-2 border-t">
          <button
            type="button"
            onClick={() => navigate(`/leads?${buildPrefillParams(item)}`)}
            className="inline-flex h-8 items-center rounded-md border border-primary/30 px-3 text-xs font-medium text-primary transition-colors hover:bg-accent"
          >
            Lead
          </button>
          <button
            type="button"
            onClick={() => navigate(`/enquiry-tracker?action=new-enquiry&${buildPrefillParams(item)}`)}
            className="inline-flex h-8 items-center rounded-md border border-input bg-card px-3 text-xs font-medium text-foreground transition-colors hover:bg-accent"
          >
            Enquiry
          </button>
          {isAdmin() && (
            <>
              <button type="button" onClick={() => handleOpenModal("edit", item)} className="flex h-8 w-8 items-center justify-center rounded-md transition-colors text-info hover:bg-accent" aria-label={`Edit ${item.companyName}`}><Pencil size={16} aria-hidden="true" /></button>
              <button type="button" onClick={() => handleDelete(item)} className="flex h-8 w-8 items-center justify-center rounded-md transition-colors text-destructive hover:bg-destructive/10" aria-label={`Delete ${item.companyName}`}><Trash2 size={16} aria-hidden="true" /></button>
            </>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="flex-1 flex flex-col h-full min-h-0 gap-3">
        {/* Top Tab Switcher & Controls Section */}
        <div className="flex flex-col gap-2 shrink-0">
          {/* Mobile-only toggle: always visible, shows/hides the controls below */}
          <button
            type="button"
            aria-expanded={showControls}
            aria-controls="client-master-controls"
            onClick={() => setShowControls((prev) => !prev)}
            className="md:hidden inline-flex h-9 w-full items-center justify-between gap-2 rounded-md border border-input bg-card px-3 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            <span className="inline-flex items-center gap-2">
              <SlidersHorizontal size={16} aria-hidden="true" />
              Controls
              {(moreFiltersActiveCount > 0 || searchQuery) && (
                <span className="h-2 w-2 rounded-full bg-primary" aria-label="Filters active" />
              )}
            </span>
            <ChevronDown size={16} aria-hidden="true" className={`transition-transform ${showControls ? "rotate-180" : ""}`} />
          </button>

          <div
            id="client-master-controls"
            className={`${showControls ? "flex" : "hidden"} md:flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center lg:flex-nowrap shrink-0 w-full`}
          >
          <StatusTabs
            variant="underline"
            fullWidth={false}
            label="Client lists"
            className="max-w-full"
            activeTab={activeTab}
            onChange={(id) => { setActiveTab(id); setCurrentPage(1); }}
            tabs={[
              { id: "existing", label: "Existing Clients", count: existingCount },
              { id: "new", label: "New Clients", count: newCount },
              { id: "lost", label: "Lost Clients", count: lostCount },
            ]}
          />

          <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1 pb-2 md:pb-0">
            {/* Search Bar -- also matches company_name/state/GST/SC/CRM/etc
                (see applyCommonFilters), so there's no separate Company/State
                dropdown duplicating it. */}
            <FilterSearch
              value={searchQuery}
              onChange={setSearchQuery}
              placeholder="Search by company, state, GST, SC, CRM..."
              className="min-w-[180px] flex-1 md:max-w-[360px]"
            />

            {/* Relevance / Already In Tracker / Status, grouped into one popover */}
            <div className="relative shrink-0" ref={filtersPopoverRef}>
              <button
                type="button"
                aria-haspopup="true"
                aria-expanded={showFiltersPopover}
                onClick={() => setShowFiltersPopover(prev => !prev)}
                aria-label="Filters"
                title="Filters"
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-input bg-card px-2.5 text-sm text-foreground transition-colors hover:bg-accent"
              >
                <SlidersHorizontal size={16} aria-hidden="true" />
                {moreFiltersActiveCount > 0 && (
                  <span className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-primary px-1 text-[11px] font-semibold text-primary-foreground">
                    {moreFiltersActiveCount}
                  </span>
                )}
              </button>

              {showFiltersPopover && (
                <div
                  role="group"
                  aria-label="More filters"
                  onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); setShowFiltersPopover(false); } }}
                  className="absolute left-0 top-full z-50 mt-1 w-72 space-y-4 rounded-md border bg-popover p-4 shadow-lg"
                >
                  <h3 className="border-b pb-2 text-sm font-semibold text-foreground">Filters</h3>
                  <div>
                    <label htmlFor="client-filter-tracker" className="block text-xs font-medium text-muted-foreground mb-1.5">Already In Tracker</label>
                    <select
                      id="client-filter-tracker"
                      value={trackerStatusFilter}
                      onChange={(e) => { setTrackerStatusFilter(e.target.value); setCurrentPage(1); }}
                      className={filterControlClass}
                    >
                      <option value="all">All</option>
                      <option value="safe">Safe to re-engage (none / order received)</option>
                      <option value="none">No tracker yet</option>
                      <option value="order_received">Order received</option>
                      <option value="open">Still open / in progress</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="client-filter-status" className="block text-xs font-medium text-muted-foreground mb-1.5">Status</label>
                    <select
                      id="client-filter-status"
                      value={newStatusFilter}
                      onChange={(e) => { setNewStatusFilter(e.target.value); setCurrentPage(1); }}
                      className={filterControlClass}
                    >
                      <option value="all">All</option>
                      <option value="new">New customer (1 order)</option>
                      <option value="repeat">Repeat customer (2+ orders)</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="client-filter-category" className="block text-xs font-medium text-muted-foreground mb-1.5">Category</label>
                    <select
                      id="client-filter-category"
                      value={categoryFilter}
                      onChange={(e) => { setCategoryFilter(e.target.value); setCurrentPage(1); }}
                      className={filterControlClass}
                    >
                      <option value="all">All</option>
                      <option value="sales">Sales</option>
                      <option value="service">Service</option>
                    </select>
                  </div>

                  {moreFiltersActiveCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setTrackerStatusFilter("all")
                        setNewStatusFilter("all")
                        setCategoryFilter("all")
                        setCurrentPage(1)
                      }}
                      className="h-8 w-full rounded-md border border-destructive/30 text-center text-sm font-medium text-destructive transition-colors hover:bg-destructive/10"
                    >
                      Reset these filters
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Action Buttons */}
            <div className="flex items-center gap-2 shrink-0 ml-auto">
              {(moreFiltersActiveCount > 0 || searchQuery) && (
                <button
                  type="button"
                  className="h-9 px-3 text-sm font-medium text-destructive hover:bg-destructive/10 border border-destructive/30 rounded-md transition-colors shrink-0"
                  onClick={() => {
                    setTrackerStatusFilter("all")
                    setNewStatusFilter("all")
                    setCategoryFilter("all")
                    setSearchQuery("")
                    setCurrentPage(1)
                  }}
                >
                  Clear Filters
                </button>
              )}
              <button
                type="button"
                onClick={() => fetchClients(true)}
                className="flex h-9 w-9 items-center justify-center rounded-md border border-input bg-card text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                aria-label="Refresh clients"
                title="Refresh"
              >
                <RefreshCw size={16} className={isLoading ? "animate-spin" : ""} aria-hidden="true" />
              </button>

              {/* Column visibility */}
              <div ref={columnToggleRef}>
                <ColumnSelector
                  idPrefix="client-col"
                  options={allHeaders}
                  visible={Object.fromEntries(allHeaders.map((col) => [col.key, !hiddenColumns.includes(col.key)]))}
                  onToggle={(key) =>
                    setHiddenColumns((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]))
                  }
                  onSelectAll={() =>
                    setHiddenColumns(hiddenColumns.length === 0 ? allHeaders.map((col) => col.key) : [])
                  }
                  open={showColumnToggle}
                  onOpenChange={setShowColumnToggle}
                  iconOnly
                />
              </div>

              {isAdmin() && (
                <button
                  type="button"
                  onClick={() => { loadGroupOptions(); setShowImportDialog(true); }}
                  className="flex h-9 w-9 items-center justify-center rounded-md border border-input bg-card text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  aria-label="Bulk import clients"
                  title="Bulk import (template / CSV)"
                >
                  <Upload size={16} aria-hidden="true" />
                </button>
              )}

              {isAdmin() && (
                <button
                  type="button"
                  onClick={() => handleOpenModal("add")}
                  className="inline-flex h-9 items-center gap-2 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
                >
                  <Plus size={16} aria-hidden="true" />
                  Add Client
                </button>
              )}
            </div>
          </div>
        </div>

        </div>

        {/* Main Table Area */}
        <div className="flex-1 min-h-0 overflow-hidden relative">
          <DataTable
            ariaLabel="Clients"
            loading={isLoading}
            emptyTitle="No clients found"
            emptyDescription="Try a different tab, search or filter."
            headers={headers}
            data={clientData}
            renderRow={renderRow}
            renderCard={renderCard}
            minWidth="1600px"
            currentPage={currentPage}
            totalPages={Math.ceil(totalResults / itemsPerPage) || 1}
            itemsPerPage={itemsPerPage}
            onPageChange={setCurrentPage}
            onItemsPerPageChange={(n) => { setItemsPerPage(n); setCurrentPage(1); }}
            totalResults={totalResults}
            itemsPerPageOptions={[10, 20, 50]}
          />
        </div>

        <ModalForm
          isOpen={isModalOpen}
          onClose={handleCloseModal}
          title={modalMode === "add" ? "Add Client" : "Edit Client"}
          onSubmit={handleSubmit}
          submitText={isSaving ? "Saving..." : "Submit"}
          submitDisabled={isSaving}
        >
          {isSaving && (
            <div role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-primary border-t-transparent" aria-hidden="true" />
              Saving client...
            </div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <label htmlFor="client-field-1" className="block text-sm font-medium text-foreground">Company Name *</label>
              <input id="client-field-1" required value={formData.companyName} onChange={e => setFormData({...formData, companyName: e.target.value})} className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none" />
            </div>
            <div className="space-y-2">
              <label htmlFor="client-field-4" className="block text-sm font-medium text-foreground">Company Group Name</label>
              <GroupCombobox id="client-field-4" value={formData.companyGroupName} options={withCurrent(groupOptions, formData.companyGroupName)} onChange={handleGroupChange} />
            </div>
            <div className="space-y-2">
              <label htmlFor="client-field-5" className="block text-sm font-medium text-foreground">SC Name</label>
              <select id="client-field-5" value={formData.scName} disabled={groupLocksScCrm} onChange={e => setFormData({...formData, scName: e.target.value})} className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none disabled:bg-muted disabled:cursor-not-allowed">
                <option value="">{groupLocksScCrm ? "Same as group" : "Select SC"}</option>
                {withCurrent(scOptions, formData.scName).map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </div>
            <div className="space-y-2">
              <label htmlFor="client-field-6" className="block text-sm font-medium text-foreground">CRM Name</label>
              <select id="client-field-6" value={formData.crmName} disabled={groupLocksScCrm} onChange={e => setFormData({...formData, crmName: e.target.value})} className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none disabled:bg-muted disabled:cursor-not-allowed">
                <option value="">{groupLocksScCrm ? "Same as group" : "Select CRM"}</option>
                {withCurrent(crmOptions, formData.crmName).map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </div>
            <div className="space-y-2">
              <label htmlFor="client-field-6b" className="block text-sm font-medium text-foreground">Service CRM</label>
              <select id="client-field-6b" value={formData.serviceCrmName} onChange={e => setFormData({...formData, serviceCrmName: e.target.value})} className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none">
                <option value="">Select Service CRM</option>
                {withCurrent(serviceCrmOptions, formData.serviceCrmName).map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </div>
            <div className="space-y-2">
              <label htmlFor="client-field-7" className="block text-sm font-medium text-foreground">State</label>
              <select id="client-field-7" value={formData.state} onChange={e => setFormData({...formData, state: e.target.value, stateCode: getStateCodeFromName(e.target.value) || formData.stateCode})} className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none">
                <option value="">Select state</option>
                {withCurrent(stateOptions, formData.state).map((st) => <option key={st} value={st}>{st}</option>)}
              </select>
            </div>
            <div className="space-y-2">
              <label htmlFor="client-field-8" className="block text-sm font-medium text-foreground">State Code</label>
              <input id="client-field-8" value={formData.stateCode} onChange={e => setFormData({...formData, stateCode: e.target.value})} className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none" />
            </div>
            <div className="space-y-2">
              <label htmlFor="client-field-9" className="block text-sm font-medium text-foreground">GST Number</label>
              <input id="client-field-9" value={formData.gstNumber} onChange={e => setFormData({...formData, gstNumber: e.target.value})} className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none" />
            </div>
            <div className="space-y-2">
              <label htmlFor="client-field-10" className="block text-sm font-medium text-foreground">Credit Days</label>
              <input id="client-field-10" type="number" value={formData.creditDays} onChange={e => setFormData({...formData, creditDays: e.target.value})} className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none" />
            </div>
            <div className="space-y-2">
              <label htmlFor="client-field-11" className="block text-sm font-medium text-foreground">Credit Limit</label>
              <input id="client-field-11" type="number" step="0.01" value={formData.creditLimit} onChange={e => setFormData({...formData, creditLimit: e.target.value})} className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none" />
            </div>
            {modalMode === "add" && (
              <div className="space-y-2">
                <label htmlFor="client-field-type" className="block text-sm font-medium text-foreground">Client Type</label>
                <select id="client-field-type" value={formData.clientType} onChange={e => setFormData({...formData, clientType: e.target.value})} className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none">
                  <option value="New">New</option>
                  <option value="Existing">Existing (generates Client Code)</option>
                  <option value="Lost">Lost</option>
                </select>
              </div>
            )}
            <div className="space-y-2">
              <label htmlFor="client-field-12" className="block text-sm font-medium text-foreground">Sales Type</label>
              <select id="client-field-12" value={formData.salesType} onChange={e => setFormData({...formData, salesType: e.target.value})} className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none">
                <option value="">Select Sales Type</option>
                <option value="NBD">NBD</option>
                <option value="NBD_CRR">NBD_CRR</option>
                <option value="CRR">CRR</option>
              </select>
            </div>
            <div className="space-y-2 md:col-span-2">
              <label htmlFor="client-field-13" className="block text-sm font-medium text-foreground">Billing Address</label>
              <textarea id="client-field-13" value={formData.billingAddress} onChange={e => setFormData({...formData, billingAddress: e.target.value})} className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm focus:border-primary focus:outline-none" rows="2" />
            </div>
            <div className="md:col-span-2">
              <ClientContactsEditor contacts={contacts} onChange={setContacts} />
            </div>
          </div>
        </ModalForm>
      {isAdmin() && (
        <ClientImportDialog
          isOpen={showImportDialog}
          onClose={() => setShowImportDialog(false)}
          options={{ states: stateOptions, scs: scOptions, crms: crmOptions, serviceCrms: serviceCrmOptions, groups: groupOptions }}
          onImported={() => fetchClients(true)}
          showNotification={showNotification}
        />
      )}
      {confirmDialog}
    </div>
  );
}

export default ClientMaster;
