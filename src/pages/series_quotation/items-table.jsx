"use client";
import { useState } from "react";
import { useCompressedImage, imageCandidates, isHttpUrl } from "./image-service";
import { PlusIcon, TrashIcon } from "../../components/Icons";
import { ITEM_UNITS } from "../../utils/itemCatalog";
import ItemSearchMenu from "../../components/ItemSearchMenu";
import { fetchCommonGroup } from "../../utils/itemSearch";
import {
  SERIES,
  getSeries,
  isFreightItem,
  isPackagingItem,
  isSimpleItem,
  computeSeriesSummary,
  summaryRows,
  hasSeries,
  isFinalization,
  isPicked,
  setPick,
} from "./series-utils";

// Fixed width (px) of the sticky S No. column, so the item column can sit after it.
const W_SNO = 48;

const UNITS = ITEM_UNITS;

// Band colours: Lite Plus uses the brand tint, Ultra Tough a light green.
const BAND = {
  lite: { head: "bg-brand-50 text-brand-800", cell: "bg-brand-50/50", ring: "focus:border-primary" },
  ultra: { head: "bg-[#DCFCE7] text-[#166534]", cell: "bg-[#F0FDF4]", ring: "focus:border-[#22C55E]" },
};

const money = (v) => Number(v || 0).toFixed(2);

// Shared totals recompute after removing an item (amounts / flat discounts are
// the values derived from the selected series -- see series-utils.js).
const recalcTotalsAfterRemoval = (items, isIGST) => {
  const subtotal = items.reduce((sum, current) => sum + Number(current.amount || 0), 0);
  const totalFlatDiscount = items.reduce((sum, current) => sum + Number(current.flatDiscount || 0), 0);

  let cgstAmount = 0;
  let sgstAmount = 0;
  let igstAmount = 0;

  items.forEach((current) => {
    const amount = Number(current.amount || 0);
    let itemGST = Number(current.gst || 0);
    if (amount <= 0 || itemGST <= 0) return;
    if (String(current.gst).toUpperCase().includes("IGST")) itemGST = itemGST / 2;

    if (isIGST) {
      igstAmount += (amount * itemGST) / 100;
    } else {
      const contribution = (amount * (itemGST / 2)) / 100;
      cgstAmount += contribution;
      sgstAmount += contribution;
    }
  });

  const roundedSubtotal = Number(subtotal.toFixed(2));
  cgstAmount = Number(cgstAmount.toFixed(2));
  sgstAmount = Number(sgstAmount.toFixed(2));
  igstAmount = Number(igstAmount.toFixed(2));
  const total = Math.max(0, Number((roundedSubtotal + cgstAmount + sgstAmount + igstAmount).toFixed(2)));
  const pct = (part) => (roundedSubtotal > 0 ? Number(((part / roundedSubtotal) * 100).toFixed(2)) : 0);

  return {
    totalFlatDiscount,
    subtotal: roundedSubtotal,
    cgstAmount,
    sgstAmount,
    igstAmount,
    total,
    cgstRate: isIGST ? 0 : pct(cgstAmount),
    sgstRate: isIGST ? 0 : pct(sgstAmount),
    igstRate: isIGST ? pct(igstAmount) : 0,
  };
};

const parseNumber = (raw) => (raw === "" ? "" : Number.parseFloat(raw) || 0);

const blockArrowKeys = (e) => {
  if (e.key === "ArrowUp" || e.key === "ArrowDown") e.preventDefault();
};

// Item picker: searches the DB by common name / item name / code (ItemSearchMenu,
// 300 ms debounce, limit 50). Picking any item loads its whole common (Lite /
// UT items) into the row. The list is mounted on document.body: the sticky
// table cells each create their own stacking context, so a list left inside
// its cell is painted BEHIND the sticky cells of the rows below it.
function CommonItemPicker({ item, disabled, onType, onPick }) {
  const [open, setOpen] = useState(false);
  const [rect, setRect] = useState(null);
  const [picking, setPicking] = useState(false);

  const pick = async (row) => {
    setOpen(false);
    setPicking(true);
    try {
      await onPick(row);
    } finally {
      setPicking(false);
    }
  };

  return (
    <div className="relative">
      <input
        type="text"
        value={item.name}
        onChange={(e) => { onType(e.target.value); setOpen(true); }}
        onFocus={(e) => { setRect(e.currentTarget.getBoundingClientRect()); setOpen(true); }}
        onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}
        className="p-1 w-full rounded-md border border-gray-300 focus:border-primary focus:outline-none"
        placeholder={picking ? "Loading item..." : "Search by common name or code"}
        disabled={disabled || picking}
        autoComplete="off"
        role="combobox"
        aria-expanded={open}
        aria-label="Item (common name)"
      />
      {open && rect && (
        <ItemSearchMenu query={item.name} anchorRect={rect} onSelect={pick} onClose={() => setOpen(false)} />
      )}
    </div>
  );
}

