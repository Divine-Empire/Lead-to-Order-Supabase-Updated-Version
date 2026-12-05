import { useState, useEffect, useContext, useRef } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import { ArrowLeft, Save, ImagePlus, X, ExternalLink, Loader2 } from "lucide-react";
import { AuthContext } from "../../App";
import useConfirmDialog from "../../components/useConfirmDialog";
import SearchableDropdown from "../../components/SearchableDropdown";
import {
  ITEM_TYPES,
  ITEM_TYPE_LABEL,
  ITEM_UNITS,
  IMAGE_TYPES,
  fetchItemDetail,
  fetchItemCategories,
  clearItemCategoryCache,
  saveItemV2,
  uploadItemImage,
  removeItemImages,
  validateImageFile,
  itemErrorMessage,
  isHttpUrl,
} from "../../utils/itemCatalog";

// Master > Items > one item (/master/items/:id, admin only).
// Every item (Basic / Lite / UT) is its own row in lto_items with its own rate,
// specs, remarks, image and video. Category / GST / HSN belong to the item's
// common (lto_item_commons) and are shared with its sibling items.
// Loads in two requests and saves in one RPC (lto_save_item_v2). A new image
// is uploaded only on Save.

const SECTION_STYLE = {
  item: { box: "border-gray-200 bg-gray-50", head: "bg-gray-100 text-gray-800 border-gray-200" },
  common: { box: "border-brand-200 bg-brand-50/40", head: "bg-brand-50 text-brand-800 border-brand-200" },
};

const EMPTY_ITEM = {
  item_name: "", item_code: "", unit: "", type: "basic", rate: "", reseller_rate: "",
  technical_specs: "", remarks: "", img: "", video: "",
};
const EMPTY_COMMON = { common_item_name: "", item_category: "", gst_percent: "18", hsn_code: "" };

const toNumberOrNull = (v) => (v === "" || v === null || v === undefined || Number.isNaN(Number(v)) ? null : Number(v));

const inputClass = "h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none";
const textareaClass = "w-full rounded-md border border-input bg-card px-3 py-2 text-sm focus:border-primary focus:outline-none resize-y";

function Field({ id, label, children, className = "" }) {
  return (
    <div className={`space-y-1.5 ${className}`}>
      <label htmlFor={id} className="block text-sm font-medium text-foreground">{label}</label>
      {children}
    </div>
  );
}

function Section({ styleKey, title, children }) {
  const s = SECTION_STYLE[styleKey];
  return (
    <section className={`rounded-lg border ${s.box} overflow-hidden`}>
      <h3 className={`px-4 py-2.5 text-sm font-semibold border-b ${s.head}`}>{title}</h3>
      <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-4">{children}</div>
    </section>
  );
}

function ImageField({ id, value, preview, onPick, onRemove, onError }) {
  const inputRef = useRef(null);
  const shown = preview || value;
  return (
    <div className="space-y-1.5">
      <span id={`${id}-label`} className="block text-sm font-medium text-foreground">Image</span>
      <div className="flex items-start gap-3">
        {shown ? (
          <div className="relative">
            <a href={value || undefined} target="_blank" rel="noreferrer" className="block">
              <img src={shown} alt="" className="h-24 w-24 rounded-md border bg-white object-contain" />
            </a>
            <button
              type="button"
              onClick={onRemove}
              className="absolute -right-2 -top-2 flex h-6 w-6 items-center justify-center rounded-full border bg-card text-destructive shadow-sm hover:bg-destructive/10"
              aria-label="Remove image"
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        ) : (
          <div className="flex h-24 w-24 items-center justify-center rounded-md border border-dashed bg-card text-xs text-muted-foreground">
            No image
          </div>
        )}
        <div className="flex flex-col gap-1">
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="inline-flex h-9 items-center gap-2 rounded-md border border-input bg-card px-3 text-sm font-medium hover:bg-accent"
            aria-describedby={`${id}-label`}
          >
            <ImagePlus size={16} aria-hidden="true" />
            {shown ? "Replace" : "Upload"}
          </button>
          <span className="text-xs text-muted-foreground">JPG, PNG or WebP, max 5 MB. Compressed before upload.</span>
        </div>
        <input
          ref={inputRef}
          id={id}
          type="file"
          accept={IMAGE_TYPES.join(",")}
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            const problem = validateImageFile(file);
            if (problem) onError(problem);
            else onPick(file);
          }}
        />
      </div>
    </div>
  );
}

