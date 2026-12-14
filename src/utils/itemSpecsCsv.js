// Items Master > Export / Import: one CSV row per item (Basic, Lite and UT
// items are separate rows), with its common item's details on the same row.
//
//   S.NO | Item Code | Item Name | Type | Unit | Rate | Reseller Rate |
//   Technical Spec | Remarks | Video | Common Name | Category | Purchaser | HSN Code | GST %
//
// Images are not part of the file: they are managed on the item's own page
// and an import never touches them.
//
// Import (nothing is written until the user confirms):
//   - rows are matched by Item Code (Item Name breaks ties), else by Item Name;
//   - Item Name is changed only when the row was matched by its code;
//   - item fields: a blank cell clears that value (the export is pre-filled);
//   - Common Name: links the item to that common (created if new); blank = keep;
//   - Category / Purchaser / HSN Code / GST %: written to the item's common, shared by
//     its sibling items -- rows of one common must agree; a blank Category,
//     Purchaser or HSN clears it, blank GST % keeps it;
//   - only rows that differ from the database are sent, through the
//     lto_import_items RPC (Database/51_item_import_rpc.sql).
// Columns missing from the file are left as they are.
import supabase from "./supabase";
import { fetchAllRows } from "./fetchAllRows";
import { ITEM_UNITS, ITEM_TYPES, isHttpUrl } from "./itemCatalog";

// ---- CSV text <-> rows (RFC 4180: quotes, commas and line breaks in cells) ----

const escapeCell = (v) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function parseCsv(text) {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text; // drop a BOM
  const rows = [];
  let row = [];
  let cell = "";
  let inQuotes = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { cell += '"'; i++; } else inQuotes = false;
      } else cell += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length > 0) { row.push(cell); rows.push(row); }
  return rows;
}

export function downloadCsvText(filename, csv) {
  const blob = new Blob([String.fromCharCode(0xfeff), csv], { type: "text/csv;charset=utf-8;" }); // BOM so Excel reads UTF-8
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---- Columns -------------------------------------------------------------------

const COLS = [
  { key: "code", label: "Item Code" },
  { key: "name", label: "Item Name" },
  { key: "type", label: "Type" },
  { key: "unit", label: "Unit" },
  { key: "rate", label: "Rate" },
  { key: "reseller", label: "Reseller Rate" },
  { key: "spec", label: "Technical Spec" },
  { key: "remarks", label: "Remarks" },
  { key: "video", label: "Video" },
  { key: "common", label: "Common Name" },
  { key: "category", label: "Category" },
  { key: "purchaser", label: "Purchaser" },
  { key: "hsn", label: "HSN Code" },
  { key: "gst", label: "GST %" },
];

const TYPE_LABEL = Object.fromEntries(ITEM_TYPES.map((t) => [t.value, t.label]));
const TYPE_BY_LABEL = Object.fromEntries(ITEM_TYPES.flatMap((t) => [[t.label.toLowerCase(), t.value], [t.value, t.value]]));

const ITEM_SELECT =
  "uuid, item_name, item_code, type, unit, rate, reseller_rate, technical_specs, remarks, video, common_uuid, " +
  "lto_item_commons(common_item_name, item_category, purchaser, hsn_code, gst_percent)";

async function fetchAllItems() {
  const { data, error } = await fetchAllRows(() =>
    supabase.from("lto_items").select(ITEM_SELECT).order("item_name", { ascending: true }).order("uuid")
  );
  if (error) throw error;
  return (data || []).map(({ lto_item_commons: c, ...it }) => ({
    ...it,
    common_name: c?.common_item_name || "",
    item_category: c?.item_category || "",
    purchaser: c?.purchaser || "",
    hsn_code: c?.hsn_code || "",
    gst_percent: c?.gst_percent ?? null,
  }));
}

// ---- Export --------------------------------------------------------------------

// The whole item master, pre-filled, so the same file works for first-time
// entry and for editing existing values.
export async function buildTemplateCsv() {
  const items = await fetchAllItems();
  const lines = [["S.NO", ...COLS.map((c) => c.label)].map(escapeCell).join(",")];
  items.forEach((it, i) => {
    const cells = [
      i + 1, it.item_code || "", it.item_name || "", TYPE_LABEL[it.type] || "Basic", it.unit || "",
      it.rate ?? "", it.reseller_rate ?? "", it.technical_specs || "", it.remarks || "", it.video || "",
      it.common_name, it.item_category, it.purchaser, it.hsn_code, it.gst_percent ?? "",
    ];
    lines.push(cells.map(escapeCell).join(","));
  });
  return { csv: lines.join("\r\n"), count: items.length };
}

// ---- Import --------------------------------------------------------------------

const norm = (v) => String(v ?? "").toLowerCase().replace(/\s+/g, " ").trim();
const blankToNull = (v) => (String(v ?? "").trim() ? String(v).trim() : null);

const toNumber = (v, { max = null } = {}) => {
  const s = String(v ?? "").replace(/[₹,%\s]/g, "");
  if (!s) return { value: null };
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0 || (max !== null && n > max)) return { error: `"${String(v).trim()}" is not a valid number` };
  return { value: n };
};

