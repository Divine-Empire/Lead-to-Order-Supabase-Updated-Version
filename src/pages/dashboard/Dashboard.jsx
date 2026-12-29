import { useState } from "react"
import DashboardMetrics, { FieldSalesSection } from "../../components/dashboard/DashboardMetrics"
import { useDashboardMetrics } from "../../utils/dashboardMetrics"

function Dashboard() {
  const [scFilter, setScFilter] = useState("all")
  const { scRows, isUpdating, error, tillDateRows, tillDateError, wholeTeam, fieldOnly, fieldRows, fieldError } = useDashboardMetrics()
  const scNames = (scRows || []).map((r) => r.sc).filter(Boolean)

  const scSelect = wholeTeam && (
    <select
      aria-label="Sales coordinator"
      value={scFilter}
      onChange={(e) => setScFilter(e.target.value)}
      className="h-8 rounded-md border border-input bg-card px-2 text-xs focus:border-primary focus:outline-none"
    >
      <option value="all">All SCs</option>
      {scNames.map((name) => <option key={name} value={name}>{name}</option>)}
    </select>
  )

  const fieldSection = (wholeTeam || fieldOnly) && <FieldSalesSection rows={fieldRows} error={fieldError} wholeTeam={wholeTeam} />
  if (fieldOnly) return <section className="@container -m-4 overflow-hidden border-b md:-m-6" aria-label="Dashboard metrics">{fieldSection}</section>

  return (
    <DashboardMetrics
      scRows={scRows}
      isUpdating={isUpdating}
      error={error}
      tillDateRows={tillDateRows}
      tillDateError={tillDateError}
      toolbar={scSelect}
      wholeTeam={wholeTeam}
      scFilter={scFilter}
    >
      {fieldSection}
    </DashboardMetrics>
  )
}

export default Dashboard
