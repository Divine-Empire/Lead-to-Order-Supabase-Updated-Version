import { useState } from "react";
import { cleanDecimal } from "../utils/cleanDecimal";

// Non-negative number box, up to 3 decimals. onChange gets a number (0 when empty).
// Typing past `max` is ignored.
// The typed text is kept until blur, so "0." or "1.0" are not wiped while typing.
export default function DecimalInput({ value, onChange, max = Infinity, ...props }) {
  const [draft, setDraft] = useState(null);
  return (
    <input
      {...props}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      value={draft ?? (value || "")}
      onChange={(e) => {
        const text = cleanDecimal(e.target.value);
        if (text === null) return;
        // An old value above max can still be lowered step by step.
        if (Number(text) > max && Number(text) >= Number(value || 0)) return;
        setDraft(text);
        onChange(Number(text) || 0);
      }}
      onBlur={() => setDraft(null)}
    />
  );
}
