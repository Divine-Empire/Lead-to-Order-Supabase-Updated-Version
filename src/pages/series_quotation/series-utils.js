// Shared model + maths for the two-series (Lite Plus / Ultra Tough) quotation.
//
// A normal row is ONE common item (lto_item_commons, e.g. "CUBE MOULD-150MM")
// with one common `qty` and a `series: { lite, ultra }` pair. Each series block
// is its OWN item from lto_items (own name + code, e.g. "... LITE" / "... UT")
// with its own spec / rate / discounts / amount / remarks / image / video.
// Both series are quoted (no "chosen" series any more): the quotation shows a
// separate total for each series, and both are saved (two rows per item).
//
// The flat fields the rest of the app reads (`amount`, `flatDiscount`) follow
// the Lite block (or the UT block when the item has no Lite offer); they only
// feed the single grand_total stored on lto_make_quotations.
// Freight and Packaging & Forwarding stay "simple" items (no series): they use
// the flat qty / rate / discount / amount fields and count in both totals.
import { pickSeriesVariants, rateForNob } from "../../utils/itemSearch";

export const SERIES = [
  { key: "lite", title: "LITE PLUS SERIES", note: "Max 10% Discount", warranty: "6 months warranty", maxDiscount: 10, type: "lite_series" },
  { key: "ultra", title: "ULTRA TOUGH SERIES", note: "", warranty: "1 Year warranty", maxDiscount: null, type: "ut_series" },
];

export const SERIES_TYPE = { lite: "lite_series", ultra: "ut_series" };

export const emptySeries = () => ({
  itemUuid: "", // lto_items.uuid of this series' item
  code: "", // that item's code
  name: "", // that item's name
  spec: "",
  remarks: "",
  image: "", // image link (item master)
  video: "", // video link (item master)
  rate: 0,
  discount: 0,
  flatDiscount: 0,
  amount: 0,
});

const num = (v) => Number(v) || 0;

// qty is the item's common quantity.
export const calcSeriesAmount = (qty, s) => {
  const base = num(qty) * num(s.rate);
  const afterPercent = base * (1 - num(s.discount) / 100);
  return Math.max(0, afterPercent - num(s.flatDiscount));
};

export const isFreightItem = (item) => Boolean(item?.isFreight) || item?.name === "Freight";
export const isPackagingItem = (item) =>
  (item?.name || "").trim().toUpperCase() === "PACKAGING AND FORWARDING";
export const isSimpleItem = (item) => isFreightItem(item) || isPackagingItem(item);

// A series block "is offered" when it has an item or a rate.
export const hasSeries = (block) => Boolean(block && (block.name || num(block.rate) > 0));

export const getSeries = (item, key) => {
  if (item?.series?.[key]) {
    const block = { ...emptySeries(), ...item.series[key] };
    block.amount = calcSeriesAmount(item.qty, block);
    return block;
  }
  return emptySeries();
};

// ---- Comparison / Finalization (revision) -------------------------------------
// "comparison" (default): both series of every item are shown and totalled per
// series. "finalization": the user ticks, per item and per series, what the client
// finalised (item.pick = { lite, ultra }). Only ticked series are shown, saved and
// totalled (one combined grand total); an item with nothing ticked is dropped.
export const MODE_COMPARISON = "comparison";
export const MODE_FINALIZATION = "finalization";
export const isFinalization = (mode) => mode === MODE_FINALIZATION;

export const isPicked = (item, key) => Boolean(item?.pick?.[key]);

// Rows that take part in the quotation for this mode (Freight / Packaging always do).
export const visibleItems = (items, mode) =>
  isFinalization(mode)
    ? (items || []).filter((i) => isSimpleItem(i) || SERIES.some(({ key }) => isPicked(i, key) && hasSeries(getSeries(i, key))))
    : items || [];

// Tick / untick one series of one item.
export const setPick = (item, key, value) => ({
  ...item,
  pick: { lite: isPicked(item, "lite"), ultra: isPicked(item, "ultra"), [key]: Boolean(value) },
});

// Writes the derived flat fields (simple items are returned untouched).
export const withDerived = (item) => {
  if (isSimpleItem(item)) return item;
  const lite = getSeries(item, "lite");
  const ultra = getSeries(item, "ultra");
  const primary = hasSeries(lite) ? lite : ultra;
  return {
    ...item,
    series: { lite, ultra },
    amount: num(primary.amount),
    flatDiscount: num(primary.flatDiscount),
  };
};

