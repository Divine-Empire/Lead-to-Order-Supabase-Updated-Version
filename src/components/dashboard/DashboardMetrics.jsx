// DashboardMetrics.jsx - follow-up cards with today's done/target circle, pipeline / conversion / lost cards, and the
// per-SC breakup for admins and HODs. Numbers: lto_dashboard_sc_metrics, one row per SC (scRows).

import { AlertCircleIcon } from "../Icons"

const FOLLOW_UPS = [
  {
    title: "Leads",
    cards: [
      { key: "lead_today", label: "Today's follow-ups", short: "Today" },
      { key: "lead_overdue", label: "Overdue follow-ups", short: "Overdue" },
      { key: "lead_new", label: "Not called ever", short: "Not called" },
    ],
  },
  {
    title: "Enquiries",
    cards: [
      { key: "enq_today", label: "Today's follow-ups", short: "Today" },
      { key: "enq_overdue", label: "Overdue follow-ups", short: "Overdue" },
      { key: "enq_new", label: "Not called ever", short: "Not called" },
    ],
  },
]
const ORDERS = [
  {
    title: "Pipeline",
    note: "Open now",
    cards: [
      { key: "pipeline_count", label: "Open enquiries / leads", short: "Open" },
      { key: "pipeline_value", label: "Value without tax", short: "Value", money: true },
    ],
  },
  {
    title: "Conversion",
    note: "Today",
    cards: [
      { key: "received_count", label: "Received orders", short: "Received" },
      { key: "received_value", label: "Received orders value", short: "Value", money: true },
    ],
  },
  {
    title: "Lost details",
    note: "Today",
    cards: [
      { key: "lost_count", label: "Lost orders", short: "Lost" },
      { key: "lost_value", label: "Lost orders value", short: "Value", money: true },
    ],
  },
]

const num = (n) => Number(n || 0).toLocaleString("en-IN")
const rupees = (n) => `₹${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`
const shortRupees = (n) => {
  const v = Number(n || 0)
  if (v >= 1e7) return `₹${(v / 1e7).toFixed(2)} Cr`
  if (v >= 1e5) return `₹${(v / 1e5).toFixed(2)} L`
  return rupees(v)
}
const sum = (rows, key) => rows.reduce((total, row) => total + Number(row[key] || 0), 0)

