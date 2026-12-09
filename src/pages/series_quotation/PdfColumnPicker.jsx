import { useState } from "react";
import {
  MAX_PDF_COLUMNS,
  PDF_LEAD_OPTIONS,
  PDF_BAND_OPTIONS,
  DEFAULT_PDF_COLUMNS,
  isBandColumn,
  pdfColumnCount,
} from "./pdf-columns";

// "PDF Columns" button + checklist. At most MAX_PDF_COLUMNS series columns
// (each is printed in Lite and in Ultra Tough); Item Name / GST % / Units are free.
export default function PdfColumnPicker({ hiddenColumns, setHiddenColumns }) {
  const [open, setOpen] = useState(false);
  const selected = Array.isArray(hiddenColumns?.pdfColumns) ? hiddenColumns.pdfColumns : DEFAULT_PDF_COLUMNS;
  const used = pdfColumnCount(selected);

  const toggle = (key) =>
    setHiddenColumns((prev) => {
      const cur = Array.isArray(prev?.pdfColumns) ? prev.pdfColumns : DEFAULT_PDF_COLUMNS;
      const next = cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key];
      if (pdfColumnCount(next) > MAX_PDF_COLUMNS) return prev;
      return { ...prev, pdfColumns: next };
    });

  const option = ({ key, label }) => {
    const checked = selected.includes(key);
    const blocked = !checked && isBandColumn(key) && used >= MAX_PDF_COLUMNS;
    return (
      <label key={key} className={`flex items-center gap-3 rounded px-2 py-1.5 ${blocked ? "cursor-not-allowed opacity-50" : "cursor-pointer hover:bg-gray-50"}`}>
        <input
          type="checkbox"
          checked={checked}
          disabled={blocked}
          onChange={() => toggle(key)}
          className="h-4 w-4 rounded text-primary focus:ring-2 focus:ring-primary"
        />
        <span className="text-sm text-gray-700">{label}</span>
      </label>
    );
  };

  return (
    <div className="relative">
      <button
        type="button"
        className="flex items-center gap-1 rounded-md border border-gray-300 px-3 py-1 text-sm text-gray-700 hover:bg-gray-50"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="true"
        aria-expanded={open}
      >
        PDF Columns ({used}/{MAX_PDF_COLUMNS})
        <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute right-0 z-20 mt-1 w-64 rounded-md border border-gray-300 bg-white p-2 shadow-lg">
            <p className="px-2 pb-1 text-xs text-gray-500">
              Pick up to {MAX_PDF_COLUMNS} columns per series; they print in both Lite Plus and Ultra Tough. Item Name, GST % and Units are shown once.
            </p>
            <p className="px-2 pt-1 text-[11px] font-semibold text-gray-500">Before the series (shown once)</p>
            {PDF_LEAD_OPTIONS.map(option)}
            <p className="px-2 pt-2 text-[11px] font-semibold text-gray-500">In each series</p>
            {PDF_BAND_OPTIONS.map(option)}
          </div>
        </>
      )}
    </div>
  );
}
