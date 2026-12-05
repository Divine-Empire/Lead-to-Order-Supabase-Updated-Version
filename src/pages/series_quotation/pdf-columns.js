// Columns printed in the Series Quotation preview + PDF.
//
// The user ticks which columns to print (PdfColumnPicker). To keep the
// landscape PDF readable, at most MAX_PDF_COLUMNS series columns may be ticked:
//   - a series column (Item / Code, Rate, Amount, ...) is printed in BOTH
//     series (5 ticked = 10 printed);
//   - GST %, Qty, Units are printed once, after the two series, and are not
//     limited (3 more);
//   - S No. is always printed.
// So the PDF never has more than 5 x 2 + 3 + 1 = 14 columns.
// The common item name is never printed: each series shows its own item.
// The selection lives in hiddenColumns.pdfColumns so it travels with the
// other column toggles to the preview and the PDF generator.

export const MAX_PDF_COLUMNS = 5;

export const PDF_BAND_OPTIONS = [
  { key: "item", label: "Item / Code" },
  { key: "spec", label: "Technical Spec" },
  { key: "rate", label: "Rate" },
  { key: "disc", label: "Disc %" },
  { key: "flat", label: "Flat Disc" },
  { key: "amount", label: "Amount" },
  { key: "remarks", label: "Remarks" },
  { key: "image", label: "Image" },
  { key: "video", label: "Video" },
];

export const PDF_TAIL_OPTIONS = [
  { key: "gst", label: "GST %" },
  { key: "qty", label: "Qty" },
  { key: "units", label: "Units" },
];

const BAND_KEYS = PDF_BAND_OPTIONS.map((o) => o.key);
const TAIL_KEYS = PDF_TAIL_OPTIONS.map((o) => o.key);

// 3 of 5 series columns + GST / Qty / Units
export const DEFAULT_PDF_COLUMNS = ["item", "rate", "amount", "gst", "qty", "units"];

export const isBandColumn = (key) => BAND_KEYS.includes(key);

// Series columns ticked (the limited ones).
export const pdfColumnCount = (selected) => (selected || []).filter(isBandColumn).length;

// Selected columns in display order: { bandCols, tailCols }. Each series needs at
// least one column, so Item / Code is used when no series column is ticked.
export const resolvePdfColumns = (hiddenColumns) => {
  const sel = Array.isArray(hiddenColumns?.pdfColumns) ? hiddenColumns.pdfColumns : DEFAULT_PDF_COLUMNS;
  const bandCols = BAND_KEYS.filter((k) => sel.includes(k));
  return {
    bandCols: bandCols.length ? bandCols : ["item"],
    tailCols: TAIL_KEYS.filter((k) => sel.includes(k)),
  };
};
