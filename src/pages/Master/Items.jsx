import { useState, useEffect, useRef, useContext, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { Plus, Trash2, RefreshCw, ArrowRight, Download, Upload, Loader2 } from "lucide-react";
import { FilterSearch } from "../../components/FilterBar";
import DataTable from "../../components/DataTable";
import ModalForm from "../../components/ModalForm";
import supabase from "../../utils/supabase";
import { AuthContext } from "../../App";
import useConfirmDialog from "../../components/useConfirmDialog";
import { ITEM_UNITS, ITEM_TYPE_LABEL, addItem, bulkUpdateItemRates, itemErrorMessage } from "../../utils/itemCatalog";
import { buildTemplateCsv, downloadCsvText, analyzeImport, applyImport } from "../../utils/itemSpecsCsv";

const EMPTY_FORM = { item_name: "", unit: "Nos" };
const EMPTY_BULK = { rate: { mode: "set", value: "" }, reseller: { mode: "set", value: "" } };
const BULK_MODES = [
  { value: "set", label: "Set to exact value" },
  { value: "pct", label: "Increase / decrease by %" },
  { value: "amt", label: "Add / subtract amount" },
];

// New value for one rate from its bulk-edit setting. Blank value = leave unchanged.
// Returns { value, error } -- value is null when unchanged / not computable.
function computeRate(oldVal, { mode, value }) {
  if (value === "" || value === null || value === undefined) return { value: null, error: null };
  const v = Number(value);
  if (!Number.isFinite(v)) return { value: null, error: "Invalid number" };
  let next;
  if (mode === "set") next = v;
  else if (oldVal === null || oldVal === undefined || oldVal === "") return { value: null, error: "No current rate" };
  else if (mode === "pct") next = Number(oldVal) * (1 + v / 100);
  else next = Number(oldVal) + v;
  next = Math.round(next * 100) / 100;
  if (next < 0) return { value: null, error: "Below 0" };
  return { value: next, error: null };
}

// The list is fetched 5 pages at a time (5 x page size, e.g. 100 rows) and
// each block is cached for a short while, so moving between nearby pages or
// clearing a search does not hit the DB again.
const PAGES_PER_BLOCK = 5;
const BLOCK_TTL_MS = 2 * 60 * 1000;
const blockCache = new Map(); // `${search}|${pageSize}|${block}` -> { at, rows, count }

const money = (v) => (v === null || v === undefined || v === "" ? null : `₹${Number(v).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`);

// Master > Items: list + Add Item. Each item (Basic / Lite / UT) is its own
// row; its details and its common item's Category / GST are edited on the
// item's own page, /master/items/:id (ItemDetails.jsx).
function Items() {
  const { showNotification, currentUser } = useContext(AuthContext) || {};
  const { askConfirm, confirmDialog } = useConfirmDialog();
  const navigate = useNavigate();

  const [searchQuery, setSearchQuery] = useState("");
  const [itemsData, setItemsData] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [formData, setFormData] = useState(EMPTY_FORM);

  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(20);
  const [totalResults, setTotalResults] = useState(0);

  const fetchIdRef = useRef(0);

  // Bulk rate update: selected item uuids (current page via Select all), then edit -> preview -> apply.
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkStep, setBulkStep] = useState("edit"); // 'edit' | 'preview'
  const [bulkForm, setBulkForm] = useState(EMPTY_BULK);
  const [bulkRows, setBulkRows] = useState([]); // fresh { uuid, item_code, item_name, rate, reseller_rate } of the selection
  const [bulkLoading, setBulkLoading] = useState(false);
  const [bulkSaving, setBulkSaving] = useState(false);

  // Template export / CSV import (Lite Plus + Ultra Tough details)
  const fileInputRef = useRef(null);
  const [isExporting, setIsExporting] = useState(false);
  const [isReading, setIsReading] = useState(false);
  const [importPlan, setImportPlan] = useState(null); // { fileName, changes, newCommons, errors, unchanged, rowCount }
  const [importProgress, setImportProgress] = useState(null); // { done, total } while writing

  // Debounce search input so we don't fire a query per keystroke
  const [debouncedSearch, setDebouncedSearch] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 400);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Server-side filtered fetch, one block of 5 pages at a time (cached).
  const fetchItems = useCallback(async ({ force = false } = {}) => {
    fetchIdRef.current += 1;
    const currentFetchId = fetchIdRef.current;
    const block = Math.floor((currentPage - 1) / PAGES_PER_BLOCK);
    const blockSize = itemsPerPage * PAGES_PER_BLOCK;
    const key = `${debouncedSearch.toUpperCase()}|${itemsPerPage}|${block}`;
    const offsetInBlock = ((currentPage - 1) % PAGES_PER_BLOCK) * itemsPerPage;

    if (force) blockCache.clear();
    const hit = blockCache.get(key);
    if (hit && Date.now() - hit.at < BLOCK_TTL_MS) {
      setItemsData(hit.rows.slice(offsetInBlock, offsetInBlock + itemsPerPage));
      setTotalResults(hit.count);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    try {
      const from = block * blockSize;
      let query = supabase
        .from("lto_items_list") // Database/61: item + its common's category, searchable by name, code or category
        .select("uuid, item_name, item_code, type, rate, reseller_rate, item_category, gst_percent", { count: "exact" });
      if (debouncedSearch) query = query.ilike("list_search_text", `%${debouncedSearch.toUpperCase()}%`);
      query = query.order("item_name", { ascending: true }).range(from, from + blockSize - 1);

      const { data, error, count } = await query;
      if (currentFetchId !== fetchIdRef.current) return; // a newer fetch superseded this one
      if (error) throw error;

      const rows = data || [];
      blockCache.set(key, { at: Date.now(), rows, count: count || 0 });
      if (blockCache.size > 50) blockCache.delete(blockCache.keys().next().value);
      setItemsData(rows.slice(offsetInBlock, offsetInBlock + itemsPerPage));
      setTotalResults(count || 0);
    } catch (error) {
      console.error("Error fetching items:", error);
      showNotification?.("Failed to fetch items: " + error.message, "error");
    } finally {
      if (currentFetchId === fetchIdRef.current) setIsLoading(false);
    }
  }, [showNotification, currentPage, itemsPerPage, debouncedSearch]);

  const refreshItems = useCallback(() => fetchItems({ force: true }), [fetchItems]);

  useEffect(() => {
    fetchItems();
  }, [fetchItems]);

  useEffect(() => {
    setCurrentPage(1);
    setSelectedIds(new Set()); // a new filter starts a new selection
  }, [debouncedSearch]);

  // ---- Bulk rate update ----
  const pageIds = itemsData.map((r) => r.uuid);
  const allPageSelected = pageIds.length > 0 && pageIds.every((id) => selectedIds.has(id));
  const somePageSelected = pageIds.some((id) => selectedIds.has(id));

  const toggleSelectAll = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allPageSelected) pageIds.forEach((id) => next.delete(id));
      else pageIds.forEach((id) => next.add(id));
      return next;
    });
  };
  const toggleSelectOne = (id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const openBulk = async () => {
    if (selectedIds.size === 0) return;
    setBulkLoading(true);
    try {
      // Read the selection fresh so the preview uses current rates, not a cached list.
      const { data, error } = await supabase
        .from("lto_items")
        .select("uuid, item_name, item_code, rate, reseller_rate")
        .in("uuid", [...selectedIds])
        .order("item_name", { ascending: true });
      if (error) throw error;
      setBulkRows(data || []);
      setBulkForm(EMPTY_BULK);
      setBulkStep("edit");
      setBulkOpen(true);
    } catch (err) {
      console.error("Bulk edit load failed:", err);
      showNotification?.("Could not load the selected items: " + (err.message || err), "error");
    } finally {
      setBulkLoading(false);
    }
  };

  const closeBulk = () => {
    if (bulkSaving) return;
    if (bulkOpen && bulkStep === "preview") { setBulkStep("edit"); return; }
    setBulkOpen(false);
  };

  const bulkPreview = bulkRows.map((r) => {
    const nr = computeRate(r.rate, bulkForm.rate);
    const ns = computeRate(r.reseller_rate, bulkForm.reseller);
    const rateChanged = nr.value !== null && nr.value !== (r.rate === null ? null : Number(r.rate));
    const resChanged = ns.value !== null && ns.value !== (r.reseller_rate === null ? null : Number(r.reseller_rate));
    return { ...r, nr, ns, rateChanged, resChanged, changed: rateChanged || resChanged };
  });
  const bulkChangedRows = bulkPreview.filter((r) => r.changed);
  const bulkErrorRows = bulkPreview.filter((r) => r.nr.error || r.ns.error);
  const bulkHasInput = bulkForm.rate.value !== "" || bulkForm.reseller.value !== "";

  const handleBulkSubmit = async (e) => {
    e.preventDefault();
    if (bulkStep === "edit") {
      if (!bulkHasInput) { showNotification?.("Enter a Rate or Reseller Rate change first", "error"); return; }
      setBulkStep("preview");
      return;
    }
    if (bulkChangedRows.length === 0 || bulkErrorRows.length > 0) return;
    setBulkSaving(true);
    try {
      const changes = bulkChangedRows.map((r) => {
        const c = { uuid: r.uuid };
        if (r.rateChanged) c.rate = r.nr.value;
        if (r.resChanged) c.reseller_rate = r.ns.value;
        return c;
      });
      const n = await bulkUpdateItemRates(changes, currentUser?.fullName || currentUser?.username);
      showNotification?.(`Rates updated for ${n} item${n === 1 ? "" : "s"}`, "success");
      setBulkOpen(false);
      setSelectedIds(new Set());
      await refreshItems();
    } catch (err) {
      console.error("Bulk rate update failed:", err);
      showNotification?.("Bulk update failed, no item was changed: " + itemErrorMessage(err), "error");
    } finally {
      setBulkSaving(false);
    }
  };

  const handleCloseModal = useCallback(() => {
    setIsModalOpen(false);
    setFormData(EMPTY_FORM);
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const name = formData.item_name.trim();
    if (!name) {
      showNotification?.("Item Name is required", "error");
      return;
    }

    setIsSaving(true);
    try {
      // No code — it's assigned by Purchase (PFMS) once this item is used on an indent,
      // never typed in here. lto_add_item already treats a blank code as NULL.
      await addItem({ name, code: "", unit: formData.unit, updatedBy: currentUser?.fullName || currentUser?.username });
      showNotification?.("Item added successfully", "success");
      handleCloseModal();
      await refreshItems();
    } catch (err) {
      console.error("Error adding item:", err);
      showNotification?.("Failed to add item: " + itemErrorMessage(err), "error");
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = useCallback((item) => {
    if (!item?.uuid) return;
    askConfirm(
      {
        title: "Delete item?",
        message: `Are you sure you want to delete ${item.item_name}? Its other Basic / Lite / UT items are not affected.`,
        confirmText: "Delete",
      },
      async () => {
        setIsLoading(true);
        try {
          const { data, error } = await supabase.from("lto_items").delete().eq("uuid", item.uuid).select("uuid").maybeSingle();
          if (error) throw error;
          if (!data) throw new Error("This item was already removed.");
          showNotification?.("Item deleted successfully", "success");
          await refreshItems();
        } catch (err) {
          console.error("Error deleting item:", err);
          showNotification?.("Failed to delete item: " + (err.message || err), "error");
          setIsLoading(false);
        }
      }
    );
  }, [askConfirm, showNotification, refreshItems]);

  const handleExportTemplate = async (kind = "template") => {
    setIsExporting(true);
    try {
      const { csv, count } = await buildTemplateCsv();
      const isExport = kind === "export";
      downloadCsvText(isExport ? `items_export_${new Date().toISOString().slice(0, 10)}.csv` : "item_series_template.csv", csv);
      showNotification?.(`${isExport ? "Export" : "File"} downloaded (${count} items)`, "success");
    } catch (err) {
      console.error("Template export failed:", err);
      showNotification?.("Could not create the file: " + (err.message || err), "error");
    } finally {
      setIsExporting(false);
    }
  };

  const handleFilePicked = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setIsReading(true);
    try {
      const plan = await analyzeImport(await file.text());
      setImportPlan({ fileName: file.name, ...plan });
    } catch (err) {
      console.error("Import read failed:", err);
      showNotification?.("Could not read the file: " + (err.message || err), "error");
    } finally {
      setIsReading(false);
    }
  };

  const importPlanTotal = importPlan ? importPlan.changes.length : 0;

  const closeImport = () => { if (!importProgress) setImportPlan(null); };

  const handleConfirmImport = async (e) => {
    e.preventDefault();
    if (!importPlanTotal) return;
    setImportProgress({ done: 0, total: importPlanTotal });
    try {
      await applyImport(
        importPlan,
        currentUser?.fullName || currentUser?.username,
        (done, total) => setImportProgress({ done, total })
      );
      showNotification?.(`Imported: ${importPlan.changes.length} items updated`, "success");
      setImportPlan(null);
      await refreshItems();
    } catch (err) {
      console.error("Import failed:", err);
      showNotification?.("Import failed: " + (err.message || err), "error");
    } finally {
      setImportProgress(null);
    }
  };

  const openItem = useCallback((item) => navigate(`/master/items/${item.uuid}`), [navigate]);

  const codeBadge = (code) =>
    code ? (
      <span className="inline-flex items-center px-2.5 py-0.5 rounded border border-primary/20 bg-primary/5 text-primary text-xs font-mono font-semibold">
        {code}
      </span>
    ) : (
      <span className="text-gray-400 font-normal italic">-</span>
    );

  const typeBadge = (type) => (
    <span className={`inline-flex rounded px-2 py-0.5 text-xs font-semibold ${type === "basic" ? "bg-gray-100 text-gray-700" : "bg-primary/10 text-primary"}`}>
      {ITEM_TYPE_LABEL[type] || "Basic"}
    </span>
  );

  const actionButtons = (item) => (
    <div className="flex items-center justify-center gap-2">
      <button
        type="button"
        onClick={() => handleDelete(item)}
        className="flex h-8 w-8 items-center justify-center rounded-md text-destructive transition-colors hover:bg-destructive/10"
        aria-label={`Delete ${item.item_name}`}
        title="Delete item"
      >
        <Trash2 size={16} aria-hidden="true" />
      </button>
      <button
        type="button"
        onClick={() => openItem(item)}
        className="flex h-8 w-8 items-center justify-center rounded-md text-primary transition-colors hover:bg-primary/10"
        aria-label={`Open details of ${item.item_name}`}
        title="Open item details"
      >
        <ArrowRight size={16} aria-hidden="true" />
      </button>
    </div>
  );

  const checkboxClass = "h-4 w-4 cursor-pointer rounded border-input accent-primary";
  // Checkboxes exist only while a search filter is active.
  const selectMode = Boolean(debouncedSearch);
  const headers = [
    ...(selectMode ? [{
      label: (
        <input
          type="checkbox"
          className={checkboxClass}
          checked={allPageSelected}
          ref={(el) => { if (el) el.indeterminate = somePageSelected && !allPageSelected; }}
          onChange={toggleSelectAll}
          disabled={pageIds.length === 0}
          aria-label="Select all items on this page"
        />
      ),
      className: "w-10",
    }] : []),
    "Item Code", { label: "Item Name", className: "!text-left" }, "Type", "Rate", "Reseller Rate", "Category", "GST %", "Actions",
  ];

  const rowCheckbox = (row) => (
    <input
      type="checkbox"
      className={checkboxClass}
      checked={selectedIds.has(row.uuid)}
      onChange={() => toggleSelectOne(row.uuid)}
      aria-label={`Select ${row.item_name}`}
    />
  );

  const renderRow = (row, index) => (
    <tr key={row.uuid || index} className={selectedIds.has(row.uuid) ? "bg-primary/5" : undefined}>
      {selectMode && <td className="px-4 py-3 text-sm text-center w-10">{rowCheckbox(row)}</td>}
      <td className="px-4 py-3 whitespace-nowrap text-sm text-center w-40">{codeBadge(row.item_code)}</td>
      <td className="px-4 py-3 text-sm font-semibold text-gray-900 text-left whitespace-normal break-words">{row.item_name}</td>
      <td className="px-4 py-3 whitespace-nowrap text-sm text-center">{typeBadge(row.type)}</td>
      <td className="px-4 py-3 whitespace-nowrap text-sm text-center tabular-nums">{money(row.rate) || <span className="text-gray-400">-</span>}</td>
      <td className="px-4 py-3 whitespace-nowrap text-sm text-center tabular-nums">{money(row.reseller_rate) || <span className="text-gray-400">-</span>}</td>
      <td className="px-4 py-3 text-sm text-center">{row.item_category || <span className="text-gray-400">-</span>}</td>
      <td className="px-4 py-3 whitespace-nowrap text-sm text-center tabular-nums">{row.gst_percent ?? 18}%</td>
      <td className="px-4 py-3 whitespace-nowrap text-sm text-center w-32">{actionButtons(row)}</td>
    </tr>
  );

  const renderCard = (item, index) => (
    <div key={item.uuid || index} className="bg-card p-4 rounded-lg border">
      <div className="flex flex-col gap-1">
        <span className="flex items-start gap-2 font-semibold text-gray-800 break-words">{selectMode && rowCheckbox(item)}{item.item_name}</span>
        <span>{codeBadge(item.item_code)}</span>
        <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {typeBadge(item.type)}
          <span>Rate: {money(item.rate) || "-"}</span>
          <span>Reseller: {money(item.reseller_rate) || "-"}</span>
          <span>GST: {item.gst_percent ?? 18}%</span>
          {item.item_category && <span>{item.item_category}</span>}
        </span>
      </div>
      <div className="flex justify-end gap-2 mt-2 pt-2 border-t">{actionButtons(item)}</div>
    </div>
  );

  const inputClass = "h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none";

  return (
    <div className="flex-1 flex flex-col h-full min-h-0 gap-3">
      <div className="flex flex-wrap items-center gap-2 shrink-0 w-full">
        <h2 className="mr-2 text-base font-semibold text-foreground shrink-0">Items Master</h2>

        <FilterSearch
          value={searchQuery}
          onChange={setSearchQuery}
          placeholder="Search items by name or code..."
          className="max-w-[320px]"
        />

        <div className="flex items-center gap-2 shrink-0 ml-auto">
          {searchQuery && (
            <button
              type="button"
              className="h-9 px-3 text-sm font-medium text-destructive hover:bg-destructive/10 border border-destructive/30 rounded-md transition-colors shrink-0"
              onClick={() => { setSearchQuery(""); setCurrentPage(1); }}
            >
              Clear Filter
            </button>
          )}

          <button
            type="button"
            onClick={refreshItems}
            className="flex h-9 w-9 items-center justify-center rounded-md border border-input bg-card text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            aria-label="Refresh items"
            title="Refresh Items"
          >
            <RefreshCw size={16} className={isLoading ? "animate-spin" : ""} aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => handleExportTemplate("export")}
            disabled={isExporting}
            className="inline-flex h-9 items-center gap-2 rounded-md border border-input bg-card px-3 text-sm font-medium text-foreground transition-colors hover:bg-accent disabled:opacity-60"
            title="Export all items with their current data in the Template format"
          >
            {isExporting ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Download size={16} aria-hidden="true" />}
            Export
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={isReading}
            className="inline-flex h-9 items-center gap-2 rounded-md border border-input bg-card px-3 text-sm font-medium text-foreground transition-colors hover:bg-accent disabled:opacity-60"
            title="Import an edited export file"
          >
            {isReading ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Upload size={16} aria-hidden="true" />}
            Import
          </button>
          <input ref={fileInputRef} type="file" accept=".csv,text/csv" className="hidden" onChange={handleFilePicked} />

          <button
            type="button"
            onClick={() => setIsModalOpen(true)}
            className="inline-flex h-9 items-center gap-2 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            <Plus size={16} aria-hidden="true" />
            Add Item
          </button>
        </div>
      </div>

      {selectMode && selectedIds.size > 0 && (
        <div className="flex flex-wrap items-center gap-3 shrink-0 rounded-md border border-primary/20 bg-accent px-3 py-2 text-sm" role="status">
          <span className="font-medium text-brand-800">{selectedIds.size} item{selectedIds.size === 1 ? "" : "s"} selected</span>
          <button
            type="button"
            onClick={openBulk}
            disabled={bulkLoading}
            className="inline-flex h-8 items-center gap-2 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-60"
          >
            {bulkLoading && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
            Update Rates
          </button>
          <button
            type="button"
            onClick={() => setSelectedIds(new Set())}
            className="h-8 rounded-md px-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-card hover:text-foreground"
          >
            Clear selection
          </button>
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-hidden relative">
        <DataTable
          ariaLabel="Items"
          emptyTitle="No items found"
          emptyDescription="Add an item or adjust your search."
          headers={headers}
          data={itemsData}
          renderRow={renderRow}
          renderCard={renderCard}
          minWidth="min-w-[900px]"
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
        title="Add Item"
        onSubmit={handleSubmit}
        submitText={isSaving ? "Adding..." : "Add Item"}
        submitDisabled={isSaving}
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-2 md:col-span-2">
            <label htmlFor="item-field-name" className="block text-sm font-medium text-foreground">Item Name *</label>
            <input
              id="item-field-name"
              type="text"
              required
              value={formData.item_name}
              onChange={(e) => setFormData({ ...formData, item_name: e.target.value })}
              className={inputClass}
            />
          </div>
          <div className="space-y-2 md:col-span-2 rounded-md border border-input bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
            Item Code isn't entered here — Purchase assigns it once this item is used on a purchase indent.
          </div>
          <div className="space-y-2">
            <label htmlFor="item-field-unit" className="block text-sm font-medium text-foreground">Unit</label>
            <select
              id="item-field-unit"
              value={formData.unit}
              onChange={(e) => setFormData({ ...formData, unit: e.target.value })}
              className={inputClass}
            >
              {ITEM_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
            </select>
          </div>
        </div>
      </ModalForm>
      <ModalForm
        isOpen={bulkOpen}
        onClose={closeBulk}
        title={bulkStep === "edit" ? `Update rates (${bulkRows.length} items)` : "Preview changes"}
        onSubmit={handleBulkSubmit}
        submitText={
          bulkStep === "edit"
            ? "Preview"
            : bulkSaving
              ? "Updating..."
              : `Update ${bulkChangedRows.length} item${bulkChangedRows.length === 1 ? "" : "s"}`
        }
        cancelText={bulkStep === "preview" ? "Back" : "Cancel"}
        submitDisabled={bulkSaving || (bulkStep === "preview" && (bulkChangedRows.length === 0 || bulkErrorRows.length > 0))}
        maxWidth="max-w-3xl"
        maxHeight="70vh"
      >
        {bulkStep === "edit" ? (
          <div className="space-y-4 text-sm">
            <p className="text-muted-foreground">Leave a field blank to keep that rate as it is.</p>
            {[
              { key: "rate", label: "Rate" },
              { key: "reseller", label: "Reseller Rate" },
            ].map(({ key, label }) => (
              <div key={key} className="grid grid-cols-1 gap-2 sm:grid-cols-[9rem_1fr_10rem] sm:items-center">
                <span className="font-medium text-foreground">{label}</span>
                <select
                  aria-label={`${label} change type`}
                  value={bulkForm[key].mode}
                  onChange={(e) => setBulkForm({ ...bulkForm, [key]: { ...bulkForm[key], mode: e.target.value } })}
                  className={inputClass}
                >
                  {BULK_MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                </select>
                <input
                  aria-label={`${label} value`}
                  type="number"
                  step="0.01"
                  min={bulkForm[key].mode === "set" ? "0" : undefined}
                  placeholder={bulkForm[key].mode === "pct" ? "e.g. 5 or -5" : bulkForm[key].mode === "amt" ? "e.g. 10 or -10" : "New rate"}
                  value={bulkForm[key].value}
                  onChange={(e) => setBulkForm({ ...bulkForm, [key]: { ...bulkForm[key], value: e.target.value } })}
                  className={inputClass}
                />
              </div>
            ))}
          </div>
        ) : (
          <div className="space-y-3 text-sm">
            <ul className="grid grid-cols-3 gap-2">
              <li className="rounded-md border bg-card px-3 py-2"><span className="block text-lg font-semibold">{bulkRows.length}</span>selected</li>
              <li className="rounded-md border bg-card px-3 py-2"><span className="block text-lg font-semibold">{bulkChangedRows.length}</span>will change</li>
              <li className={`rounded-md border px-3 py-2 ${bulkErrorRows.length ? "border-destructive/40 bg-destructive/5 text-destructive" : "bg-card"}`}><span className="block text-lg font-semibold">{bulkErrorRows.length}</span>with problems</li>
            </ul>
            {bulkErrorRows.length > 0 && (
              <p className="text-destructive">Fix the highlighted rows (go Back and change the values, or deselect those items) before updating.</p>
            )}
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full text-left text-xs">
                <thead className="bg-secondary text-brand-800">
                  <tr>
                    <th className="px-3 py-2">Item</th>
                    <th className="px-3 py-2 text-right">Rate</th>
                    <th className="px-3 py-2 text-right">Reseller Rate</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {bulkPreview.map((r) => {
                    const cell = (oldV, n, changed) =>
                      n.error ? <span className="text-destructive">{n.error}</span>
                      : changed ? <><span className="text-muted-foreground">{money(oldV) || "-"}</span> &rarr; <strong>{money(n.value)}</strong></>
                      : <span className="text-muted-foreground">{money(oldV) || "-"} (no change)</span>;
                    return (
                      <tr key={r.uuid} className={r.nr.error || r.ns.error ? "bg-destructive/5" : undefined}>
                        <td className="px-3 py-2"><span className="font-medium">{r.item_name}</span> {r.item_code && <span className="font-mono text-muted-foreground">{r.item_code}</span>}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{cell(r.rate, r.nr, r.rateChanged)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{cell(r.reseller_rate, r.ns, r.resChanged)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="text-muted-foreground">
              All changes are saved together; if anything fails, no item is changed. Your name and the time (IST) are recorded.
            </p>
          </div>
        )}
      </ModalForm>
      <ModalForm
        isOpen={Boolean(importPlan)}
        onClose={closeImport}
        title="Import item details"
        onSubmit={handleConfirmImport}
        submitText={importProgress ? `Importing ${importProgress.done}/${importProgress.total}...` : `Import ${importPlanTotal} changes`}
        submitDisabled={Boolean(importProgress) || !importPlanTotal}
        maxHeight="75vh"
      >
        {importPlan && (
          <div className="space-y-3 text-sm">
            <p className="text-muted-foreground break-all">{importPlan.fileName}</p>
            <ul className="grid grid-cols-2 gap-2">
              <li className="rounded-md border bg-card px-3 py-2"><span className="block text-lg font-semibold">{importPlan.changes.length}</span>items to update</li>
              <li className="rounded-md border bg-card px-3 py-2"><span className="block text-lg font-semibold">{importPlan.newCommons.length}</span>new common items</li>
              <li className="rounded-md border bg-card px-3 py-2"><span className="block text-lg font-semibold">{importPlan.unchanged}</span>already up to date</li>
              <li className={`rounded-md border px-3 py-2 ${importPlan.errors.length ? "border-destructive/40 bg-destructive/5 text-destructive" : "bg-card"}`}><span className="block text-lg font-semibold">{importPlan.errors.length}</span>rows with problems (not imported)</li>
            </ul>
            <p className="text-muted-foreground">
              Rows are matched by Item Code. Only values that differ from the database are written; a blank cell clears that value (blank Common Name or GST % keeps the current one). Category, Purchaser, HSN Code and GST % belong to the common item, so they change for its sibling items too. Images are never changed by an import.
            </p>
            {importPlan.changes.length > 0 && (
              <div>
                <p className="mb-1 font-medium text-foreground">Changes</p>
                <ul className="max-h-40 space-y-1 overflow-y-auto rounded-md border bg-card p-2 text-xs">
                  {importPlan.changes.slice(0, 100).map((c) => (
                    <li key={c.uuid}>
                      {c.what.includes("name") ? <>{c.oldName} &rarr; <strong>{c.item_name}</strong></> : c.oldName}
                      <span className="text-muted-foreground"> ({c.what.join(", ")})</span>
                    </li>
                  ))}
                  {importPlan.changes.length > 100 && <li className="text-muted-foreground">...and {importPlan.changes.length - 100} more</li>}
                </ul>
              </div>
            )}
            {importPlan.newCommons.length > 0 && (
              <div>
                <p className="mb-1 font-medium text-foreground">New common items</p>
                <ul className="max-h-32 space-y-1 overflow-y-auto rounded-md border bg-card p-2 text-xs">
                  {importPlan.newCommons.slice(0, 100).map((n) => <li key={n}>{n}</li>)}
                  {importPlan.newCommons.length > 100 && <li className="text-muted-foreground">...and {importPlan.newCommons.length - 100} more</li>}
                </ul>
              </div>
            )}
            {importPlan.errors.length > 0 && (
              <div>
                <p className="mb-1 font-medium text-foreground">Problems</p>
                <ul className="max-h-48 space-y-1 overflow-y-auto rounded-md border bg-card p-2 text-xs">
                  {importPlan.errors.slice(0, 100).map((er, i) => (
                    <li key={i}><span className="font-mono text-muted-foreground">Line {er.line}:</span> {er.message}</li>
                  ))}
                  {importPlan.errors.length > 100 && <li className="text-muted-foreground">...and {importPlan.errors.length - 100} more</li>}
                </ul>
              </div>
            )}
          </div>
        )}
      </ModalForm>
      {confirmDialog}
    </div>
  );
}

export default Items;
