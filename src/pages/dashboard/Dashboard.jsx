import { useState } from "react"
import DashboardMetrics from "../../components/dashboard/DashboardMetrics"
import { useDashboardMetrics, ALL_TIME_START } from "../../utils/dashboardMetrics"

const pad = (n) => String(n).padStart(2, "0")
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

// Quick ranges. "This month" is the default. Each returns [start, end].
const PRESETS = [
  { id: "this", label: "This month", range: () => ["", ""] },
  {
    id: "last",
    label: "Last month",
    range: () => {
      const n = new Date()
      return [ymd(new Date(n.getFullYear(), n.getMonth() - 1, 1)), ymd(new Date(n.getFullYear(), n.getMonth(), 0))]
    },
  },
  {
    id: "30",
    label: "Last 30 days",
    range: () => {
      const n = new Date()
      return [ymd(new Date(n.getFullYear(), n.getMonth(), n.getDate() - 29)), ymd(n)]
    },
  },
  { id: "all", label: "All time", range: () => [ALL_TIME_START, ""] },
]

function Dashboard() {
  const [startDate, setStartDate] = useState("")
  const [endDate, setEndDate] = useState("")
  const [scFilter, setScFilter] = useState("all")
  const rangeInvalid = Boolean(startDate && endDate && endDate < startDate)
  // An invalid range (end before start) is not sent; the dashboard shows this month.
  const { scRows, isLoading, error, wholeTeam } = useDashboardMetrics({
    startDate: rangeInvalid ? undefined : startDate || undefined,
    endDate: rangeInvalid ? undefined : endDate || undefined,
  })

  const activePreset = PRESETS.find((p) => {
    const [s, e] = p.range()
    return s === startDate && e === endDate
  })?.id

  const rangeHint = rangeInvalid
    ? "End date is before the start date, so this month is shown."
    : "Lost and received orders follow this range; the follow-up cards are always for today."

  const scNames = (scRows || []).map((r) => r.sc).filter(Boolean)
  // Keep the picked SC listed even when a new date range has no row for them.
  const scOptions = scFilter === "all" || scNames.includes(scFilter) ? scNames : [...scNames, scFilter]

  const dateFilter = (
    <div className="flex flex-wrap items-center gap-2" title={rangeHint}>
      {wholeTeam && (
        <select
          aria-label="Sales coordinator"
          value={scFilter}
          onChange={(e) => setScFilter(e.target.value)}
          className="h-8 rounded-md border border-input bg-card px-2 text-xs focus:border-primary focus:outline-none"
        >
          <option value="all">All SCs</option>
          {scOptions.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
      )}
      <div className="inline-flex h-8 overflow-hidden rounded-md border border-input bg-card" role="group" aria-label="Quick range">
        {PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            aria-pressed={activePreset === p.id}
            onClick={() => { const [s, e] = p.range(); setStartDate(s); setEndDate(e) }}
            className={`px-2.5 text-xs font-medium transition-colors ${
              activePreset === p.id ? "bg-primary/10 text-primary" : "text-foreground hover:bg-accent"
            }`}
          >
            {p.label}
          </button>
        ))}
      </div>
      <input
        id="dash-from"
        type="date"
        aria-label="From date"
        value={startDate}
        max={endDate || undefined}
        onChange={(e) => setStartDate(e.target.value)}
        className="h-8 w-[8.5rem] rounded-md border border-input bg-card px-2 text-xs focus:border-primary focus:outline-none"
      />
      <span className="text-xs text-muted-foreground" aria-hidden="true">to</span>
      <input
        id="dash-to"
        type="date"
        aria-label="To date"
        value={endDate}
        min={startDate || undefined}
        onChange={(e) => setEndDate(e.target.value)}
        className="h-8 w-[8.5rem] rounded-md border border-input bg-card px-2 text-xs focus:border-primary focus:outline-none"
      />
      {rangeInvalid && <p role="alert" className="basis-full text-right text-xs text-destructive">{rangeHint}</p>}
    </div>
  )

  return (
    <DashboardMetrics
      scRows={scRows}
      isLoading={isLoading}
      error={error}
      toolbar={dateFilter}
      wholeTeam={wholeTeam}
      scFilter={scFilter}
    />
  )
}

export default Dashboard
