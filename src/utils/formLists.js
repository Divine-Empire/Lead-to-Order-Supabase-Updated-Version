import { useQuery } from "@tanstack/react-query";
import supabase from "./supabase";
import { fetchAllRows } from "./fetchAllRows";

// Dropdown values + client list shared by the New Lead, New Enquiry and Call
// Tracker forms: fetched once, cached, and reused when another form opens.

const CATEGORIES = [
  "lead_receiver_name", "lead_source", "state", "credit_days", "designation", "nob", "sales_type",
  "enquiry_approach", "lead_assign_to", "what_did_customer_say",
];

async function fetchDropdowns() {
  const { data, error } = await supabase.from("lto_dropdown").select("category, value").in("category", CATEGORIES);
  if (error) throw error;
  return Object.fromEntries(CATEGORIES.map((c) => [c, uniqueSorted(data.filter((r) => r.category === c).map((r) => r.value))]));
}

async function fetchClients() {
  const { data, error } = await fetchAllRows(
    () => supabase
      .from("lto_client_master")
      .select("uuid, company_name, company_group_name, state, state_code, billing_address, gst_number, sc_name, crm_name, sales_type, credit_days, credit_limit, isRelevant")
      .order("uuid"),
    4 // ~3,900 clients today; more than 4,000 just takes a second round
  );
  if (error) throw error;
  return data;
}

const relevantOnly = (clients) => clients.filter((c) => c.isRelevant !== false);

export const FORM_CLIENTS_KEY = ["formClients"];
export const useFormDropdowns = () => useQuery({ queryKey: ["formDropdowns"], queryFn: fetchDropdowns });
// Relevant clients only, unless includeNotRelevant.
export const useFormClients = ({ includeNotRelevant = false, enabled = true } = {}) =>
  useQuery({ queryKey: FORM_CLIENTS_KEY, queryFn: fetchClients, select: includeNotRelevant ? undefined : relevantOnly, enabled });

const norm = (v) => (v || "").trim().toLowerCase();
export const uniqueSorted = (list) => [...new Set(list.map((v) => (v || "").trim()).filter(Boolean))].sort();
// Clients of one group; all of them when no group is chosen.
export const clientsOfGroup = (clients, group) => (clients || []).filter((c) => !norm(group) || norm(c.company_group_name) === norm(group));
export const findClient = (clients, companyName) => (clients || []).find((c) => norm(c.company_name) === norm(companyName));
