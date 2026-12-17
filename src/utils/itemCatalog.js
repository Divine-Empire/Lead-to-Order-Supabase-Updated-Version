// Item master data access, shared by Master > Items and the item detail page.
//
//   lto_item_commons -- one row per common item name: item_category, gst_percent, hsn_code, ...
//   lto_items        -- one row per item (Basic / Lite / UT): name, code, type, unit, rate,
//                       reseller_rate, technical_specs, remarks, img, video, common_uuid
// (Database/48_item_refactor_batch1.sql, 50_item_refactor_batch5.sql)
//
// Writes go through RPCs so each user action is a single round trip:
//   lto_add_item       (Add Item modal; rejects a duplicate item code)
//   lto_save_item_v2   (detail page Save; the item + its common's category / GST / HSN)
// Item search for quotations lives in utils/itemSearch.js.
import supabase from "./supabase";
import { compressImageFile } from "./imageCompression";

export const ITEM_TYPES = [
  { value: "basic", label: "Basic" },
  { value: "lite_series", label: "Lite" },
  { value: "ut_series", label: "UT" },
];
export const ITEM_TYPE_LABEL = Object.fromEntries(ITEM_TYPES.map((t) => [t.value, t.label]));

export const ITEM_UNITS = ["Nos", "Kg", "Roll", "Rmt", "Ltr", "Bag", "Pair", "Set", "Mtr", "sqmtr", "Box", "Pc"];

export const ITEM_MEDIA_BUCKET = "lto-items-master";
export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
// Bulk "Update Details > Images": its own bucket (Database/75), 2 MB per image.
export const ITEM_BULK_BUCKET = "lto-items-bulk";
export const BULK_IMAGE_MAX_BYTES = 2 * 1024 * 1024;

export const isHttpUrl = (v) => /^https?:\/\/\S+$/i.test(String(v || "").trim());

// Turns an RPC error into a message for the user.
export const itemErrorMessage = (err) => {
  const msg = err?.message || String(err || "");
  const dup = msg.match(/DUPLICATE_CODE:(.*)$/);
  if (dup) return `This item code is already used by "${dup[1].trim()}".`;
  const neg = msg.match(/NEGATIVE_RATE:(.*)$/);
  if (neg) return `Rate cannot be negative ("${neg[1].trim()}").`;
  if (msg.includes("NO_CHANGES")) return "There is nothing to update.";
  if (msg.includes("ITEM_NOT_FOUND")) return "This item no longer exists. Please refresh.";
  if (err?.code === "23505" && msg.includes("item_name")) return "An item with this name already exists.";
  return msg;
};

export async function addItem({ name, code, unit, updatedBy }) {
  const { data, error } = await supabase.rpc("lto_add_item", {
    p_item_name: name,
    p_item_code: code,
    p_unit: unit,
    p_updated_by: updatedBy || null,
  });
  if (error) throw error;
  return data; // new item uuid
}

// Bulk Rate / Reseller Rate update (Database/60_item_bulk_rate_update.sql): the whole batch is one
// transaction -- if any item fails nothing is changed. Each changed item is logged (old -> new,
// user's full name, IST timestamp). changes: [{ uuid, rate?, reseller_rate? }]; returns how many changed.
export async function bulkUpdateItemRates(changes, updatedBy) {
  const { data, error } = await supabase.rpc("lto_bulk_update_item_rates", {
    p_changes: changes,
    p_updated_by: updatedBy || null,
  });
  if (error) throw error;
  return data;
}

const ITEM_DETAIL_COLS =
  "uuid, item_name, item_code, unit, type, rate, reseller_rate, technical_specs, remarks, img, video, updated_at, updated_by, common_uuid, " +
  "lto_item_commons(uuid, common_item_name, item_category, gst_percent, hsn_code)";

// One item with its common, plus the other items of that common (for links).
// Returns { item, common, siblings } or null.
export async function fetchItemDetail(uuid) {
  const { data, error } = await supabase.from("lto_items").select(ITEM_DETAIL_COLS).eq("uuid", uuid).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const { lto_item_commons: common, ...item } = data;
  let siblings = [];
  if (item.common_uuid) {
    const res = await supabase
      .from("lto_items")
      .select("uuid, item_name, item_code, type")
      .eq("common_uuid", item.common_uuid)
      .neq("uuid", uuid)
      .order("item_name");
    if (res.error) throw res.error;
    siblings = res.data || [];
  }
  return { item, common: common || null, siblings };
}

