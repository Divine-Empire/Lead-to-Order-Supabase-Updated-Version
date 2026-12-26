import { useState, useRef, useEffect, useId } from "react";

// Search + select combobox for a free-text list (e.g. Company Group Name).
// When what the user typed matches no option, a "Create group" row lets them
// use it as a new value. Nothing is written to the DB here; the new value is
// simply handed to onChange and saved with the record.
// onType: pass it to accept free text; it gets every keystroke, onChange only a picked option.
const GroupCombobox = ({ id, value, options, onChange, placeholder = "Search or select group", createLabel = "Create group", allowCreate = true, maxVisible = 100, onType, emptyText = "Nothing to select yet", noMatchText = "No match", required = false }) => {
  const [query, setQuery] = useState(value || "");
  const [open, setOpen] = useState(false);
  const [typing, setTyping] = useState(false);
  const [active, setActive] = useState(-1); // row highlighted with the arrow keys
  const wrapRef = useRef(null);
  const listRef = useRef(null);
  const listId = useId();

  // Follow external changes (modal reopened, record switched).
  useEffect(() => {
    setQuery(value || "");
  }, [value]);

  useEffect(() => {
    const onDown = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setOpen(false);
        setQuery(value || "");
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [value]);

  useEffect(() => {
    if (active >= 0) listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const typed = query.trim().replace(/\s+/g, " ");
  const needle = typed.toLowerCase();
  // Right after picking an option the box shows the full value; show the whole list then.
  const filtered = !needle || (onType ? !typing : needle === (value || "").toLowerCase()) ? options : options.filter((o) => o.toLowerCase().includes(needle));
  const exact = options.find((o) => o.toLowerCase() === needle);
  const canCreate = allowCreate && !!typed && !exact;
  const shown = filtered.slice(0, maxVisible);
  const rows = canCreate ? [...shown, typed] : shown; // same order as rendered below

  const choose = (next) => {
    onChange(next);
    setQuery(next);
    setTyping(false);
    setActive(-1);
    setOpen(false);
  };

  const onKeyDown = (e) => {
    if (e.key === "Escape" || e.key === "Tab") {
      setOpen(false);
      setActive(-1);
      setQuery(value || "");
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setOpen(true);
      if (open && rows.length) setActive((i) => (e.key === "ArrowDown" ? (i + 1) % rows.length : (i <= 0 ? rows.length : i) - 1));
    } else if (e.key === "Enter" && open) {
      e.preventDefault();
      if (rows[active]) choose(rows[active]);
      else if (exact) choose(exact);
      else if (onType) setOpen(false);
      else if (filtered.length === 1 && !canCreate) choose(filtered[0]);
    }
  };

  const rowClass = "block w-full px-3 py-2 text-left text-sm transition-colors hover:bg-primary/5";

  return (
    <div className="relative" ref={wrapRef}>
      <input
        id={id}
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && rows[active] ? `${listId}-${active}` : undefined}
        required={required}
        autoComplete="off"
        value={query}
        placeholder={placeholder}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          setTyping(true);
          setActive(-1);
          if (onType) onType(e.target.value);
          else if (!e.target.value.trim() && value) onChange("");
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        className="h-9 w-full rounded-md border border-input bg-card pl-3 pr-8 text-sm focus:border-primary focus:outline-none"
      />
      <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center pr-2 text-muted-foreground">
        <svg aria-hidden="true" className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </div>
      {open && (
        <ul ref={listRef} id={listId} role="listbox" className="absolute z-50 mt-1 max-h-56 w-full overflow-y-auto rounded-md border bg-popover shadow-lg">
          {shown.map((o, i) => (
            <li key={o} id={`${listId}-${i}`} data-active={i === active} role="option" aria-selected={o === value}>
              <button
                type="button"
                tabIndex={-1}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(o)}
                className={`${rowClass} ${o === value ? "bg-primary/5 font-medium text-primary" : "text-foreground"} ${i === active ? "bg-primary/10" : ""}`}
              >
                {o}
              </button>
            </li>
          ))}
          {filtered.length > shown.length && (
            <li className="px-3 py-2 text-xs italic text-muted-foreground">Showing {shown.length} of {filtered.length} -- type to narrow down</li>
          )}
          {filtered.length === 0 && !canCreate && (
            <li className="px-3 py-2 text-xs italic text-muted-foreground">{needle && options.length ? noMatchText : emptyText}</li>
          )}
          {canCreate && (
            <li id={`${listId}-${shown.length}`} data-active={active === shown.length} role="option" aria-selected="false" className={filtered.length ? "border-t" : ""}>
              <button
                type="button"
                tabIndex={-1}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(typed)}
                className={`${rowClass} font-medium text-primary ${active === shown.length ? "bg-primary/10" : ""}`}
              >
                {createLabel} &quot;{typed}&quot;
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
};

export default GroupCombobox;
