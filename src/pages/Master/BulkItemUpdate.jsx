import { useState, useEffect, useRef, useContext } from "react";
import { Pencil, IndianRupee, Image as ImageIcon, Loader2, Search, X } from "lucide-react";
import ModalForm from "../../components/ModalForm";
import supabase from "../../utils/supabase";
import { AuthContext } from "../../App";
import { IMAGE_TYPES, BULK_IMAGE_MAX_BYTES, bulkUpdateItemRates, setItemImage, validateImageFile, itemErrorMessage } from "../../utils/itemCatalog";

const EMPTY_FORM = { rate: { mode: "set", value: "" }, reseller: { mode: "set", value: "" } };
const MODES = [
  { value: "set", label: "Set to exact value" },
  { value: "pct", label: "Increase / decrease by %" },
  { value: "amt", label: "Add / subtract amount" },
];
const inputClass = "h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none";
const checkboxClass = "h-4 w-4 shrink-0 cursor-pointer rounded border-input accent-primary";
const money = (v) => (v === null || v === undefined || v === "" ? null : `₹${Number(v).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`);

// New value for one rate from its setting. Blank value = leave unchanged.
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

const CHOICES = [
  { id: "rates", icon: <IndianRupee size={20} className="mt-0.5 shrink-0 text-primary" aria-hidden="true" />, title: "Rates", text: "Change Rate and Reseller Rate of the items you pick." },
  { id: "images", icon: <ImageIcon size={20} className="mt-0.5 shrink-0 text-primary" aria-hidden="true" />, title: "Images", text: "Upload a separate image for each item you pick." },
];