function DashboardMetrics({ scRows, isLoading, error, toolbar, wholeTeam, scFilter = "all" }) {
  const loaded = !isLoading && !error && Boolean(scRows)
  const allRows = scRows || []
  const rows = wholeTeam && scFilter !== "all" ? allRows.filter((r) => r.sc === scFilter) : allRows

  return (
    <section className="space-y-3 rounded-lg border bg-card p-4 shadow-sm" aria-label="Dashboard metrics">
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-3">
        <h1 className="text-base font-semibold text-foreground">Sales Coordinator&apos;s Dashboard</h1>
        {toolbar}
      </div>

      {error && !isLoading && (
        <div role="alert" className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          <AlertCircleIcon className="h-4 w-4 shrink-0" />
          <span>Unable to load dashboard metrics ({error}). Try refreshing the page.</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
        {FOLLOW_UPS.map((group) => (
          <section key={group.title} className="rounded-md border p-4">
            <h2 className="mb-3 text-sm font-semibold text-foreground">{group.title}</h2>
            <div className="grid grid-cols-3 gap-2">
              {group.cards.map((c) => (
                <TargetRing
                  key={c.key}
                  label={c.label}
                  loaded={loaded}
                  done={sum(rows, `${c.key}_done`)}
                  pending={sum(rows, `${c.key}_pending`)}
                />
              ))}
            </div>
          </section>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
        {ORDERS.map((group) => (
          <section key={group.title} className="rounded-md border p-4">
            <div className="mb-3 flex items-baseline justify-between gap-2">
              <h2 className="text-sm font-semibold text-foreground">{group.title}</h2>
              <span className="text-xs text-muted-foreground">{group.note}</span>
            </div>
            <div className="grid grid-cols-2 gap-3">
              {group.cards.map((o) => {
                const value = sum(rows, o.key)
                return (
                  <div key={o.key}>
                    <p className="text-xs text-muted-foreground">{o.label}</p>
                    {loaded ? (
                      <p className="mt-0.5 text-xl font-semibold leading-7 tabular-nums text-foreground" title={o.money ? rupees(value) : undefined}>
                        {o.money ? shortRupees(value) : num(value)}
                      </p>
                    ) : (
                      <Skeleton />
                    )}
                  </div>
                )
              })}
            </div>
          </section>
        ))}
      </div>

      {wholeTeam && loaded && rows.length > 0 && <TeamTable rows={rows} />}
    </section>
  )
}

const Skeleton = () => <div className="mt-1 h-6 w-14 animate-pulse rounded bg-secondary" role="status" aria-label="Loading" />

const RADIUS = 34
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

// done / target for today, where target = done + still pending.
function TargetRing({ label, loaded, done, pending }) {
  const target = done + pending
  const share = loaded && target > 0 ? done / target : 0
  return (
    <div className="flex flex-col items-center gap-1 text-center">
      <div className="relative h-20 w-20">
        <svg viewBox="0 0 80 80" className="h-full w-full -rotate-90" aria-hidden="true">
          <circle cx="40" cy="40" r={RADIUS} fill="none" strokeWidth="6" className="stroke-secondary" />
          {share > 0 && (
            <circle
              cx="40" cy="40" r={RADIUS} fill="none" strokeWidth="6" strokeLinecap="round"
              strokeDasharray={`${share * CIRCUMFERENCE} ${CIRCUMFERENCE}`}
              className={share === 1 ? "stroke-success" : "stroke-primary"}
            />
          )}
        </svg>
        <span className="absolute inset-0 flex items-center justify-center text-xs font-semibold tabular-nums text-foreground">
          {loaded ? <span aria-label={`${done} done out of ${target}`}>{done}/{target}</span> : <Skeleton />}
        </span>
      </div>
      <p className="text-xs font-medium text-foreground">{label}</p>
      {loaded && <p className="text-xs text-muted-foreground">{target === 0 ? "Nothing due" : `${num(pending)} pending`}</p>}
    </div>
  )
}

function TeamTable({ rows }) {
  const cards = FOLLOW_UPS.flatMap((g) => g.cards)
  const orders = ORDERS.flatMap((g) => g.cards)
  const th = "whitespace-nowrap border-b px-3 py-2 font-medium text-muted-foreground"
  const td = "whitespace-nowrap border-b px-3 py-2 text-right tabular-nums"
  return (
    <section className="rounded-md border p-4" aria-labelledby="team-breakup">
      <h2 id="team-breakup" className="text-sm font-semibold text-foreground">Team breakup</h2>
      <p className="mb-3 text-xs text-muted-foreground">Follow-ups show done today / target of today. Pipeline is open now; conversion and lost are for today.</p>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr>
              <th scope="col" rowSpan={2} className={`${th} text-left align-bottom`}>SC</th>
              {[...FOLLOW_UPS, ...ORDERS].map((g) => <th key={g.title} scope="colgroup" colSpan={g.cards.length} className={`${th} text-center`}>{g.title}</th>)}
            </tr>
            <tr>
              {cards.map((c) => <th key={c.key} scope="col" className={`${th} text-right`}>{c.short}</th>)}
              {orders.map((o) => <th key={o.key} scope="col" className={`${th} text-right`}>{o.short}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.sc || "none"}>
                <th scope="row" className="whitespace-nowrap border-b px-3 py-2 text-left font-medium text-foreground">{r.sc || "No SC assigned"}</th>
                {cards.map((c) => {
                  const done = Number(r[`${c.key}_done`])
                  return <td key={c.key} className={td}>{done}/{done + Number(r[`${c.key}_pending`])}</td>
                })}
                {orders.map((o) => (
                  <td key={o.key} className={td} title={o.money ? rupees(r[o.key]) : undefined}>{o.money ? shortRupees(r[o.key]) : num(r[o.key])}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

export default DashboardMetrics