const ItemsTable = ({
  quotationData,
  handleItemChange,
  handleSeriesChange,
  handleApplyCommonGroup,
  handleAddItem,
  specialDiscount,
  setSpecialDiscount,
  setQuotationData,
  handleSpecialDiscountChange,
  isLoading,
  hiddenColumns,
  setHiddenColumns,
  leadNob,
}) => {
  const hide = (key) => Boolean(hiddenColumns?.[key]);
  const hideCode = hide("hideCode");
  const hideName = hide("hideProductName");
  const hideGST = hide("hideGST");
  const hideUnits = hide("hideUnits");
  const hideSpec = hide("hideDescription");
  const hideQty = hide("hideQty");
  const hideRate = hide("hideRate");
  const hideDisc = hide("hideDisc");
  const hideFlatDisc = hide("hideFlatDisc");
  const hideAmount = hide("hideAmount");
  const hideRemarks = hide("hideRemarks");
  const hideImage = hide("hideImage");
  const hideVideo = hide("hideVideo");

  const [showDropdown, setShowDropdown] = useState(false);
  const finalization = isFinalization(quotationData.quotationMode);

  const items = quotationData.items || [];
  const normalItems = items.filter((i) => !isSimpleItem(i));
  const packagingItem = items.find(isPackagingItem);
  const freightItem = items.find(isFreightItem);

  // Series columns actually shown. "item" (that series' own item name + code)
  // is always shown so the two sections are easy to tell apart.
  const seriesCols = [
    "item",
    !hideSpec && "spec",
    !hideRate && "rate",
    !hideDisc && "disc",
    !hideFlatDisc && "flat",
    !hideAmount && "amount",
    !hideRemarks && "remarks",
    !hideImage && "image",
    !hideVideo && "video",
  ].filter(Boolean);
  const bandSpan = seriesCols.length;
  const leadingCols = 1 + (hideName ? 0 : 1) + (hideGST ? 0 : 1) + (hideQty ? 0 : 1) + (hideUnits ? 0 : 1);
  const totalCols = leadingCols + bandSpan * 2 + 1;

  const fieldOptions = [
    { key: "hideCode", label: "Item Code" },
    { key: "hideProductName", label: "Common Item" },
    { key: "hideGST", label: "GST %" },
    { key: "hideQty", label: "Qty." },
    { key: "hideUnits", label: "Units" },
    { key: "hideDescription", label: "Technical Spec" },
    { key: "hideRate", label: "Rate" },
    { key: "hideDisc", label: "Disc %" },
    { key: "hideFlatDisc", label: "Flat Disc" },
    { key: "hideAmount", label: "Amount" },
    { key: "hideRemarks", label: "Remarks" },
    { key: "hideImage", label: "Image" },
    { key: "hideVideo", label: "Video" },
    { key: "hideSubtotal", label: "Subtotal" },
    { key: "hideTotalQty", label: "Total Qty" },
    { key: "hideTotalFlatDisc", label: "Total Flat Discount" },
    { key: "hideTaxableAmount", label: "Taxable Amount" },
    { key: "hideIGST", label: "IGST" },
    { key: "hideCGST", label: "CGST" },
    { key: "hideSGST", label: "SGST" },
    { key: "hideSpecialDiscount", label: "Special Discount" },
    { key: "hideTotalDiscount", label: "Total Discount" },
    { key: "hideGrandTotal", label: "Grand Total" },
  ];

  // Comparison footer: totals as if EVERY item were taken in each series.
  const summaryOptions = { isIGST: Boolean(quotationData.isIGST), specialDiscount };
  const rowsBySeries = Object.fromEntries(
    SERIES.map(({ key }) => [key, summaryRows(computeSeriesSummary(items, key, summaryOptions), summaryOptions.isIGST, hiddenColumns || {})])
  );
  const footerIds = ["subtotal", "flat", "igst", "cgst", "sgst", "special", "grand"].filter((id) =>
    SERIES.some(({ key }) => rowsBySeries[key].some((r) => r.id === id))
  );

  // Finalization: tick / untick one item's series, or a whole series band.
  const pickItem = (id, key, value) =>
    setQuotationData((prev) => ({ ...prev, items: prev.items.map((i) => (i.id === id ? setPick(i, key, value) : i)) }));
  const offeredIn = (key) => normalItems.filter((i) => hasSeries(getSeries(i, key)));
  const pickedCount = (key) => offeredIn(key).filter((i) => isPicked(i, key)).length;
  const pickBand = (key, value) =>
    setQuotationData((prev) => ({
      ...prev,
      items: prev.items.map((i) => (isSimpleItem(i) || !hasSeries(getSeries(i, key)) ? i : setPick(i, key, value))),
    }));
  const finalGrand = computeSeriesSummary(items, "final", summaryOptions).grand;

  const removeItem = (id) => {
    setQuotationData((prev) => {
      const newItems = prev.items.filter((i) => i.id !== id);
      if (newItems.length === 0) return prev;
      return { ...prev, items: newItems, ...recalcTotalsAfterRemoval(newItems, prev.isIGST) };
    });
  };

  const spinnerCSS = `
    .no-spinner::-webkit-outer-spin-button,
    .no-spinner::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
    .no-spinner { -moz-appearance: textfield; }
  `;

  const numberInput = (props) => (
    <input
      type="number"
      onWheel={(e) => e.target.blur()}
      onKeyDown={blockArrowKeys}
      min="0"
      disabled={isLoading}
      {...props}
      className={`p-1 rounded-md border no-spinner focus:outline-none ${props.className || ""}`}
    />
  );

  // Cells of one series for a normal item.
  const renderSeriesCells = (item, index, { key }) => {
    const s = getSeries(item, key);
    const band = BAND[key];
    const set = (field, value) => handleSeriesChange(item.id, key, field, value);
    const maxDisc = SERIES.find((x) => x.key === key).maxDiscount;
    const overCap = maxDisc !== null && Number(s.discount) > maxDisc;
    const cell = `px-2 py-2 align-top ${band.cell}`;
    const border = (idx) => (idx === 0 ? "border-l border-gray-200" : "");
    const cells = [];

    seriesCols.forEach((col, idx) => {
      if (col === "item") {
        cells.push(
          <td key={`${key}-item`} className={`${cell} ${border(idx)}`}>
            {finalization && hasSeries(s) && (
              <label className="mb-1 flex cursor-pointer items-center gap-1.5 text-xs font-medium text-gray-700">
                <input
                  type="checkbox"
                  checked={isPicked(item, key)}
                  onChange={(e) => pickItem(item.id, key, e.target.checked)}
                  className="h-4 w-4 rounded text-primary"
                  aria-label={`Finalise ${SERIES.find((x) => x.key === key).title} for item ${index + 1}`}
                />
                Final
              </label>
            )}
            {s.name ? (
              <div className="w-48">
                <span className="block text-sm text-gray-900">{s.name}</span>
                {!hideCode && <span className="block font-mono text-xs text-gray-500">{s.code || "No code"}</span>}
              </div>
            ) : (
              <span className="block w-48 text-xs italic text-gray-400">{Number(s.rate) > 0 ? item.name : "Not offered"}</span>
            )}
          </td>
        );
      } else if (col === "spec") {
        cells.push(
          <td key={`${key}-spec`} className={`${cell} ${border(idx)}`}>
            <textarea
              value={s.spec}
              onChange={(e) => set("spec", e.target.value)}
              rows={2}
              className={`p-1 w-44 resize-y rounded-md border border-gray-300 text-sm ${band.ring} focus:outline-none`}
              placeholder="Technical spec"
              aria-label={`${SERIES.find((x) => x.key === key).title} technical spec, item ${index + 1}`}
              disabled={isLoading}
            />
          </td>
        );
      } else if (col === "rate") {
        cells.push(
          <td key={`${key}-rate`} className={`${cell} ${border(idx)}`}>
            {numberInput({
              value: s.rate || "",
              onChange: (e) => set("rate", parseNumber(e.target.value)),
              step: "0.01",
              placeholder: "0.00",
              className: `w-24 border-gray-300 ${band.ring}`,
              "aria-label": `${key} rate, item ${index + 1}`,
            })}
          </td>
        );
      } else if (col === "disc") {
        cells.push(
          <td key={`${key}-disc`} className={`${cell} ${border(idx)}`}>
            {numberInput({
              value: s.discount || "",
              onChange: (e) => set("discount", parseNumber(e.target.value)),
              step: "0.01",
              max: "100",
              title: overCap ? `Lite Plus allows a maximum of ${maxDisc}% discount` : undefined,
              className: `w-20 ${overCap ? "border-[#F59E0B] bg-[#FFFBEB]" : "border-gray-300"} ${band.ring}`,
              "aria-label": `${key} discount percent, item ${index + 1}`,
            })}
            {overCap && <span className="block text-[11px] text-[#B45309]">Max {maxDisc}%</span>}
          </td>
        );
      } else if (col === "flat") {
        cells.push(
          <td key={`${key}-flat`} className={`${cell} ${border(idx)}`}>
            {numberInput({
              value: s.flatDiscount || "",
              onChange: (e) => set("flatDiscount", parseNumber(e.target.value)),
              step: "0.01",
              className: `w-20 border-gray-300 ${band.ring}`,
              "aria-label": `${key} flat discount, item ${index + 1}`,
            })}
          </td>
        );
      } else if (col === "amount") {
        cells.push(
          <td key={`${key}-amount`} className={`${cell} ${border(idx)}`}>
            <input
              type="text"
              value={s.amount ? money(s.amount) : ""}
              className="p-1 w-24 bg-gray-50 rounded-md border border-gray-300"
              readOnly
              aria-label={`${key} amount, item ${index + 1}`}
            />
          </td>
        );
      } else if (col === "remarks") {
        cells.push(
          <td key={`${key}-remarks`} className={`${cell} ${border(idx)}`}>
            <textarea
              value={s.remarks}
              onChange={(e) => set("remarks", e.target.value)}
              rows={2}
              className={`p-1 w-40 resize-y rounded-md border border-gray-300 text-sm ${band.ring} focus:outline-none`}
              placeholder="Remarks"
              aria-label={`${key} remarks, item ${index + 1}`}
              disabled={isLoading}
            />
          </td>
        );
      } else if (col === "image") {
        cells.push(
          <td key={`${key}-image`} className={`${cell} ${border(idx)}`}>
            <ImageCell link={s.image} onChange={(v) => set("image", v)} disabled={isLoading} label={`${key} image link, item ${index + 1}`} />
          </td>
        );
      } else if (col === "video") {
        cells.push(
          <td key={`${key}-video`} className={`${cell} ${border(idx)}`}>
            <div className="flex w-40 flex-col gap-1">
              <input
                type="url"
                value={s.video}
                onChange={(e) => set("video", e.target.value.trim())}
                className={`p-1 rounded-md border border-gray-300 text-sm ${band.ring} focus:outline-none`}
                placeholder="Video link"
                aria-label={`${key} video link, item ${index + 1}`}
                disabled={isLoading}
              />
              {isHttpUrl(s.video) && (
                <a href={s.video} target="_blank" rel="noopener noreferrer" className="text-xs font-medium text-primary hover:underline">
                  Open video
                </a>
              )}
            </div>
          </td>
        );
      }
    });

    return cells;
  };

  // Sticky left columns (S No., common item).
  const stickyLeft = { sno: 0, name: W_SNO };

  const renderLeadingCells = (item, label, { simple = false } = {}) => {
    const bg = simple ? "bg-gray-300" : "bg-white";
    return (
      <>
        <td className={`px-2 py-2 sticky z-10 ${bg} align-top`} style={{ left: stickyLeft.sno, minWidth: W_SNO }}>{label}</td>
        {!hideName && (
          <td
            className={`px-2 py-2 sticky z-10 ${bg} align-top shadow-[2px_0_0_0_rgb(229,231,235)]`}
            style={{ left: stickyLeft.name, minWidth: 240, maxWidth: 240 }}
          >
            {simple ? (
              <input
                type="text"
                value={item.name}
                className="p-1 w-full rounded-md border border-gray-500 bg-gray-400 text-gray-900 cursor-not-allowed"
                disabled
                aria-label="Item name"
              />
            ) : (
              <CommonItemPicker
                item={item}
                disabled={isLoading}
                onType={(value) => handleItemChange(item.id, "name", value)}
                onPick={async (picked) => {
                  try {
                    const group = await fetchCommonGroup(picked.common_uuid);
                    if (group) handleApplyCommonGroup(item.id, group, { nob: leadNob });
                  } catch (err) {
                    console.error("Error loading item details:", err);
                    alert("Couldn't load this item's details. Please try again.");
                  }
                }}
              />
            )}
          </td>
        )}
        {!hideGST && (
          <td className={`px-2 py-2 ${bg} align-top`}>
            <select
              value={String(item.gst)}
              onChange={(e) => handleItemChange(item.id, "gst", e.target.value)}
              className="p-1 w-20 rounded-md border border-gray-300 bg-white text-gray-700"
              disabled={isLoading}
              aria-label="GST percent"
            >
              <option value="0">0%</option>
              <option value="5">5%</option>
              <option value="18">18%</option>
              {!["0", "5", "18"].includes(String(item.gst)) && <option value={String(item.gst)}>{String(item.gst)}%</option>}
            </select>
          </td>
        )}
        {!hideQty && (
          <td className={`px-2 py-2 ${bg} align-top`}>
            {numberInput({
              value: item.qty === "" ? "" : item.qty || "",
              onChange: (e) => handleItemChange(item.id, "qty", parseNumber(e.target.value)),
              className: `w-16 ${simple ? "border-gray-500 bg-white" : "border-gray-300 focus:border-primary"}`,
              "aria-label": `${item.name || "Item"} qty`,
            })}
          </td>
        )}
        {!hideUnits && (
          <td className={`px-2 py-2 ${bg} align-top`}>
            <select
              value={item.units}
              onChange={(e) => handleItemChange(item.id, "units", e.target.value)}
              className="p-1 w-20 rounded-md border border-gray-300 bg-white text-gray-700"
              disabled={isLoading}
              aria-label="Units"
            >
              {UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
            </select>
          </td>
        )}
      </>
    );
  };

  // Packaging & Forwarding / Freight: one charge for the whole quotation, so
  // its qty/rate/discount inputs sit under the first band and the second band
  // just says so.
  const renderSimpleRow = (item, label) => {
    const set = (field, value) => handleItemChange(item.id, field, value);
    const simpleCell = "px-2 py-2 align-top bg-gray-300";
    const cells = [];
    seriesCols.forEach((col, idx) => {
      const border = idx === 0 ? "border-l border-gray-400" : "";
      if (col === "item") {
        cells.push(<td key="item" className={`${simpleCell} ${border}`} />);
      } else if (col === "spec") {
        cells.push(
          <td key="spec" className={`${simpleCell} ${border}`}>
            <textarea
              value={item.description || ""}
              onChange={(e) => set("description", e.target.value)}
              rows={1}
              className="p-1 w-44 resize-none rounded-md border border-gray-300 bg-white text-sm text-gray-700"
              placeholder="Description"
              aria-label={`${item.name} description`}
              disabled={isLoading}
            />
          </td>
        );
      } else if (col === "rate") {
        cells.push(<td key="rate" className={`${simpleCell} ${border}`}>{numberInput({ value: item.rate || "", onChange: (e) => set("rate", parseNumber(e.target.value) || 0), step: "0.01", placeholder: "0.00", className: "w-24 border-gray-500 bg-white", "aria-label": `${item.name} rate` })}</td>);
      } else if (col === "disc") {
        cells.push(<td key="disc" className={`${simpleCell} ${border}`}>{numberInput({ value: item.discount || "", onChange: (e) => set("discount", parseNumber(e.target.value) || 0), step: "0.01", max: "100", className: "w-20 border-gray-500 bg-white", "aria-label": `${item.name} discount percent` })}</td>);
      } else if (col === "flat") {
        cells.push(<td key="flat" className={`${simpleCell} ${border}`}>{numberInput({ value: item.flatDiscount || "", onChange: (e) => set("flatDiscount", parseNumber(e.target.value) || 0), step: "0.01", className: "w-20 border-gray-500 bg-white", "aria-label": `${item.name} flat discount` })}</td>);
      } else if (col === "amount") {
        cells.push(<td key="amount" className={`${simpleCell} ${border}`}><input type="text" value={item.amount ? money(item.amount) : ""} className="p-1 w-24 rounded-md border border-gray-500 bg-gray-400" readOnly aria-label={`${item.name} amount`} /></td>);
      } else {
        cells.push(<td key={col} className={`${simpleCell} ${border}`} />); // remarks / image / video: not applicable
      }
    });
    return (
      <tr key={item.id} className="bg-gray-300 text-gray-900">
        {renderLeadingCells(item, label, { simple: true })}
        {cells}
        <td colSpan={bandSpan} className={`${simpleCell} border-l border-gray-400 text-sm italic text-gray-700`}>
          Charged once, on the whole quotation
        </td>
        <td className={simpleCell}>
          <button
            className="p-1 text-destructive rounded-md hover:text-destructive"
            onClick={() => removeItem(item.id)}
            disabled={isLoading}
            aria-label={`Remove ${item.name}`}
          >
            <TrashIcon className="w-4 h-4" />
          </button>
        </td>
      </tr>
    );
  };

  const summaryRow = (label, value, { bold = false, children } = {}) => (
    <div className={`flex justify-between gap-6 py-1.5 ${bold ? "font-bold border-t pt-2" : ""}`}>
      <span className={bold ? "" : "font-medium text-gray-700"}>{label}</span>
      {children || <span className="tabular-nums">{value}</span>}
    </div>
  );

  return (
    <div className="p-4 bg-white rounded-lg border shadow-sm">
      <style>{spinnerCSS}</style>
      <div className="space-y-4">
        <div className="flex flex-wrap justify-between items-center gap-2">
          <div>
            <h3 className="text-lg font-medium">Items</h3>
            <p className="text-xs text-gray-500">
              Search an item by its common name or code: its Lite and Ultra Tough items fill the two sections. Both series are quoted with separate totals.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <div className="relative">
              <button
                className="px-3 py-1 text-sm text-gray-700 rounded-md border border-gray-300 hover:bg-gray-50 flex items-center gap-1"
                onClick={() => setShowDropdown(!showDropdown)}
                aria-haspopup="true"
                aria-expanded={showDropdown}
              >
                Hide/Show Fields
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                </svg>
              </button>
              {showDropdown && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setShowDropdown(false)} />
                  <div className="absolute right-0 z-20 mt-1 w-56 bg-white rounded-md border border-gray-300 shadow-lg max-h-96 overflow-y-auto">
                    <div className="p-2">
                      {fieldOptions.map((field) => (
                        <label key={field.key} className="flex items-center px-2 py-2 hover:bg-gray-50 cursor-pointer rounded">
                          <input
                            type="checkbox"
                            checked={!hiddenColumns?.[field.key]}
                            onChange={() => setHiddenColumns((prev) => ({ ...prev, [field.key]: !prev[field.key] }))}
                            className="mr-3 w-4 h-4 text-primary rounded focus:ring-2 focus:ring-primary"
                          />
                          <span className="text-sm text-gray-700">{field.label}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
            <button
              className="px-3 py-1 text-sm text-gray-700 rounded-md border border-gray-300 hover:bg-gray-50"
              onClick={handleAddItem}
              disabled={isLoading}
            >
              <PlusIcon className="inline mr-1 w-4 h-4" /> Add Item
            </button>
          </div>
        </div>

        <div className="overflow-x-auto relative rounded-md border border-gray-200" tabIndex={0} role="region" aria-label="Quotation items, scrollable">
          {isLoading && (
            <div className="flex absolute inset-0 z-30 justify-center items-center bg-white bg-opacity-70">
              <div className="w-12 h-12 rounded-full border-t-2 border-b-2 border-primary animate-spin"></div>
            </div>
          )}
          <table className="min-w-full text-sm">
            <thead>
              {/* Series banner */}
              <tr>
                <th colSpan={leadingCols} className="bg-gray-50 px-2 py-2" />
                {SERIES.map((series) => (
                  <th key={series.key} colSpan={bandSpan} className={`px-3 py-2 text-center border-l border-gray-200 ${BAND[series.key].head}`}>
                    <div className="text-sm font-semibold tracking-wide">{series.title}</div>
                    {finalization && (
                      <label className="mt-1 inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium">
                        <input
                          type="checkbox"
                          className="h-4 w-4 rounded"
                          checked={offeredIn(series.key).length > 0 && pickedCount(series.key) === offeredIn(series.key).length}
                          ref={(el) => { if (el) el.indeterminate = pickedCount(series.key) > 0 && pickedCount(series.key) < offeredIn(series.key).length; }}
                          onChange={(e) => pickBand(series.key, e.target.checked)}
                          aria-label={`Select all items in ${series.title}`}
                        />
                        Select all
                      </label>
                    )}
                    <div className="text-xs font-normal">
                      {[series.note, series.warranty].filter(Boolean).join(" · ")}
                    </div>
                  </th>
                ))}
                <th className="bg-gray-50 px-2 py-2" />
              </tr>
              <tr className="bg-gray-50 text-xs font-medium text-left text-gray-500 uppercase">
                <th className="px-2 py-2 sticky z-10 bg-gray-50" style={{ left: stickyLeft.sno, minWidth: W_SNO }}>S No.</th>
                {!hideName && <th className="px-2 py-2 sticky z-10 bg-gray-50 shadow-[2px_0_0_0_rgb(229,231,235)]" style={{ left: stickyLeft.name, minWidth: 240 }}>Common Item</th>}
                {!hideGST && <th className="px-2 py-2">GST %</th>}
                {!hideQty && <th className="px-2 py-2">Qty</th>}
                {!hideUnits && <th className="px-2 py-2">Units</th>}
                {SERIES.map(({ key }) => (
                  <HeaderSet key={key} seriesKey={key} cols={seriesCols} />
                ))}
                <th className="px-2 py-2">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200 bg-white">
              {normalItems.length === 0 && (
                <tr><td colSpan={totalCols} className="px-4 py-6 text-center text-gray-500">No items yet. Choose Add Item.</td></tr>
              )}
              {normalItems.map((item, index) => (
                <ItemRows
                  key={item.id}
                  item={item}
                  index={index}
                  renderLeadingCells={renderLeadingCells}
                  renderSeriesCells={renderSeriesCells}
                  onRemove={() => removeItem(item.id)}
                  canRemove={normalItems.length > 1 && !isLoading}
                  isLoading={isLoading}
                />
              ))}
              {packagingItem && renderSimpleRow(packagingItem, normalItems.length + 1)}
              {freightItem && renderSimpleRow(freightItem, normalItems.length + (packagingItem ? 2 : 1))}
            </tbody>
            <tfoot className="border-t-2 border-gray-300">
              {footerIds.map((id, rowIdx) => (
                <tr key={id} className={id === "grand" ? "bg-gray-50 font-semibold" : ""}>
                  {rowIdx === 0 && (
                    <td colSpan={leadingCols} rowSpan={footerIds.length} className="px-3 py-2 align-top text-xs text-gray-500">
                      Totals of each series over all items: amount, tax and grand total.
                    </td>
                  )}
                  {SERIES.map(({ key }) => {
                    const row = rowsBySeries[key].find((r) => r.id === id);
                    const labelRow = SERIES.map(({ key: k }) => rowsBySeries[k].find((r) => r.id === id)).find(Boolean);
                    const value = row ? row.value : 0;
                    const text = `${value < 0 ? "-" : ""}₹${money(Math.abs(value))}`;
                    const tint = `border-l border-gray-200 ${key === "lite" ? "bg-brand-50/60" : "bg-[#F0FDF4]"}`;
                    const k = seriesCols.length;
                    // The value sits under Amount (or the last shown column).
                    const valueIdx = seriesCols.includes("amount") ? seriesCols.indexOf("amount") : k - 1;
                    if (valueIdx < 1) {
                      return (
                        <td key={key} colSpan={k} className={`px-2 py-1.5 text-right text-xs ${tint}`}>
                          {labelRow.label}: <span className="tabular-nums">{text}</span>
                        </td>
                      );
                    }
                    return (
                      <FooterBand key={key} labelSpan={valueIdx} trailSpan={k - 1 - valueIdx} label={labelRow.label} text={text} tint={tint} />
                    );
                  })}
                  <td />
                </tr>
              ))}
            </tfoot>
          </table>
        </div>

        {finalization && (
          <div className="flex justify-end">
            <div className="w-full max-w-md rounded-md border border-primary bg-brand-50/60 px-4 py-2 text-sm font-semibold">
              Final grand total (ticked items only): <span className="tabular-nums">₹{money(finalGrand)}</span>
            </div>
          </div>
        )}

        {/* Special discount (deducted from each series' grand total) + total qty */}
        <div className="flex justify-end">
          <div className="w-full max-w-md rounded-md border border-gray-200 px-4 py-2 text-sm">
            {!hide("hideTotalQty") && summaryRow("Total Qty", items.reduce((sum, item) => sum + (Number(item.qty) || 0), 0))}
            {!hide("hideSpecialDiscount") &&
              summaryRow("Special Discount (each series)", null, {
                children: (
                  <input
                    type="number"
                    value={specialDiscount || ""}
                    onChange={(e) => {
                      setSpecialDiscount(e.target.value);
                      handleSpecialDiscountChange(e.target.value);
                    }}
                    className="p-1 w-28 rounded-md border border-gray-300 no-spinner text-right"
                    onWheel={(e) => e.target.blur()}
                    onKeyDown={blockArrowKeys}
                    step="0.01"
                    min="0"
                    disabled={isLoading}
                    aria-label="Special discount"
                  />
                ),
              })}
          </div>
        </div>
      </div>
    </div>
  );
};

// One series' label + value cells of a totals footer row (value sits under
// the Amount column, or the band's last column).
function FooterBand({ labelSpan, trailSpan, label, text, tint }) {
  const flat = tint.replace("border-l border-gray-200 ", "");
  return (
    <>
      <td colSpan={labelSpan} className={`px-2 py-1.5 text-right text-xs text-gray-600 ${tint}`}>{label}</td>
      <td className={`px-2 py-1.5 text-xs tabular-nums ${flat}`}>{text}</td>
      {trailSpan > 0 && <td colSpan={trailSpan} className={flat} />}
    </>
  );
}

// Photo cell: compressed thumbnail (click = original link in a new tab) plus
// the editable link. If the browser can't read the image (CORS), the plain
// image is shown instead of the compressed one.
function ImageCell({ link, onChange, disabled, label }) {
  const { status, image } = useCompressedImage(link);
  const hasLink = isHttpUrl(link);
  return (
    <div className="flex w-36 flex-col gap-1">
      {hasLink && (
        <a href={link} target="_blank" rel="noopener noreferrer" title="Open image in a new tab" className="block h-16 w-16 overflow-hidden rounded-md border border-gray-300 bg-white">
          {status === "ready" && <img src={image.dataUrl} alt="Item" className="h-full w-full object-contain" />}
          {status === "loading" && <span className="block h-full w-full animate-pulse bg-gray-200" aria-label="Loading image" />}
      {status === "failed" && <FallbackImage link={link} />}
        </a>
      )}
      <input
        type="url"
        value={link}
        onChange={(e) => onChange(e.target.value.trim())}
        className="p-1 rounded-md border border-gray-300 text-sm focus:border-primary focus:outline-none"
        placeholder="Image link"
        aria-label={label}
        disabled={disabled}
      />
    </div>
  );
}

// Column headers of one series band.
function HeaderSet({ seriesKey, cols }) {
  const labels = { item: "Item / Code", spec: "Technical Spec", rate: "Rate", disc: "Disc %", flat: "Flat Disc", amount: "Amount", remarks: "Remarks", image: "Image", video: "Video" };
  return (
    <>
      {cols.map((col, idx) => (
        <th key={`${seriesKey}-${col}`} className={`px-2 py-2 ${idx === 0 ? "border-l border-gray-200" : ""} ${BAND[seriesKey].head}`}>
          {labels[col]}
        </th>
      ))}
    </>
  );
}

// One item row. (Spec, rate and remarks are pre-filled from the item master and
// can be edited per quotation; edits are not written back to the item master.)
function ItemRows({ item, index, renderLeadingCells, renderSeriesCells, onRemove, canRemove }) {
  return (
    <tr>
      {renderLeadingCells(item, index + 1)}
      {renderSeriesCells(item, index, SERIES[0])}
      {renderSeriesCells(item, index, SERIES[1])}
      <td className="px-2 py-2 align-top whitespace-nowrap">
        <button
          className="p-1 text-destructive rounded-md hover:text-destructive disabled:opacity-40"
          onClick={onRemove}
          disabled={!canRemove}
          aria-label={`Remove item ${index + 1}`}
        >
          <TrashIcon className="w-4 h-4" />
        </button>
      </td>
    </tr>
  );
}

export default ItemsTable;

// Used when the browser can't read the image to shrink it (CORS): show the
// original image as-is; if even that can't load, a plain "View image" label.
function FallbackImage({ link }) {
  const [broken, setBroken] = useState(false);
  if (broken) return <span className="flex h-full w-full items-center justify-center p-1 text-center text-[11px] font-medium text-[#2274B8]">View image</span>;
  return <img src={imageCandidates(link)[0]} alt="Item" loading="lazy" className="h-full w-full object-contain" onError={() => setBroken(true)} />;
}