// Search + tick items. `picked` is a Map uuid -> row, so ticks survive a new search.
function ItemPicker({ picked, setPicked }) {
  const [q, setQ] = useState("");
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const reqRef = useRef(0);

  useEffect(() => {
    const id = ++reqRef.current;
    const t = setTimeout(async () => {
      setLoading(true);
      let query = supabase.from("lto_items_list").select("uuid, item_name, item_code, rate, reseller_rate");
      if (q.trim()) query = query.ilike("list_search_text", `%${q.trim().toUpperCase()}%`);
      const { data } = await query.order("item_name").limit(50);
      if (id !== reqRef.current) return;
      setRows(data || []);
      setLoading(false);
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  const allTicked = rows.length > 0 && rows.every((r) => picked.has(r.uuid));
  const toggle = (r) => setPicked((prev) => { const n = new Map(prev); if (n.has(r.uuid)) n.delete(r.uuid); else n.set(r.uuid, r); return n; });
  const toggleAll = () => setPicked((prev) => { const n = new Map(prev); rows.forEach((r) => (allTicked ? n.delete(r.uuid) : n.set(r.uuid, r))); return n; });

  return (
    <div className="space-y-2">
      <div className="relative">
        <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <input type="search" aria-label="Search items" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search items by name, code or category..." className={`${inputClass} pl-8`} />
      </div>
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <label className="inline-flex cursor-pointer items-center gap-2">
          <input type="checkbox" className={checkboxClass} checked={allTicked} onChange={toggleAll} disabled={rows.length === 0} />
          Select all shown ({rows.length})
        </label>
        <span role="status" className="flex items-center gap-2">
          <strong className="text-foreground">{picked.size} selected</strong>
          {picked.size > 0 && <button type="button" onClick={() => setPicked(new Map())} className="font-medium text-primary hover:underline">Clear</button>}
        </span>
      </div>
      <ul className="max-h-48 divide-y overflow-y-auto rounded-md border bg-card">
        {loading && <li className="flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground"><Loader2 size={12} className="animate-spin" aria-hidden="true" />Loading...</li>}
        {!loading && rows.length === 0 && <li className="px-3 py-2 text-xs text-muted-foreground">No items match your search.</li>}
        {rows.map((r) => (
          <li key={r.uuid}>
            <label className={`flex cursor-pointer items-center gap-3 px-3 py-1.5 text-sm hover:bg-accent/60 ${picked.has(r.uuid) ? "bg-primary/5" : ""}`}>
              <input type="checkbox" className={checkboxClass} checked={picked.has(r.uuid)} onChange={() => toggle(r)} />
              <span className="min-w-0 flex-1 truncate font-medium">{r.item_name}</span>
              {r.item_code && <span className="font-mono text-xs text-muted-foreground">{r.item_code}</span>}
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}

// Items Master > "Update Details": choose Rates or Images, pick items, then
//   Rates  -> change values -> preview -> apply (one transaction, logged)
//   Images -> one image per item (compressed, 2 MB max) -> upload
export default function BulkItemUpdate({ onDone }) {
  const { showNotification, currentUser } = useContext(AuthContext) || {};
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState(null); // 'rates' | 'images'
  const [step, setStep] = useState("choose"); // choose | pick | preview | images
  const [picked, setPicked] = useState(() => new Map());
  const [form, setForm] = useState(EMPTY_FORM);
  const [rows, setRows] = useState([]); // fresh selected rows
  const [files, setFiles] = useState({}); // uuid -> { file, preview }
  const [fileErr, setFileErr] = useState({});
  const [busy, setBusy] = useState(false);
  const by = currentUser?.fullName || currentUser?.username;

  const resetFiles = () => {
    setFiles((prev) => { Object.values(prev).forEach((f) => URL.revokeObjectURL(f.preview)); return {}; });
    setFileErr({});
  };
  const openDialog = () => { setMode(null); setStep("choose"); setPicked(new Map()); setForm(EMPTY_FORM); resetFiles(); setOpen(true); };
  const close = () => { if (busy) return; resetFiles(); setOpen(false); };
  const back = () => {
    if (busy) return;
    if (step === "choose") return close();
    setStep(step === "pick" ? "choose" : "pick");
  };

  const setFile = (uuid, file) => {
    const err = file ? validateImageFile(file, BULK_IMAGE_MAX_BYTES) : null;
    setFileErr((p) => ({ ...p, [uuid]: err || "" }));
    if (err) return;
    setFiles((p) => {
      if (p[uuid]) URL.revokeObjectURL(p[uuid].preview);
      const n = { ...p };
      if (file) n[uuid] = { file, preview: URL.createObjectURL(file) }; else delete n[uuid];
      return n;
    });
  };

  const preview = rows.map((r) => {
    const nr = computeRate(r.rate, form.rate);
    const ns = computeRate(r.reseller_rate, form.reseller);
    const rateChanged = nr.value !== null && nr.value !== (r.rate === null ? null : Number(r.rate));
    const resChanged = ns.value !== null && ns.value !== (r.reseller_rate === null ? null : Number(r.reseller_rate));
    return { ...r, nr, ns, rateChanged, resChanged, changed: rateChanged || resChanged };
  });
  const changedRows = preview.filter((r) => r.changed);
  const errorRows = preview.filter((r) => r.nr.error || r.ns.error);
  const hasInput = form.rate.value !== "" || form.reseller.value !== "";
  const fileCount = Object.keys(files).length;

  // Read the selection fresh so the preview uses current rates / images, not the search list.
  const loadSelected = async () => {
    const { data, error } = await supabase.from("lto_items").select("uuid, item_name, item_code, rate, reseller_rate, img").in("uuid", [...picked.keys()]).order("item_name");
    if (error) throw error;
    setRows(data || []);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (step === "choose") { if (mode) setStep("pick"); return; }
    if (step === "pick") {
      if (picked.size === 0) { showNotification?.("Select at least one item first", "error"); return; }
      if (mode === "rates" && !hasInput) { showNotification?.("Enter a Rate or Reseller Rate change first", "error"); return; }
      setBusy(true);
      try { await loadSelected(); setStep(mode === "rates" ? "preview" : "images"); }
      catch (err) { console.error("Bulk load failed:", err); showNotification?.("Could not load the selected items: " + (err.message || err), "error"); }
      finally { setBusy(false); }
      return;
    }
    setBusy(true);
    try {
      if (step === "preview") {
        if (changedRows.length === 0 || errorRows.length > 0) return;
        const changes = changedRows.map((r) => ({ uuid: r.uuid, ...(r.rateChanged && { rate: r.nr.value }), ...(r.resChanged && { reseller_rate: r.ns.value }) }));
        const n = await bulkUpdateItemRates(changes, by);
        showNotification?.(`Rates updated for ${n} item${n === 1 ? "" : "s"}`, "success");
      } else {
        // One by one: a failed image must not stop the others, and each is reported.
        const todo = rows.filter((r) => files[r.uuid]);
        const failed = [];
        for (const r of todo) {
          try { await setItemImage(r, files[r.uuid].file, by); } catch (err) { console.error("Image upload failed:", r.item_name, err); failed.push(r.item_name); }
        }
        const ok = todo.length - failed.length;
        showNotification?.(failed.length ? `${ok} image${ok === 1 ? "" : "s"} updated. Failed: ${failed.join(", ")}` : `Image updated for ${ok} item${ok === 1 ? "" : "s"}`, failed.length ? "error" : "success");
        if (failed.length === todo.length) return; // nothing saved: stay so they can retry
      }
      resetFiles();
      setOpen(false);
      await onDone?.();
    } catch (err) {
      console.error("Bulk update failed:", err);
      showNotification?.("Bulk update failed, no item was changed: " + itemErrorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const titles = { choose: "Update details", pick: mode === "rates" ? "Update rates" : "Update images", preview: "Preview changes", images: `Upload images (${rows.length} items)` };
  const submitText = busy ? "Please wait..."
    : step === "choose" ? "Next"
    : step === "pick" ? (mode === "rates" ? "Preview" : "Next")
    : step === "preview" ? `Update ${changedRows.length} item${changedRows.length === 1 ? "" : "s"}`
    : `Upload ${fileCount} image${fileCount === 1 ? "" : "s"}`;
  const submitDisabled = busy
    || (step === "choose" && !mode)
    || (step === "pick" && picked.size === 0)
    || (step === "preview" && (changedRows.length === 0 || errorRows.length > 0))
    || (step === "images" && fileCount === 0);

  return (
    <>
      <button
        type="button"
        onClick={openDialog}
        className="inline-flex h-9 items-center gap-2 rounded-md border border-input bg-card px-3 text-sm font-medium text-foreground transition-colors hover:bg-accent"
        title="Update the rates or images of several items at once"
      >
        <Pencil size={16} aria-hidden="true" />
        Update Details
      </button>
      <ModalForm
        isOpen={open}
        onClose={back}
        title={titles[step]}
        onSubmit={handleSubmit}
        submitText={submitText}
        cancelText={step === "choose" ? "Cancel" : "Back"}
        submitDisabled={submitDisabled}
        maxWidth="max-w-3xl"
        maxHeight="80vh"
      >
        {step === "choose" && (
          <fieldset className="space-y-3 text-sm">
            <legend className="mb-2 text-muted-foreground">What do you want to update?</legend>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {CHOICES.map(({ id, icon, title, text }) => (
                <label key={id} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-4 transition-colors hover:bg-accent/60 ${mode === id ? "border-primary bg-primary/5 ring-1 ring-primary" : "bg-card"}`}>
                  <input type="radio" name="bulk-mode" className="sr-only" checked={mode === id} onChange={() => setMode(id)} />
                  {icon}
                  <span><span className="block font-semibold text-foreground">{title}</span><span className="text-xs text-muted-foreground">{text}</span></span>
                </label>
              ))}
            </div>
          </fieldset>
        )}

        {step === "pick" && (
          <div className="space-y-4 text-sm">
            <p className="text-muted-foreground">{mode === "rates" ? "Pick the items, then set the new rates. Leave a rate blank to keep it as it is." : "Pick the items that need a new image."}</p>
            <ItemPicker picked={picked} setPicked={setPicked} />
            {mode === "rates" && [{ key: "rate", label: "Rate" }, { key: "reseller", label: "Reseller Rate" }].map(({ key, label }) => (
              <div key={key} className="grid grid-cols-1 gap-2 sm:grid-cols-[9rem_1fr_10rem] sm:items-center">
                <span className="font-medium text-foreground">{label}</span>
                <select aria-label={`${label} change type`} value={form[key].mode} onChange={(e) => setForm({ ...form, [key]: { ...form[key], mode: e.target.value } })} className={inputClass}>
                  {MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                </select>
                <input
                  aria-label={`${label} value`}
                  type="number"
                  step="0.01"
                  min={form[key].mode === "set" ? "0" : undefined}
                  placeholder={form[key].mode === "pct" ? "e.g. 5 or -5" : form[key].mode === "amt" ? "e.g. 10 or -10" : "New rate"}
                  value={form[key].value}
                  onChange={(e) => setForm({ ...form, [key]: { ...form[key], value: e.target.value } })}
                  className={inputClass}
                />
              </div>
            ))}
          </div>
        )}

        {step === "preview" && (
          <div className="space-y-3 text-sm">
            <ul className="grid grid-cols-3 gap-2">
              <li className="rounded-md border bg-card px-3 py-2"><span className="block text-lg font-semibold">{rows.length}</span>selected</li>
              <li className="rounded-md border bg-card px-3 py-2"><span className="block text-lg font-semibold">{changedRows.length}</span>will change</li>
              <li className={`rounded-md border px-3 py-2 ${errorRows.length ? "border-destructive/40 bg-destructive/5 text-destructive" : "bg-card"}`}><span className="block text-lg font-semibold">{errorRows.length}</span>with problems</li>
            </ul>
            {errorRows.length > 0 && <p className="text-destructive">Fix the highlighted rows (go Back and change the values, or deselect those items) before updating.</p>}
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full text-left text-xs">
                <thead className="bg-secondary text-brand-800">
                  <tr><th className="px-3 py-2">Item</th><th className="px-3 py-2 text-right">Rate</th><th className="px-3 py-2 text-right">Reseller Rate</th></tr>
                </thead>
                <tbody className="divide-y">
                  {preview.map((r) => {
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
            <p className="text-muted-foreground">All changes are saved together; if anything fails, no item is changed. Your name and the time (IST) are recorded.</p>
          </div>
        )}

        {step === "images" && (
          <div className="space-y-3 text-sm">
            <p className="text-muted-foreground">JPG, PNG or WebP, up to 2 MB each. Images are compressed before upload. Items without a new image are left as they are.</p>
            <ul className="divide-y rounded-md border bg-card">
              {rows.map((r) => {
                const f = files[r.uuid];
                return (
                  <li key={r.uuid} className="flex flex-wrap items-center gap-3 px-3 py-2">
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted/40 text-[10px] text-muted-foreground">
                      {r.img ? <img src={r.img} alt="Current" className="h-full w-full object-contain" /> : "No image"}
                    </div>
                    <div className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{r.item_name}</span>
                      {r.item_code && <span className="font-mono text-xs text-muted-foreground">{r.item_code}</span>}
                      {fileErr[r.uuid] && <span className="block text-xs text-destructive">{fileErr[r.uuid]}</span>}
                    </div>
                    {f && (
                      <>
                        <span aria-hidden="true" className="text-muted-foreground">&rarr;</span>
                        <img src={f.preview} alt={`New image for ${r.item_name}`} className="h-12 w-12 shrink-0 rounded-md border object-contain" />
                        <button type="button" onClick={() => setFile(r.uuid, null)} aria-label={`Remove new image of ${r.item_name}`} className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"><X size={14} aria-hidden="true" /></button>
                      </>
                    )}
                    <label className="inline-flex h-8 cursor-pointer items-center rounded-md border border-input bg-card px-3 text-xs font-medium hover:bg-accent focus-within:ring-2 focus-within:ring-primary">
                      {f ? "Change" : "Choose image"}
                      <input type="file" accept={IMAGE_TYPES.join(",")} className="sr-only" onChange={(e) => { setFile(r.uuid, e.target.files?.[0]); e.target.value = ""; }} />
                    </label>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </ModalForm>
    </>
  );
}