export const updateSeriesField = (item, key, field, value) => {
  const other = key === "lite" ? "ultra" : "lite";
  const next = { ...getSeries(item, key), [field]: value };
  if (["rate", "discount", "flatDiscount"].includes(field)) next.amount = calcSeriesAmount(item.qty, next);
  return withDerived({ ...item, series: { [key]: next, [other]: getSeries(item, other) } });
};

// Common qty changed: both series amounts follow it.
export const updateItemQty = (item, qty) => withDerived({ ...item, qty });

// One series block from an lto_items row (see utils/itemSearch.js).
const blockFromItem = (it, qty, nob) => {
  if (!it) return emptySeries();
  const block = {
    ...emptySeries(),
    itemUuid: it.uuid || "",
    code: it.item_code || "",
    name: it.item_name || "",
    spec: it.technical_specs || "",
    remarks: it.remarks || "",
    image: it.img || "",
    video: it.video || "",
    rate: rateForNob(it, nob),
  };
  block.amount = calcSeriesAmount(qty, block);
  return block;
};

// Fill a row from a common group ({ common_item_name, gst_percent, items }).
// Lite = the Lite item (or the Basic item when there is no Lite); UT = the UT
// item (empty when there is none). Rate = reseller rate for a RESELLER lead.
export const applyCommonGroupToRow = (row, group, { qty, nob } = {}) => {
  const nextQty = qty ?? (num(row.qty) > 0 ? row.qty : 1);
  const { lite, ultra } = pickSeriesVariants(group);
  return withDerived({
    ...row,
    name: group.common_item_name || lite?.item_name || ultra?.item_name || row.name,
    code: "",
    commonUuid: group.common_uuid || null,
    gst: group.gst_percent ?? row.gst ?? 18,
    units: lite?.unit || ultra?.unit || row.units || "Nos",
    qty: nextQty,
    series: { lite: blockFromItem(lite, nextQty, nob), ultra: blockFromItem(ultra, nextQty, nob) },
  });
};

export const newSeriesItem = (id) => ({
  id,
  code: "",
  name: "",
  description: "",
  gst: 18,
  units: "Nos",
  qty: 1,
  rate: 0,
  discount: 0,
  flatDiscount: 0,
  amount: 0,
  series: { lite: emptySeries(), ultra: emptySeries() },
});

// Carry the user's discount / flat discount from an existing row onto a freshly
// built one (same item re-filled), recomputing the amounts.
export const mergeSeriesSettings = (row, existing) => {
  if (!existing?.series || isSimpleItem(row)) return row;
  const merged = {};
  SERIES.forEach(({ key }) => {
    const prev = existing.series[key] || {};
    const block = { ...getSeries(row, key) };
    block.discount = num(prev.discount);
    block.flatDiscount = num(prev.flatDiscount);
    block.amount = calcSeriesAmount(row.qty, block);
    merged[key] = block;
  });
  return withDerived({ ...row, series: merged });
};

// A row for an item name coming from a lead / enquiry, filled from its common
// group when the name is in the item master; otherwise a manual row.
export const buildRowFromName = ({ id, name, qty, group, nob }) => {
  const base = { ...newSeriesItem(id), name, qty: qty || 1 };
  if (group) return applyCommonGroupToRow(base, group, { qty: qty || 1, nob });
  return withDerived(base);
};

// ---- Save / load ------------------------------------------------------------
// lto_make_quotation_items rows for one quotation item. A normal item gives one
// row per offered series (Lite, UT) with that series' own item name / code,
// linked by series_group so a revision can put them back on one row.
export const toItemRows = (it, groupNo, mode = MODE_COMPARISON) => {
  if (isSimpleItem(it)) {
    return [{
      item_code: it.code || null, item_name: it.name || "Item", technical_specs: it.description || null,
      remarks: null, type: "basic", quantity: num(it.qty), unit: it.units || "Nos",
      rate: num(it.rate), gst_percent: num(it.gst), discount: num(it.discount),
      flat_discount: num(it.flatDiscount), amount: num(it.amount), is_freight: Boolean(it.isFreight),
      series_group: null,
    }];
  }
  return SERIES.map(({ key, type }) => {
    const s = getSeries(it, key);
    if (!hasSeries(s)) return null;
    if (isFinalization(mode) && !isPicked(it, key)) return null; // unticked = not saved
    return {
      item_code: s.code || it.code || null, item_name: s.name || it.name || "Item", technical_specs: s.spec || null,
      remarks: s.remarks || null, type, quantity: num(it.qty), unit: it.units || "Nos",
      rate: num(s.rate), gst_percent: num(it.gst), discount: num(s.discount),
      flat_discount: num(s.flatDiscount), amount: num(s.amount), is_freight: false,
      series_group: groupNo,
    };
  }).filter(Boolean);
};

