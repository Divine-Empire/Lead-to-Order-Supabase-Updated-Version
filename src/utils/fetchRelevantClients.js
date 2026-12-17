import supabase from "./supabase";

// All isRelevant client-master rows for a dropdown, 500 per request. One head
// count first, then every page in parallel (the old loop fetched them one after
// another). Ordered by uuid so parallel pages never overlap or skip rows.
// A failed page is logged and skipped, like the old loop's partial result.
export async function fetchRelevantClients(columns) {
  const step = 500;
  const { count, error: countErr } = await supabase
    .from("lto_client_master").select("uuid", { count: "exact", head: true }).eq("isRelevant", true);
  if (countErr) {
    console.error("Error counting client_master:", countErr);
    return [];
  }
  const pages = await Promise.all(
    Array.from({ length: Math.ceil((count || 0) / step) }, (_, i) =>
      supabase.from("lto_client_master").select(columns).eq("isRelevant", true).order("uuid").range(i * step, i * step + step - 1)
    )
  );
  return pages.flatMap(({ data, error }) => {
    if (error) console.error("Error fetching client_master chunk:", error);
    return data || [];
  });
}
