import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { AuthContext } from "../App";

// Auto-saves an unsaved quotation form to localStorage so a dropped connection
// or a failed save doesn't lose the user's typing. Used by both the Quotation
// and Series Quotation pages (kind = "normal" | "series").
//   snapshot   plain JSON object with everything to restore
//   hasContent false while the form is still blank (nothing worth saving)
//   enabled    false in view mode (?view=...) -- no draft handling at all
// Returns { pending, resume, discard, clear }: `pending` is the saved draft
// the user has not yet resumed or discarded (the page shows a prompt for it).
const VERSION = 1;
const MAX_AGE_MS = 24 * 60 * 60 * 1000; // 24 hours
const DEBOUNCE_MS = 500;

export function useQuotationDraft({ kind, snapshot, hasContent, enabled = true, onResume }) {
  const { showNotification = () => {}, currentUser = null } = useContext(AuthContext) || {};
  const who = typeof currentUser === "string" ? currentUser : currentUser?.username || currentUser?.full_name || currentUser?.name || "user";
  const key = `lto_quotation_draft:${kind}:${who}`;

  const [pending, setPending] = useState(null);
  const pendingRef = useRef(null);
  const warnedRef = useRef(false);
  const latest = useRef({ snapshot, hasContent });
  latest.current = { snapshot, hasContent };

  // Look for a draft once on mount; expired or foreign-version ones are dropped.
  useEffect(() => {
    if (!enabled) return;
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return;
      const draft = JSON.parse(raw);
      if (draft?.v !== VERSION || Date.now() - draft.savedAt > MAX_AGE_MS) {
        localStorage.removeItem(key);
        return;
      }
      pendingRef.current = draft;
      setPending(draft);
    } catch {
      localStorage.removeItem(key);
    }
  }, [key, enabled]);

  const write = useCallback(() => {
    const { snapshot: data, hasContent: filled } = latest.current;
    if (!filled) return;
    try {
      localStorage.setItem(key, JSON.stringify({ v: VERSION, savedAt: Date.now(), data }));
    } catch {
      if (!warnedRef.current) {
        warnedRef.current = true;
        showNotification("Draft auto-save failed.", "error");
      }
    }
  }, [key, showNotification]);

  // Debounced save on every change -- but not while an old draft is still
  // waiting for the user's decision (the blank form would overwrite it).
  const json = enabled && !pending ? JSON.stringify(snapshot) : null;
  useEffect(() => {
    if (json === null) return undefined;
    const t = setTimeout(write, DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [json, write]);

  // Flush right away when the tab is hidden or closed.
  useEffect(() => {
    if (!enabled) return undefined;
    const flush = () => { if (!pendingRef.current && document.visibilityState !== "visible") write(); };
    const flushClose = () => { if (!pendingRef.current) write(); };
    document.addEventListener("visibilitychange", flush);
    window.addEventListener("pagehide", flushClose);
    return () => {
      document.removeEventListener("visibilitychange", flush);
      window.removeEventListener("pagehide", flushClose);
    };
  }, [enabled, write]);

  const clear = useCallback(() => {
    try { localStorage.removeItem(key); } catch { /* nothing to clear */ }
  }, [key]);

  const resume = useCallback(() => {
    const draft = pendingRef.current;
    if (!draft) return;
    pendingRef.current = null;
    setPending(null);
    onResume?.(draft.data);
  }, [onResume]);

  const discard = useCallback(() => {
    if (!pendingRef.current) return; // already resumed
    pendingRef.current = null;
    setPending(null);
    clear();
  }, [clear]);

  return { pending, resume, discard, clear };
}
