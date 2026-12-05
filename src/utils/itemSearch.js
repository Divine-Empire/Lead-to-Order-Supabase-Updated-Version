// Server-side item search (Database/48_item_refactor_batch1.sql).
//
// Never loads the whole catalog: every dropdown asks the DB for at most
// `limit` commons through the lto_search_items RPC.
//   query ""  -> the most-used commons (by quotation usage)
//   query "x" -> commons with an item whose name + code contains every word
// Each returned row is ONE item (basic / lite_series / ut_series) with its
// common's details, so a dropdown can group rows by common_uuid.
//
// Results are cached for a short while so re-opening a dropdown or going
// back to an earlier query does not hit the DB again.
import supabase from "./supabase";

const CACHE_TTL_MS = 2 * 60 * 1000;
const cache = new Map(); // key -> { at, rows }

export const ITEM_TYPE_LABEL = { basic: "Basic", lite_series: "Lite", ut_series: "UT" };

/**
 * @param {string} query
 * @param {{ limit?: number, type?: "basic"|"lite_series"|"ut_series"|null }} opts
 * @returns {Promise<Array<object>>} item rows (see lto_search_items)
 */
export async function searchItems(query, { limit = 50, type = null } = {}) {
  const q = String(query || "").trim();
  const key = `${q.toUpperCase()}|${limit}|${type || ""}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.rows;

  const { data, error } = await supabase.rpc("lto_search_items", { p_q: q, p_limit: limit, p_type: type });
  if (error) throw error;
  const rows = data || [];
  cache.set(key, { at: Date.now(), rows });
  if (cache.size > 200) cache.delete(cache.keys().next().value);
  return rows;
}

/** Rows -> [{ common_uuid, common_item_name, items: [...] }] keeping the RPC order. */
export function groupByCommon(rows) {
  const groups = [];
  const byId = new Map();
  for (const r of rows || []) {
    let g = byId.get(r.common_uuid);
    if (!g) {
      g = { common_uuid: r.common_uuid, common_item_name: r.common_item_name, items: [] };
      byId.set(r.common_uuid, g);
      groups.push(g);
    }
    g.items.push(r);
  }
  return groups;
}

/**
 * Item details for a list of exact item names (auto-fill from a lead / enquiry).
 * Returns Map(lower-cased trimmed name -> item row with gst_percent from its common).
 */
export async function fetchItemsByNames(names) {
  const wanted = [...new Set((names || []).map((n) => String(n || "").trim()).filter(Boolean))];
  const out = new Map();
  if (!wanted.length) return out;
  const variants = [...new Set(wanted.flatMap((n) => [n, n.toUpperCase()]))];
  for (let i = 0; i < variants.length; i += 100) {
    const { data, error } = await supabase
      .from("lto_items")
      .select("uuid, item_name, item_code, type, unit, rate, reseller_rate, technical_specs, lto_item_commons(gst_percent, unit)")
      .in("item_name", variants.slice(i, i + 100));
    if (error) throw error;
    for (const r of data || []) {
      const common = r.lto_item_commons || {};
      out.set(r.item_name.trim().toLowerCase(), {
        ...r,
        unit: r.unit || common.unit || null,
        gst_percent: common.gst_percent ?? 18,
      });
    }
  }
  return out;
}

const ITEM_COLS =
  "uuid, item_name, item_code, type, unit, rate, reseller_rate, technical_specs, remarks, img, video, common_uuid, lto_item_commons(common_item_name, gst_percent, unit)";

const shapeItem = (r) => {
  const common = r.lto_item_commons || {};
  return {
    ...r,
    lto_item_commons: undefined,
    unit: r.unit || common.unit || null,
    common_item_name: common.common_item_name || r.item_name,
    gst_percent: common.gst_percent ?? 18,
  };
};

const toGroup = (rows) => ({
  common_uuid: rows[0]?.common_uuid || null,
  common_item_name: rows[0]?.common_item_name || "",
  gst_percent: rows[0]?.gst_percent ?? 18,
  items: rows,
});

/** Every item (Basic / Lite / UT) of one common: { common_uuid, common_item_name, gst_percent, items }. */
export async function fetchCommonGroup(commonUuid) {
  if (!commonUuid) return null;
  const { data, error } = await supabase.from("lto_items").select(ITEM_COLS).eq("common_uuid", commonUuid).order("item_name");
  if (error) throw error;
  const rows = (data || []).map(shapeItem);
  return rows.length ? toGroup(rows) : null;
}

/**
 * Common groups for a list of item names (lead / enquiry auto-fill): each name
 * is matched exactly to an item, then that item's whole common is loaded.
 * Returns Map(lower-cased trimmed name -> group). Two queries in total.
 */
export async function fetchCommonGroupsByNames(names) {
  const wanted = [...new Set((names || []).map((n) => String(n || "").trim()).filter(Boolean))];
  const out = new Map();
  if (!wanted.length) return out;
  const variants = [...new Set(wanted.flatMap((n) => [n, n.toUpperCase()]))];
  const commonByName = new Map();
  for (let i = 0; i < variants.length; i += 100) {
    const { data, error } = await supabase.from("lto_items").select("item_name, common_uuid").in("item_name", variants.slice(i, i + 100));
    if (error) throw error;
    for (const r of data || []) if (r.common_uuid) commonByName.set(r.item_name.trim().toLowerCase(), r.common_uuid);
  }
  const commonIds = [...new Set(commonByName.values())];
  const rowsByCommon = new Map();
  for (let i = 0; i < commonIds.length; i += 100) {
    const { data, error } = await supabase.from("lto_items").select(ITEM_COLS).in("common_uuid", commonIds.slice(i, i + 100)).order("item_name");
    if (error) throw error;
    for (const r of data || []) {
      const list = rowsByCommon.get(r.common_uuid) || [];
      list.push(shapeItem(r));
      rowsByCommon.set(r.common_uuid, list);
    }
  }
  for (const [name, cu] of commonByName) {
    const rows = rowsByCommon.get(cu);
    if (rows?.length) out.set(name, toGroup(rows));
  }
  return out;
}

/**
 * Lite / UT items of a common group. A common with no Lite item but a Basic
 * one offers the Basic item in the Lite section; UT stays empty without a UT item.
 */
export function pickSeriesVariants(group) {
  const items = group?.items || [];
  const lite = items.find((i) => i.type === "lite_series") || items.find((i) => i.type === "basic") || null;
  const ultra = items.find((i) => i.type === "ut_series") || null;
  return { lite, ultra };
}

/** Rate for a quotation line: reseller rate for a RESELLER lead (falls back to rate). */
export function rateForNob(item, nob) {
  const isReseller = String(nob || "").toUpperCase() === "RESELLER";
  const rate = Number(item?.rate) || 0;
  const reseller = Number(item?.reseller_rate) || 0;
  return isReseller ? reseller || rate : rate;
}