// Loaded quotation items (utils/quotationDataLoader.js, one per saved row) ->
// form rows: rows sharing a series_group become one item with both series;
// a row without a group (older quotations) is its own item.
export const mergeSavedSeriesRows = (loaded) => {
  const out = [];
  const byGroup = new Map();
  (loaded || []).forEach((r) => {
    if (isSimpleItem(r)) { out.push(r); return; }
    const key = r.seriesType === "ut_series" ? "ultra" : "lite";
    const block = {
      ...emptySeries(),
      code: r.code || "", name: r.name || "", spec: r.description || "", remarks: r.remarks || "",
      rate: num(r.rate), discount: num(r.discount), flatDiscount: num(r.flatDiscount),
    };
    const grouped = r.seriesGroup !== null && r.seriesGroup !== undefined;
    let row = grouped ? byGroup.get(r.seriesGroup) : null;
    if (!row) {
      row = { ...newSeriesItem(r.id), name: r.name, qty: r.qty, units: r.units, gst: r.gst };
      out.push(row);
      if (grouped) byGroup.set(r.seriesGroup, row);
    }
    row.series = { ...row.series, [key]: block };
  });
  return out.map((r, i) => (isSimpleItem(r) ? { ...r, id: i + 1 } : withDerived({ ...r, id: i + 1 })));
};

// ---- Per-series summary -----------------------------------------------------
// Amount / tax / grand total of one series over every item (an item with no
// offer in this series adds 0). Freight and Packaging apply in both. Amounts
// already have each item's % and flat discount taken off, so the flat discount
// is shown for information and is NOT deducted a second time.
export const computeSeriesSummary = (items, key, { isIGST = false, specialDiscount = 0 } = {}) => {
  let subtotal = 0;
  let flat = 0;
  let cgst = 0;
  let sgst = 0;
  let igst = 0;
  (items || []).forEach((item) => {
    const simple = isSimpleItem(item);
    // key "final" (finalization mode) = every ticked series of every item.
    const keys = key === "final" ? SERIES.map((x) => x.key).filter((k) => isPicked(item, k)) : [key];
    const amount = simple ? num(item.amount) : keys.reduce((sum, k) => sum + num(getSeries(item, k).amount), 0);
    subtotal += amount;
    flat += simple ? num(item.flatDiscount) : keys.reduce((sum, k) => sum + num(getSeries(item, k).flatDiscount), 0);
    const rate = num(item.gst);
    if (amount <= 0 || rate <= 0) return;
    if (isIGST) igst += (amount * rate) / 100;
    else {
      cgst += (amount * (rate / 2)) / 100;
      sgst += (amount * (rate / 2)) / 100;
    }
  });
  const round = (v) => Math.round(v * 100) / 100;
  subtotal = round(subtotal);
  cgst = round(cgst);
  sgst = round(sgst);
  igst = round(igst);
  const special = num(specialDiscount);
  const taxTotal = round(cgst + sgst + igst);
  return {
    subtotal,
    flat: round(flat),
    cgst,
    sgst,
    igst,
    taxTotal,
    special,
    grand: Math.max(0, round(subtotal + taxTotal - special)),
  };
};

// Footer rows (label + value for one series' summary), honouring the
// Hide/Show toggles. Used by the form table, the preview and the PDF.
export const summaryRows = (summary, isIGST, hidden = {}) => {
  const rows = [];
  if (!hidden.hideSubtotal) rows.push({ id: "subtotal", label: "Amount Total", value: summary.subtotal });
  if (!hidden.hideTotalFlatDisc && summary.flat > 0) {
    rows.push({ id: "flat", label: "Flat Discount (already deducted)", value: summary.flat });
  }
  if (isIGST) {
    if (!hidden.hideIGST) rows.push({ id: "igst", label: "IGST", value: summary.igst });
  } else {
    if (!hidden.hideCGST) rows.push({ id: "cgst", label: "CGST", value: summary.cgst });
    if (!hidden.hideSGST) rows.push({ id: "sgst", label: "SGST", value: summary.sgst });
  }
  if (!hidden.hideSpecialDiscount && summary.special > 0) {
    rows.push({ id: "special", label: "Special Discount", value: -summary.special });
  }
  if (!hidden.hideGrandTotal) rows.push({ id: "grand", label: "Grand Total", value: summary.grand, bold: true });
  return rows;
};
