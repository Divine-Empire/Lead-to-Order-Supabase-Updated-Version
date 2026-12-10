// Columns printed in the Series Quotation preview + PDF.
//
// Layout:  S No. | Item Name | GST % | Units | Lite Plus columns | Ultra Tough columns
//   - Item Name is the COMMON item name, printed once (the client does not need each
//     series' own item name / code). It has a fixed width and its text wraps inside it.
//   - A series column (Technical Spec, Remarks, Rate, Amount, Media, ...) is printed in
//     BOTH series (6 ticked = 12 printed). At most MAX_PDF_COLUMNS may be ticked.
//   - GST % and Units are printed once, right after Item Name, and are not limited.
//   - Qty is a series column (printed in both series, counts toward the limit).
//   - Media = the item's image (click opens it in a new tab) with its video button below.
//   - S No. is always printed.
// The selection lives in hiddenColumns.pdfColumns so it travels with the other column
// toggles to the preview and the PDF generator.

export const MAX_PDF_COLUMNS = 6;

// Printed after S No., before the two series.
export const PDF_LEAD_OPTIONS = [
  { key: "name", label: "Item Name" },
  { key: "gst", label: "GST %" },
  { key: "units", label: "Units" },
];

export const PDF_BAND_OPTIONS = [
  { key: "spec", label: "Technical Specifications" },
  { key: "remarks", label: "Remarks" },
  { key: "qty", label: "Qty" },
  { key: "rate", label: "Rate" },
  { key: "disc", label: "Disc %" },
  { key: "flat", label: "Flat Disc" },
  { key: "amount", label: "Amount" },
  { key: "media", label: "Media" },
];

export const PDF_TAIL_OPTIONS = []; // nothing is printed after the series any more

const LEAD_KEYS = PDF_LEAD_OPTIONS.map((o) => o.key);
const BAND_KEYS = PDF_BAND_OPTIONS.map((o) => o.key);
const TAIL_KEYS = PDF_TAIL_OPTIONS.map((o) => o.key);

// S No. + Item Name + GST % + Units, then Technical Specifications / Remarks / Qty / Rate / Amount in each series.
export const DEFAULT_PDF_COLUMNS = ["name", "gst", "units", "spec", "remarks", "qty", "rate", "amount"];

// Relative widths (the table is scaled to the page). Fixed per column: they do not
// change with the text, which wraps inside the column. Shared by the preview and the PDF.
export const COL_WEIGHT = {
  sno: 3.6, name: 14, spec: 18, remarks: 8, rate: 7.2, disc: 4.5, flat: 6, amount: 8.1, media: 8,
  gst: 4.5, qty: 4.2, units: 4.8,
};

export const COL_LABEL = {
  sno: "S No.", name: "Item Name", gst: "GST %", qty: "Qty", units: "Units",
  spec: "Technical Specifications", rate: "Rate", disc: "Disc %", flat: "Flat Disc", amount: "Amount",
  remarks: "Remarks", media: "Media",
};

export const isBandColumn = (key) => BAND_KEYS.includes(key);

// Series columns ticked (the limited ones).
export const pdfColumnCount = (selected) => (selected || []).filter(isBandColumn).length;

// Selected columns in display order: { leadCols, bandCols, tailCols }. Each series needs at
// least one column, so Technical Spec is used when no series column is ticked.
export const resolvePdfColumns = (hiddenColumns) => {
  const raw = Array.isArray(hiddenColumns?.pdfColumns) ? hiddenColumns.pdfColumns : DEFAULT_PDF_COLUMNS;
  // Older selections had separate Image / Video columns: they are now one Media column.
  const sel = raw.map((k) => (k === "image" || k === "video" ? "media" : k));
  const bandCols = BAND_KEYS.filter((k) => sel.includes(k));
  return {
    leadCols: ["sno", ...LEAD_KEYS.filter((k) => sel.includes(k))],
    bandCols: bandCols.length ? bandCols : ["spec"],
    tailCols: TAIL_KEYS.filter((k) => sel.includes(k)),
  };
};