// Category dropdown values: lto_dropdown, category 'item_category' (a few dozen
// rows, Database/52_item_category_dropdown.sql), cached for 10 minutes.
// Returns [{ value, label }] by name.
const CATEGORY_TTL_MS = 10 * 60 * 1000;
let categoryCache = null; // { at, options }

export async function fetchItemCategories({ force = false } = {}) {
  if (!force && categoryCache && Date.now() - categoryCache.at < CATEGORY_TTL_MS) return categoryCache.options;
  const { data, error } = await supabase.from("lto_dropdown").select("value").eq("category", "item_category").order("value");
  if (error) throw error;
  const options = (data || []).map((r) => ({ value: r.value, label: r.value }));
  categoryCache = { at: Date.now(), options };
  return options;
}

export const clearItemCategoryCache = () => { categoryCache = null; };

export async function saveItemV2({ uuid, item, common, updatedBy }) {
  const { error } = await supabase.rpc("lto_save_item_v2", {
    p_item_uuid: uuid,
    p_item_name: item.item_name,
    p_unit: item.unit,
    p_type: item.type,
    p_rate: item.rate,
    p_reseller_rate: item.reseller_rate,
    p_technical_specs: item.technical_specs,
    p_remarks: item.remarks,
    p_img: item.img,
    p_video: item.video,
    p_item_category: common.item_category,
    p_gst_percent: common.gst_percent,
    p_hsn_code: common.hsn_code,
    p_updated_by: updatedBy || null,
  });
  if (error) throw error;
}

// ---- Images ----------------------------------------------------------------

export const validateImageFile = (file, maxBytes = IMAGE_MAX_BYTES) => {
  if (!file) return "No file selected.";
  if (!IMAGE_TYPES.includes(file.type)) return "Only JPG, PNG or WebP images are allowed.";
  if (file.size > maxBytes) return `Image must be ${maxBytes / 1024 / 1024} MB or smaller.`;
  return null;
};

// Compresses, then uploads under items/<uuid>/<type>-<timestamp>.jpg and
// returns the public URL. A new name per upload means a replaced image is
// never served stale from the CDN cache.
export async function uploadItemImage(itemUuid, type, file) {
  const compressed = await compressImageFile(file, { maxDimension: 1600, quality: 0.8 });
  const ext = compressed.type === "image/png" ? "png" : compressed.type === "image/webp" ? "webp" : "jpg";
  const path = `items/${itemUuid}/${type}-${Date.now()}.${ext}`;
  const { error } = await supabase.storage
    .from(ITEM_MEDIA_BUCKET)
    .upload(path, compressed, { contentType: compressed.type, upsert: false });
  if (error) throw error;
  return supabase.storage.from(ITEM_MEDIA_BUCKET).getPublicUrl(path).data.publicUrl;
}

// Bulk update, one item: compress, upload to the bulk bucket under items/<uuid>/, point the item at it,
// then delete the image it had before (every image is owned by one item, so that is safe).
export async function setItemImage(item, file, updatedBy) {
  const compressed = await compressImageFile(file, { maxDimension: 1600, quality: 0.8 });
  const ext = compressed.type === "image/png" ? "png" : compressed.type === "image/webp" ? "webp" : "jpg";
  const path = `items/${item.uuid}/bulk-${Date.now()}.${ext}`;
  const up = await supabase.storage.from(ITEM_BULK_BUCKET).upload(path, compressed, { contentType: compressed.type, upsert: false });
  if (up.error) throw up.error;
  const img = supabase.storage.from(ITEM_BULK_BUCKET).getPublicUrl(path).data.publicUrl;
  const { error } = await supabase.from("lto_items").update({ img, updated_at: new Date().toISOString(), updated_by: updatedBy || null }).eq("uuid", item.uuid);
  if (error) {
    await supabase.storage.from(ITEM_BULK_BUCKET).remove([path]); // don't leave an unused file behind
    throw error;
  }
  await removeItemImages([item.img]);
}

// Removes images that belong to our buckets (ignores external links).
export async function removeItemImages(urls) {
  for (const bucket of [ITEM_MEDIA_BUCKET, ITEM_BULK_BUCKET]) {
    const marker = `/storage/v1/object/public/${bucket}/`;
    const paths = (urls || [])
      .filter((u) => u && u.includes(marker))
      .map((u) => decodeURIComponent(u.split(marker)[1].split("?")[0]));
    if (paths.length === 0) continue;
    const { error } = await supabase.storage.from(bucket).remove(paths);
    if (error) console.error("Could not remove old item images:", error);
  }
}