const sameNum = (a, b) => (a === null || a === undefined ? null : Number(a)) === (b === null || b === undefined ? null : Number(b));
const sameText = (a, b) => (a || null) === (b || null);

function locateColumns(rows) {
  const headerIdx = rows.findIndex((r) => r.some((c) => norm(c) === "item code"));
  if (headerIdx < 0) throw new Error('This file has no "Item Code" column. Please export the items first and use that file.');
  const header = rows[headerIdx].map(norm);
  const col = Object.fromEntries(COLS.map((c) => [c.key, header.indexOf(c.label.toLowerCase())]));
  if (col.name < 0) throw new Error('This file has no "Item Name" column. Please export the items first and use that file.');
  if (header.includes("lite") || header.filter((h) => h === "technical spec").length > 1) {
    throw new Error("This is the old Basic / Lite / UT file. Please export the items again and use the new file.");
  }
  return { headerIdx, col };
}

// Parses the file and works out what would change. Nothing is written.
// Returns { changes, newCommons, errors, unchanged, rowCount }:
//   changes     rows for lto_import_items, each with a human summary (`what`)
//   newCommons  common names that will be created
export async function analyzeImport(text) {
  const rows = parseCsv(text);
  const { headerIdx, col } = locateColumns(rows);
  const items = await fetchAllItems();

  const byCode = new Map();
  const byName = new Map();
  const commonNames = new Set();
  items.forEach((it) => {
    if (it.item_code) {
      const k = norm(it.item_code);
      byCode.set(k, [...(byCode.get(k) || []), it]);
    }
    byName.set(norm(it.item_name), it);
    if (it.common_name) commonNames.add(norm(it.common_name));
  });

  const errors = [];
  const changes = [];
  const newCommons = new Map(); // norm -> display name
  const commonValues = new Map(); // norm(common) -> { category, purchaser, hsn, gst, line }
  const claimedNames = new Map(); // norm(new item name) -> uuid
  const seen = new Set();
  let unchanged = 0;
  let rowCount = 0;

  for (let r = headerIdx + 1; r < rows.length; r++) {
    const row = rows[r];
    if (row.every((c) => !String(c ?? "").trim())) continue;
    const line = r + 1;
    const cell = (k) => (col[k] >= 0 ? String(row[col[k]] ?? "").trim() : undefined); // undefined = column not in file
    const code = cell("code") || "";
    const name = cell("name") || "";
    if (!code && !name) { errors.push({ line, message: "No Item Code or Item Name" }); continue; }
    rowCount++;

    // match
    let item = null;
    let byItsCode = false;
    if (code) {
      const candidates = byCode.get(norm(code)) || [];
      if (candidates.length === 1) { item = candidates[0]; byItsCode = true; }
      else if (candidates.length > 1) {
        item = candidates.find((c) => norm(c.item_name) === norm(name)) || null;
        if (!item) { errors.push({ line, message: `Item Code ${code} belongs to ${candidates.length} items; the Item Name doesn't pick one` }); continue; }
      }
    }
    if (!item && name) item = byName.get(norm(name)) || null;
    if (!item) { errors.push({ line, message: `No item found for ${code ? `code ${code}` : `"${name}"`}` }); continue; }
    if (seen.has(item.uuid)) { errors.push({ line, message: `${item.item_name} appears more than once in the file` }); continue; }

    const next = {
      uuid: item.uuid, item_name: item.item_name, unit: item.unit || null, type: item.type || "basic",
      rate: item.rate ?? null, reseller_rate: item.reseller_rate ?? null, technical_specs: item.technical_specs || null,
      remarks: item.remarks || null, video: item.video || null, common_name: item.common_name || null,
      item_category: item.item_category || null, set_category: false, gst_percent: null,
      purchaser: item.purchaser || null, set_purchaser: false, hsn_code: item.hsn_code || null, set_hsn: false,
    };
    const what = [];
    let bad = null;

    if (byItsCode && name && name !== item.item_name) {
      const taken = byName.get(norm(name));
      const claimedBy = claimedNames.get(norm(name));
      if (taken && taken.uuid !== item.uuid) bad = `Cannot rename ${item.item_name} to "${name}": another item has that name`;
      else if (claimedBy && claimedBy !== item.uuid) bad = `Two rows rename items to "${name}"`;
      else { next.item_name = name; what.push("name"); }
    }
    const typeCell = cell("type");
    if (!bad && typeCell !== undefined && typeCell) {
      const t = TYPE_BY_LABEL[typeCell.toLowerCase()];
      if (!t) bad = `Type "${typeCell}" must be Basic, Lite or UT`;
      else if (t !== next.type) { next.type = t; what.push("type"); }
    }
    const unitCell = cell("unit");
    if (!bad && unitCell !== undefined) {
      const unit = ITEM_UNITS.find((u) => u.toLowerCase() === unitCell.toLowerCase()) || unitCell || null;
      if (!sameText(unit, next.unit)) { next.unit = unit; what.push("unit"); }
    }
    for (const [k, field, label] of [["rate", "rate", "Rate"], ["reseller", "reseller_rate", "Reseller Rate"]]) {
      const c = cell(k);
      if (bad || c === undefined) continue;
      const n = toNumber(c);
      if (n.error) { bad = `${label}: ${n.error}`; break; }
      if (!sameNum(n.value, next[field])) { next[field] = n.value; what.push(label.toLowerCase()); }
    }
    for (const [k, field, label] of [["spec", "technical_specs", "spec"], ["remarks", "remarks", "remarks"], ["video", "video", "video"]]) {
      const c = cell(k);
      if (bad || c === undefined) continue;
      if (k === "video" && c && !isHttpUrl(c)) { bad = "Video must be a link starting with http(s)://"; break; }
      const v = blankToNull(c);
      if (!sameText(v, next[field])) { next[field] = v; what.push(label); }
    }

    // common
    let commonKey = norm(next.common_name);
    const commonCell = cell("common");
    if (!bad && commonCell) {
      if (norm(commonCell) !== norm(item.common_name)) {
        next.common_name = commonCell;
        what.push("common");
        if (!commonNames.has(norm(commonCell))) newCommons.set(norm(commonCell), commonCell);
      }
      commonKey = norm(commonCell);
    }
    const gstCell = cell("gst");
    let gst = { value: null };
    if (!bad && gstCell !== undefined) {
      gst = toNumber(gstCell, { max: 100 });
      if (gst.error) bad = `GST %: ${gst.error}`;
    }
    if (!bad && commonKey) {
      const prev = commonValues.get(commonKey);
      const sameCommon = norm(item.common_name) === commonKey;
      const fields = {}; // text fields of the common: category / purchaser / hsn (undefined = column not in file)
      for (const [k, label] of [["category", "Category"], ["purchaser", "Purchaser"], ["hsn", "HSN Code"]]) {
        const c = cell(k);
        fields[k] = c === undefined ? undefined : blankToNull(c);
        if (!bad && prev && fields[k] !== undefined && prev[k] !== undefined && !sameText(prev[k], fields[k])) {
          bad = `${label} "${fields[k] || ""}" differs from line ${prev.line} for the same common item`;
        }
      }
      if (!bad && prev && gst.value !== null && prev.gst !== null && !sameNum(prev.gst, gst.value)) {
        bad = `GST % ${gst.value} differs from line ${prev.line} for the same common item`;
      }
      if (!bad) {
        commonValues.set(commonKey, {
          ...Object.fromEntries(Object.keys(fields).map((k) => [k, fields[k] !== undefined ? fields[k] : prev?.[k]])),
          gst: gst.value !== null ? gst.value : prev?.gst ?? null,
          line: prev?.line ?? line,
        });
        for (const [k, field, setFlag, label] of [["category", "item_category", "set_category", "category"], ["purchaser", "purchaser", "set_purchaser", "purchaser"], ["hsn", "hsn_code", "set_hsn", "HSN"]]) {
          if (fields[k] === undefined) continue;
          next[field] = fields[k];
          next[setFlag] = true;
          if (!sameCommon || !sameText(fields[k], item[field])) what.push(label);
        }
        if (gst.value !== null) {
          next.gst_percent = gst.value;
          if (!sameCommon || !sameNum(gst.value, item.gst_percent)) what.push("GST");
        }
      }
    }

    if (bad) { errors.push({ line, message: `${item.item_name}: ${bad}` }); continue; }
    seen.add(item.uuid);
    if (what.includes("name")) claimedNames.set(norm(next.item_name), item.uuid);
    if (what.length === 0) { unchanged++; continue; }
    changes.push({ ...next, what, oldName: item.item_name });
  }

  return { changes, newCommons: [...newCommons.values()], errors, unchanged, rowCount };
}

// Writes the analysed changes in chunks (each chunk is one transaction).
// onProgress(done, total) is called after every chunk.
export async function applyImport({ changes }, updatedBy, onProgress) {
  const total = changes.length;
  let done = 0;
  const step = 500;
  for (let i = 0; i < changes.length; i += step) {
    const chunk = changes.slice(i, i + step).map((c) => {
      const row = { ...c };
      delete row.what;
      delete row.oldName;
      return row;
    });
    const { error } = await supabase.rpc("lto_import_items", { p_rows: chunk, p_updated_by: updatedBy || null });
    if (error) throw error;
    done += chunk.length;
    onProgress?.(done, total);
  }
}