export default function ItemDetails() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { showNotification, currentUser } = useContext(AuthContext) || {};
  const { askConfirm, confirmDialog } = useConfirmDialog();

  const [status, setStatus] = useState("loading"); // loading | ready | missing | error
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [meta, setMeta] = useState({ updated_at: null, updated_by: null });
  const [item, setItem] = useState(EMPTY_ITEM);
  const [common, setCommon] = useState(EMPTY_COMMON);
  const [hasCommon, setHasCommon] = useState(false);
  const [siblings, setSiblings] = useState([]);
  const [image, setImage] = useState({ file: null, preview: "" });
  const [categoryOptions, setCategoryOptions] = useState([]);

  // Category dropdown: distinct categories already in use (cached, see itemCatalog.js).
  useEffect(() => {
    fetchItemCategories()
      .then(setCategoryOptions)
      .catch((err) => console.error("Could not load categories:", err));
  }, []);
  const savedImage = useRef(""); // image URL currently stored in the DB

  const load = async () => {
    setStatus("loading");
    try {
      const result = await fetchItemDetail(id);
      if (!result) { setStatus("missing"); return; }
      const { item: it, common: c, siblings: sib } = result;
      setItem({
        item_name: it.item_name || "",
        item_code: it.item_code || "",
        unit: it.unit || "",
        type: it.type || "basic",
        rate: it.rate ?? "",
        reseller_rate: it.reseller_rate ?? "",
        technical_specs: it.technical_specs || "",
        remarks: it.remarks || "",
        img: it.img || "",
        video: it.video || "",
      });
      setCommon({
        common_item_name: c?.common_item_name || "",
        item_category: c?.item_category || "",
        gst_percent: c?.gst_percent ?? "18",
        hsn_code: c?.hsn_code || "",
      });
      setHasCommon(Boolean(c));
      setSiblings(sib || []);
      savedImage.current = it.img || "";
      setImage((prev) => {
        if (prev.preview) URL.revokeObjectURL(prev.preview);
        return { file: null, preview: "" };
      });
      setMeta({ updated_at: it.updated_at, updated_by: it.updated_by });
      setDirty(false);
      setStatus("ready");
    } catch (err) {
      console.error("Error loading item:", err);
      setStatus("error");
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // Release the object URL used for the local image preview.
  useEffect(() => () => {
    if (image.preview) URL.revokeObjectURL(image.preview);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setItemField = (field, value) => {
    setItem((prev) => ({ ...prev, [field]: value }));
    setDirty(true);
  };
  const setCommonField = (field, value) => {
    setCommon((prev) => ({ ...prev, [field]: value }));
    setDirty(true);
  };

  const pickImage = (file) => {
    setImage((prev) => {
      if (prev.preview) URL.revokeObjectURL(prev.preview);
      return { file, preview: URL.createObjectURL(file) };
    });
    setDirty(true);
  };

  const removeImage = () => {
    setImage((prev) => {
      if (prev.preview) URL.revokeObjectURL(prev.preview);
      return { file: null, preview: "" };
    });
    setItem((prev) => ({ ...prev, img: "" }));
    setDirty(true);
  };

  const goBack = () => {
    if (!dirty) { navigate("/master/items"); return; }
    askConfirm(
      { title: "Discard changes?", message: "You have unsaved changes on this item.", confirmText: "Discard" },
      () => navigate("/master/items")
    );
  };

  const handleSave = async (e) => {
    e.preventDefault();
    const name = item.item_name.trim();
    if (!name) {
      showNotification?.("Item Name is required", "error");
      return;
    }
    if (item.video.trim() && !isHttpUrl(item.video)) {
      showNotification?.("Video must be a full link starting with http(s)://", "error");
      return;
    }
    const gst = toNumberOrNull(common.gst_percent);
    if (gst === null || gst < 0 || gst > 100) {
      showNotification?.("GST % must be a number between 0 and 100", "error");
      return;
    }

    setSaving(true);
    const updatedBy = currentUser?.fullName || currentUser?.username || null;
    let uploaded = null;
    try {
      let img = item.img || null;
      if (image.file) {
        uploaded = await uploadItemImage(id, item.type, image.file);
        img = uploaded;
      }

      await saveItemV2({
        uuid: id,
        updatedBy,
        item: {
          item_name: name,
          unit: item.unit,
          type: item.type,
          rate: toNumberOrNull(item.rate),
          reseller_rate: toNumberOrNull(item.reseller_rate),
          technical_specs: item.technical_specs,
          remarks: item.remarks,
          img,
          video: item.video.trim() || null,
        },
        common: { item_category: common.item_category, gst_percent: gst, hsn_code: common.hsn_code },
      });

      clearItemCategoryCache(); // pick up categories added elsewhere (e.g. a CSV import)

      // Saved: the old image, if it was replaced or removed, can go.
      if (savedImage.current && savedImage.current !== img) removeItemImages([savedImage.current]);

      showNotification?.("Item saved", "success");
      await load();
    } catch (err) {
      console.error("Error saving item:", err);
      if (uploaded) removeItemImages([uploaded]); // don't leave an orphaned upload behind
      showNotification?.("Failed to save item: " + itemErrorMessage(err), "error");
    } finally {
      setSaving(false);
    }
  };

  if (status === "loading") {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground" role="status">
        <Loader2 size={18} className="animate-spin" aria-hidden="true" /> Loading item...
      </div>
    );
  }

  if (status !== "ready") {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
        <p>{status === "missing" ? "This item doesn't exist (it may have been deleted)." : "Couldn't load this item."}</p>
        <div className="flex gap-2">
          {status === "error" && (
            <button type="button" onClick={load} className="h-9 rounded-md border border-input bg-card px-3 font-medium hover:bg-accent">
              Try again
            </button>
          )}
          <button type="button" onClick={() => navigate("/master/items")} className="h-9 rounded-md bg-primary px-3 font-medium text-primary-foreground hover:bg-primary/90">
            Back to Items
          </button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSave} className="flex flex-1 flex-col min-h-0 gap-4 animate-in fade-in slide-in-from-right-4 duration-200">
      <div className="flex flex-wrap items-center gap-3 shrink-0">
        <button
          type="button"
          onClick={goBack}
          className="flex h-9 w-9 items-center justify-center rounded-md border border-input bg-card text-muted-foreground hover:bg-accent hover:text-foreground"
          aria-label="Back to Items"
          title="Back to Items"
        >
          <ArrowLeft size={16} aria-hidden="true" />
        </button>
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold text-foreground break-words">{item.item_name || "Item"}</h2>
          {meta.updated_at && (
            <p className="text-xs text-muted-foreground">
              Last updated {new Date(meta.updated_at).toLocaleString("en-IN")}
              {meta.updated_by ? ` by ${meta.updated_by}` : ""}
            </p>
          )}
        </div>
        <button
          type="submit"
          disabled={saving || !dirty}
          className="inline-flex h-9 items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {saving ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Save size={16} aria-hidden="true" />}
          {saving ? "Saving..." : "Save changes"}
        </button>
      </div>

      <div className="flex flex-col gap-4 overflow-y-auto pb-4">
        <Section styleKey="item" title="Item Details">
          <Field id="item-name" label="Item Name *" className="md:col-span-2">
            <input id="item-name" required value={item.item_name} onChange={(e) => setItemField("item_name", e.target.value)} className={inputClass} />
          </Field>
          <Field id="item-code" label="Item Code">
            <input
              id="item-code"
              readOnly
              value={item.item_code || "Pending (assigned by Purchase)"}
              className={`${inputClass} bg-muted text-muted-foreground cursor-not-allowed`}
              title="Item Code is assigned by Purchase (PFMS) once this item is used on a purchase indent — it can't be typed here."
            />
          </Field>
          <Field id="item-type" label="Type">
            <select id="item-type" value={item.type} onChange={(e) => setItemField("type", e.target.value)} className={inputClass}>
              {ITEM_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </Field>
          <Field id="item-unit" label="Unit">
            <select id="item-unit" value={item.unit} onChange={(e) => setItemField("unit", e.target.value)} className={inputClass}>
              <option value="">Select unit</option>
              {(item.unit && !ITEM_UNITS.includes(item.unit) ? [item.unit, ...ITEM_UNITS] : ITEM_UNITS).map((u) => (
                <option key={u} value={u}>{u}</option>
              ))}
            </select>
          </Field>
          <Field id="item-rate" label="Rate (₹)">
            <input id="item-rate" type="number" min="0" step="0.01" value={item.rate} onChange={(e) => setItemField("rate", e.target.value)} className={inputClass} />
          </Field>
          <Field id="item-reseller" label="Reseller Rate (₹)">
            <input id="item-reseller" type="number" min="0" step="0.01" value={item.reseller_rate} onChange={(e) => setItemField("reseller_rate", e.target.value)} className={inputClass} />
          </Field>
          <Field id="item-video" label="Video link">
            <div className="flex gap-2">
              <input
                id="item-video"
                type="url"
                placeholder="https://..."
                value={item.video}
                onChange={(e) => setItemField("video", e.target.value)}
                className={inputClass}
              />
              {isHttpUrl(item.video) && (
                <a
                  href={item.video.trim()}
                  target="_blank"
                  rel="noreferrer"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-input bg-card text-primary hover:bg-accent"
                  aria-label="Open video link"
                  title="Open video link"
                >
                  <ExternalLink size={16} aria-hidden="true" />
                </a>
              )}
            </div>
          </Field>
          <Field id="item-specs" label="Technical Specs" className="md:col-span-2">
            <textarea id="item-specs" rows={4} value={item.technical_specs} onChange={(e) => setItemField("technical_specs", e.target.value)} className={textareaClass} />
          </Field>
          <Field id="item-remarks" label="Remarks">
            <textarea id="item-remarks" rows={3} value={item.remarks} onChange={(e) => setItemField("remarks", e.target.value)} className={textareaClass} />
          </Field>
          <ImageField
            id="item-image"
            value={item.img}
            preview={image.preview}
            onPick={pickImage}
            onRemove={removeImage}
            onError={(msg) => showNotification?.(msg, "error")}
          />
        </Section>

        {hasCommon && (
          <Section styleKey="common" title={`Common Item: ${common.common_item_name}`}>
            <p className="md:col-span-2 text-xs text-muted-foreground">
              Category, GST % and HSN are shared by every item of this common item
              {siblings.length > 0 ? ` (this one and ${siblings.length} more)` : ""}. GST % is prefilled on quotations.
            </p>
            <Field id="common-category" label="Category">
              <SearchableDropdown
                options={
                  common.item_category && !categoryOptions.some((o) => o.value === common.item_category)
                    ? [{ value: common.item_category, label: common.item_category }, ...categoryOptions]
                    : categoryOptions
                }
                value={common.item_category}
                onChange={(v) => setCommonField("item_category", v || "")}
                placeholder="Select category"
              />
            </Field>
            <Field id="common-gst" label="GST %">
              <input id="common-gst" type="number" min="0" max="100" step="0.01" value={common.gst_percent} onChange={(e) => setCommonField("gst_percent", e.target.value)} className={inputClass} />
            </Field>
            <Field id="common-hsn" label="HSN Code">
              <input id="common-hsn" value={common.hsn_code} onChange={(e) => setCommonField("hsn_code", e.target.value)} className={inputClass} />
            </Field>
            {siblings.length > 0 && (
              <div className="md:col-span-2 space-y-1.5">
                <span className="block text-sm font-medium text-foreground">Other items of this common item</span>
                <ul className="divide-y rounded-md border bg-card text-sm">
                  {siblings.map((sib) => (
                    <li key={sib.uuid}>
                      <Link to={`/master/items/${sib.uuid}`} className="flex items-center gap-2 px-3 py-2 hover:bg-accent">
                        <span className="flex-1 break-words">{sib.item_name}</span>
                        <span className="font-mono text-xs text-muted-foreground">{sib.item_code || "No code"}</span>
                        <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold text-primary">{ITEM_TYPE_LABEL[sib.type] || sib.type}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </Section>
        )}
      </div>
      {confirmDialog}
    </form>
  );
}
