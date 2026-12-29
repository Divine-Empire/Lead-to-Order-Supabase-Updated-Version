import { useState } from "react"
import DashboardMetrics, { FieldSalesSection, FilterSelect } from "../../components/dashboard/DashboardMetrics"
import { useDashboardMetrics } from "../../utils/dashboardMetrics"

function Dashboard() {
  const [scFilter, setScFilter] = useState("all")
  const { scRows, isUpdating, error, tillDateRows, tillDateError, wholeTeam, fieldOnly, fieldRows, fieldError } = useDashboardMetrics()
  const scNames = (scRows || []).map((r) => r.sc).filter(Boolean)

  const scSelect = wholeTeam && <FilterSelect label="Sales coordinator" all="All SCs" names={scNames} value={scFilter} onChange={setScFilter} />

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
