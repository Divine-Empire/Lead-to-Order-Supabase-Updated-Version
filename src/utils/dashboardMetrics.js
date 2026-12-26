// The dashboard's one request: lto_dashboard_sc_metrics (Database/77_dashboard_sc_metrics.sql), one row per SC.
import { useState, useEffect, useContext } from "react"
import { AuthContext } from "../App"
import supabase from "./supabase"

export const ALL_TIME_START = "2000-01-01" // the dashboard's "All time" range

// No start date = from the 1st of the end date's month (this month when that is empty too).
const monthStart = (endDate) => {
  const d = endDate ? new Date(endDate) : new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`
}

// Short-lived cache so coming back to the dashboard within a minute shows the
// numbers straight away. Keyed by the exact request, so a different user / date
// range never sees another's data.
const CACHE_TTL_MS = 60 * 1000
const cache = new Map()

// Admins and HODs see the whole team (and can pick one SC); everyone else sees only their own names.
// The job role wins over admin access: an SC with admin pages still gets an SC's dashboard.
const seesWholeTeam = (user, isAdmin) =>
  Boolean(user?.isHod || user?.jobRole === "admin" || (!user?.jobRole && isAdmin))

export function useDashboardMetrics({ startDate, endDate } = {}) {
  const { currentUser = null, isAdmin = () => false, getUsernamesToFilter = () => [] } = useContext(AuthContext) || {}
  const wholeTeam = seesWholeTeam(currentUser, isAdmin())
  const request = JSON.stringify({
    p_sc: wholeTeam ? null : getUsernamesToFilter(),
    p_from: startDate || monthStart(endDate),
    p_to: endDate || null,
  })

  const [state, setState] = useState({ scRows: null, isLoading: true, error: null })

  useEffect(() => {
    let cancelled = false
    const hit = cache.get(request)
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
      setState({ scRows: hit.rows, isLoading: false, error: null })
      return undefined
    }
    setState((s) => ({ ...s, isLoading: true, error: null }))
    supabase.rpc("lto_dashboard_sc_metrics", JSON.parse(request)).then(({ data, error }) => {
      if (!error) cache.set(request, { at: Date.now(), rows: data || [] })
      if (cancelled) return
      if (error) console.error("Error fetching dashboard metrics:", error)
      setState(error
        ? { scRows: null, isLoading: false, error: error.message || "Failed to load the dashboard." }
        : { scRows: data || [], isLoading: false, error: null })
    })
    return () => { cancelled = true }
  }, [request])

  return { ...state, wholeTeam }
}
