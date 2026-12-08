import supabase from "./supabase";
import { fetchAllRows } from "./fetchAllRows";

// Helpers around lto_client_contacts (the persons of a client company).
// lto_client_master no longer has client_name / client_mobile_number: read
// the persons through CONTACTS_EMBED + pickPrimary.

// PostgREST embed to append to a lto_client_master select.
export const CONTACTS_EMBED = "lto_client_contacts(person_name, mobile, email, is_primary, created_at)";

// Primary contact of an embedded list (falls back to the oldest person).
export const pickPrimary = (list) => {
  const rows = Array.isArray(list) ? list : [];
  return rows.find((c) => c.is_primary) || [...rows].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))[0] || null;
};

const digits = (v) => String(v || "").replace(/\D/g, "");
const sameMobile = (a, b) => {
  const x = digits(a);
  const y = digits(b);
  return x.length >= 6 && y.length >= 6 && x.slice(-10) === y.slice(-10);
};

// Map<client uuid, contact[]> for every client -- primary first. Used by the
// Leads / Enquiry forms to offer a person picker after a company is chosen.
export async function fetchContactsMap() {
  const { data, error } = await fetchAllRows(() =>
    supabase
      .from("lto_client_contacts")
      .select("client_id, person_name, mobile, email, designation, is_primary, created_at")
      .order("created_at", { ascending: true })
  );
  const map = new Map();
  if (error) {
    console.error("fetchContactsMap failed:", error);
    return map;
  }
  (data || []).forEach((c) => {
    if (!map.has(c.client_id)) map.set(c.client_id, []);
    map.get(c.client_id).push(c);
  });
  map.forEach((list) => list.sort((a, b) => Number(b.is_primary) - Number(a.is_primary)));
  return map;
}

// Records a person seen on a lead / enquiry / converted order against the
// client: same mobile -> fill blanks on that person; same name without a
// mobile -> add the mobile; otherwise add as a new person (primary only if
// the client has none yet). Never overwrites existing values.
export async function syncClientContact(clientUuid, { name, mobile, email } = {}) {
  const n = (name || "").trim();
  const m = (mobile || "").trim();
  const e = (email || "").trim();
  if (!clientUuid || (!n && !m)) return;
  try {
    const { data: existing, error } = await supabase
      .from("lto_client_contacts")
      .select("id, person_name, mobile, email, is_primary")
      .eq("client_id", clientUuid);
    if (error) throw error;
    const list = existing || [];

    const byMobile = m ? list.find((c) => sameMobile(c.mobile, m)) : null;
    const byName = !byMobile && n ? list.find((c) => !(c.mobile || "").trim() && (c.person_name || "").trim().toLowerCase() === n.toLowerCase()) : null;
    const match = byMobile || byName;

    if (match) {
      const patch = {};
      if (!(match.person_name || "").trim() && n) patch.person_name = n;
      if (!(match.mobile || "").trim() && m) patch.mobile = m;
      if (!(match.email || "").trim() && e) patch.email = e;
      if (Object.keys(patch).length) {
        const { error: upErr } = await supabase.from("lto_client_contacts").update(patch).eq("id", match.id);
        if (upErr) throw upErr;
      }
      return;
    }

    const { error: insErr } = await supabase.from("lto_client_contacts").insert([
      { client_id: clientUuid, person_name: n || null, mobile: m || null, email: e || null, is_primary: list.length === 0 },
    ]);
    if (insErr) throw insErr;
  } catch (err) {
    console.error("syncClientContact failed:", err);
  }
}

// Same, but resolves the client by company name (for call sites that only
// have the name, e.g. right after inserting a brand-new client).
export async function syncClientContactByCompany(companyName, person) {
  const name = (companyName || "").trim();
  if (!name) return;
  const { data } = await supabase.from("lto_client_master").select("uuid").ilike("company_name", name).limit(1);
  if (data && data[0]) await syncClientContact(data[0].uuid, person);
}
