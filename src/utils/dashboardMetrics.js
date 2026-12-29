// The dashboard's requests: lto_dashboard_sc_metrics (Database/77_dashboard_sc_metrics.sql) and
// lto_dashboard_orders_till_date (Database/81_dashboard_orders_till_date.sql), one row per SC, and
// lto_dashboard_field_sales (Database/80_dashboard_field_sales.sql), one row per field person plus a team row.
import { useEffect, useContext } from "react"
import { useQuery } from "@tanstack/react-query"
import { AuthContext, DASHBOARD_STORAGE_KEY } from "../App"
import supabase from "./supabase"

// Today in IST, as in the SQL. en-CA = yyyy-mm-dd. Received and lost orders are today's only.
export const todayIST = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" })

// The last numbers this user saw, shown while the new ones load. `request` holds the user and the
// date, so another user's or yesterday's numbers are never used.
const readSaved = (request) => {
  try {
    const saved = JSON.parse(localStorage.getItem(DASHBOARD_STORAGE_KEY))
    return saved?.request === request ? saved.rows : undefined
  } catch {
    return undefined
  }
}

// Admins and HODs see the whole team (and can pick one SC); everyone else sees only their own names.
// The job role wins over admin access: an SC with admin pages still gets an SC's dashboard.
const seesWholeTeam = (user, isAdmin) =>
  Boolean(user?.isHod || user?.jobRole === "admin" || (!user?.jobRole && isAdmin))

export function useDashboardMetrics() {
  const { currentUser = null, sessionChecked = true, isAdmin = () => false, getUsernamesToFilter = () => [] } = useContext(AuthContext) || {}
  const wholeTeam = seesWholeTeam(currentUser, isAdmin())
  // A field person has no SC numbers, only the Field Sales section.
  const fieldOnly = !wholeTeam && currentUser?.jobRole === "field_sales"
  const params = { p_sc: wholeTeam ? null : getUsernamesToFilter(), p_from: todayIST(), p_to: null }
  const request = JSON.stringify([currentUser?.loginId, params])

  // Starts while the session is still being checked; the numbers are handed out only after it.
  const { data, error, isFetching } = useQuery({
    queryKey: ["dashboardMetrics", request],
    queryFn: async () => {
      const { data: rows, error: rpcError } = await supabase.rpc("lto_dashboard_sc_metrics", params)
      if (rpcError) throw rpcError
      return rows || []
    },
    enabled: !fieldOnly,
    staleTime: 60 * 1000,
    refetchOnWindowFocus: true,
    initialData: () => readSaved(request),
    initialDataUpdatedAt: 0, // saved numbers are always refreshed
  })

  const tillDate = useQuery({
    // the date makes a page left open overnight ask again
    queryKey: ["dashboardTillDate", request],
    queryFn: async () => {
      const { data: rows, error: rpcError } = await supabase.rpc("lto_dashboard_orders_till_date", { p_sc: params.p_sc })
      if (rpcError) throw rpcError
      return rows || []
    },
    enabled: !fieldOnly,
    staleTime: 60 * 1000,
    refetchOnWindowFocus: true,
  })

  const persons = wholeTeam ? null : [currentUser?.fullName]
  const field = useQuery({
    queryKey: ["dashboardFieldSales", currentUser?.loginId, persons],
    queryFn: async () => {
      const { data: rows, error: rpcError } = await supabase.rpc("lto_dashboard_field_sales", { p_persons: persons })
      if (rpcError) throw rpcError
      return rows || []
    },
    enabled: wholeTeam || fieldOnly,
    staleTime: 60 * 1000,
    refetchOnWindowFocus: true,
  })

  useEffect(() => {
    if (!sessionChecked || !data) return
    try { localStorage.setItem(DASHBOARD_STORAGE_KEY, JSON.stringify({ request, rows: data })) } catch { /* storage unavailable */ }
  }, [sessionChecked, request, data])

  return {
    scRows: sessionChecked ? data : undefined,
    isUpdating: isFetching,
    error: isFetching || !error ? null : error.message || "Failed to load the dashboard.",
    tillDateRows: sessionChecked ? tillDate.data : undefined,
    tillDateError: tillDate.isFetching || !tillDate.error ? null : tillDate.error.message || "Failed to load the orders till date.",
    wholeTeam,
    fieldOnly,
    fieldRows: sessionChecked ? field.data : undefined,
    fieldError: field.isFetching || !field.error ? null : field.error.message || "Failed to load field sales.",
  }
}
