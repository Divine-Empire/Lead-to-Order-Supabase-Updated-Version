import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { searchItems, groupByCommon, ITEM_TYPE_LABEL } from "../utils/itemSearch";

/**
 * Dropdown panel for picking an item, searched on the server.
 *
 * Render it under the input the user types in and pass that text as `query`.
 * - Empty query: the 50 most-used items' commons.
 * - Typing: waits 300 ms after the last key, then asks the DB (limit 50).
 * - Rows are grouped under their common name (Basic / Lite / UT).
 * - Out-of-date answers (the user typed again meanwhile) are ignored.
 *
 * Props
 *   query       text typed in the input
 *   onSelect    (itemRow) => void   row from lto_search_items
 *   onClose     () => void          click outside
 *   type        optional "basic" | "lite_series" | "ut_series" filter
 *   className   extra classes for the panel (width / position)
 *   anchorRect  optional DOMRect of the input: the panel is then mounted on
 *               document.body with fixed positioning (for inputs inside sticky
 *               table cells, which would otherwise paint over the panel)
 */
export default function ItemSearchMenu({ query = "", onSelect, onClose, type = null, className = "", anchorRect = null }) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const requestRef = useRef(0);

  useEffect(() => {
    const id = ++requestRef.current;
    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        const data = await searchItems(query, { limit: 50, type });
        if (id !== requestRef.current) return;
        setRows(data);
        setError("");
      } catch (e) {
        if (id !== requestRef.current) return;
        console.error("Item search failed:", e);
        setError("Could not load items. Try again.");
      } finally {
        if (id === requestRef.current) setLoading(false);
      }
    }, String(query || "").trim() ? 300 : 0);
    return () => clearTimeout(timer);
  }, [query, type]);

  const groups = groupByCommon(rows);

  const list = (
    <>
      {loading && rows.length === 0 && <div className="px-3 py-2 text-sm text-gray-500">Searching…</div>}
      {error && <div className="px-3 py-2 text-sm text-red-600">{error}</div>}
      {!loading && !error && groups.length === 0 && (
        <div className="px-3 py-2 text-sm text-gray-500">No items match “{query}”</div>
      )}
      {groups.map((g) => (
        <div key={g.common_uuid} className="border-b border-gray-100 last:border-b-0">
          {(g.items.length > 1 || g.items[0]?.item_name !== g.common_item_name) && (
            <div className="bg-gray-50 px-3 py-1 text-[11px] font-semibold text-gray-600">{g.common_item_name}</div>
          )}
          {g.items.map((it) => (
            <button
              type="button"
              key={it.uuid}
              className="flex w-full items-start gap-2 px-3 py-2 text-left text-sm hover:bg-primary/5"
              onClick={() => onSelect?.(it)}
            >
              <span className="flex-1">
                <span className="block">{it.item_name}</span>
                <span className="block text-xs text-gray-500">{it.item_code || "No code"}</span>
              </span>
              {it.type !== "basic" && (
                <span className="mt-0.5 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
                  {ITEM_TYPE_LABEL[it.type]}
                </span>
              )}
            </button>
          ))}
        </div>
      ))}
      {loading && rows.length > 0 && <div className="px-3 py-1 text-xs text-gray-400">Updating…</div>}
    </>
  );

  if (anchorRect) {
    const width = 416;
    const height = 288;
    const top = anchorRect.bottom + 4 + height > window.innerHeight ? Math.max(8, anchorRect.top - height - 4) : anchorRect.bottom + 4;
    return createPortal(
      <>
        <div className="fixed inset-0 z-[90]" onClick={onClose} aria-hidden="true" />
        <div
          className={`fixed z-[100] max-h-72 overflow-y-auto rounded-md border border-gray-300 bg-white shadow-lg ${className}`}
          style={{ left: Math.max(8, Math.min(anchorRect.left, window.innerWidth - width - 8)), top, width }}
        >
          {list}
        </div>
      </>,
      document.body
    );
  }

  return (
    <>
      <div className="fixed inset-0 z-10" onClick={onClose} />
      <div className={`absolute z-20 mt-1 max-h-72 w-80 overflow-y-auto rounded-md border border-gray-300 bg-white shadow-lg ${className}`}>
        {list}
      </div>
    </>
  );
}
