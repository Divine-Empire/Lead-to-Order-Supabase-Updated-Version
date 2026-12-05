import { useState } from "react";
import ItemSearchMenu from "./ItemSearchMenu";

/**
 * Item name text field with a server-side search dropdown (ItemSearchMenu:
 * top 50 most-used on focus, then a DB search 300 ms after typing, limit 50).
 * The user can pick an item or keep typing a name that is not in the master.
 *
 * Props: id, value, onChange(name), required, placeholder, className
 */
export default function ItemNameInput({ id, value, onChange, required = false, placeholder = "Search or type item name", className = "" }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <input
        id={id}
        type="text"
        className={className}
        value={value}
        onChange={(e) => { onChange(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => { if (e.key === "Escape" || e.key === "Tab") setOpen(false); }}
        required={required}
        placeholder={placeholder}
        autoComplete="off"
        role="combobox"
        aria-expanded={open}
      />
      {open && (
        <ItemSearchMenu
          query={value}
          className="w-full min-w-[18rem]"
          onSelect={(it) => { onChange(it.item_name); setOpen(false); }}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}
