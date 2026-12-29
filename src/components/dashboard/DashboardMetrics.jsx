// DashboardMetrics.jsx - orders till date, follow-up cards with today's done/target circle, pipeline / conversion / lost cards,
// this month against last month, and the
// per-SC breakup for admins and HODs. Numbers: lto_dashboard_sc_metrics, one row per SC (scRows).

import { useContext, useDeferredValue, useEffect, useMemo, useRef, useState } from "react"
import { Link } from "react-router-dom"
import { AuthContext } from "../../App"
import { AlertCircleIcon } from "../Icons"
import { todayIST } from "../../utils/dashboardMetrics"

// The theme's success colour is a dark olive that reads as grey when tinted, so green is emerald here.
const TONES = {
  green: { text: "text-emerald-700", stroke: "stroke-emerald-500", soft: "bg-emerald-50", pill: "bg-emerald-100 text-emerald-800" },
  amber: { text: "text-warning-foreground", stroke: "stroke-warning", soft: "bg-warning/15", pill: "bg-warning/15 text-warning-foreground" },
  red: { text: "text-destructive", stroke: "stroke-destructive", soft: "bg-destructive/5", pill: "bg-destructive/10 text-destructive" },
  blue: { text: "text-blue-700", soft: "bg-blue-50" },
  none: { text: "text-foreground", stroke: "stroke-primary", soft: "bg-card", pill: "bg-secondary text-muted-foreground" },
}
// Share of today's target that is done.
const progressTone = (done, target) => {
  if (target === 0) return "none"
  const share = done / target
  return share >= 0.8 ? "green" : share >= 0.4 ? "amber" : "red"
}

// `due` = the date filter that lists the pending rows of the card, on the Pending tab of its group's `page`.
const FOLLOW_UPS = [
  {
    title: "Leads",
    page: "call-tracker",
    cards: [
      { key: "lead_today", label: "Today's follow-ups", short: "Today", due: "today" },
      { key: "lead_overdue", label: "Overdue follow-ups", short: "Overdue", due: "overdue" },
      { key: "lead_new", label: "Not called ever", short: "Not called", due: "first-call-pending" },
    ],
  },
  {
    title: "Enquiries",
    page: "enquiry-tracker",
    cards: [
      { key: "enq_today", label: "Today's follow-ups", short: "Today", due: "today" },
      { key: "enq_overdue", label: "Overdue follow-ups", short: "Overdue", due: "overdue" },
      { key: "enq_new", label: "Not called ever", short: "Not called", due: "first-call-pending" },
    ],
  },
]
const ORDERS = [
  {
    title: "Pipeline",
    tone: "amber",
    note: "Open now",
    cards: [
      { key: "pipeline_count", label: "Open enquiries / leads", short: "Open" },
      { key: "pipeline_value", label: "Value without tax", short: "Value", money: true },
    ],
  },
  {
    title: "Conversion",
    tone: "green",
    note: "Today",
    cards: [
      { key: "received_count", label: "Received orders", short: "Received" },
      { key: "received_value", label: "Received orders value", short: "Value", money: true },
    ],
  },
  {
    title: "Lost details",
    tone: "red",
    note: "Today",
    cards: [
      { key: "lost_count", label: "Lost orders", short: "Lost" },
      { key: "lost_value", label: "Lost orders value", short: "Value", money: true },
    ],
  },
]
// The cards split the pipeline by the day the enquiry or lead was created; the Team breakup table keeps its total.
const pipelineCard = (title, note, tone, key) => ({
  title,
  tone,
  note,
  cards: [
    { key: `${key}_count`, label: "Open now", short: "Open" },
    { key: `${key}_value`, label: "Value without tax", short: "Value", money: true },
  ],
})
const ORDER_CARDS = [
  pipelineCard("Pipeline (hot)", "Last 60 days", "red", "recent"),
  pipelineCard("Pipeline (cold)", "Over 60 days", "blue", "older"),
  ...ORDERS.filter((g) => g.title !== "Pipeline"),
]

// Orders by the day they were received. The dates match lto_dashboard_orders_till_date: the year stops at the end of
// last month, the month stops yesterday, the week includes today.
const tillDateGroups = () => {
  const [y, m, day] = todayIST().split("-").map(Number)
  const label = (d) => `${d.getDate()} ${d.toLocaleString("en-IN", { month: "short" })}`
  const monday = new Date(y, m - 1, day - ((new Date(y, m - 1, day).getDay() + 6) % 7))
  const group = (title, key, note) => ({
    title,
    tone: "none",
    note,
    cards: [
      { key: `${key}_count`, label: "Orders received" },
      { key: `${key}_value`, label: "Value without tax", money: true },
    ],
  })
  return [
    group("Year till Date", "ytd", m === 4 ? "Starts next month" : `1 Apr – ${label(new Date(y, m - 1, 0))}`),
    group("Month till Date", "mtd", day === 1 ? "Starts tomorrow" : `1 – ${label(new Date(y, m - 1, day - 1))}`),
    group("Week till Date", "wtd", `${label(monday)} – today`),
  ]
}

// The visit types come with the numbers (visit_types of lto_dashboard_field_sales), so a new type needs no change here.
const fieldSalesGroups = (visitTypes) => [
  {
    title: "Today's enquiries",
    tone: "none",
    note: "Received",
    cards: [
      { key: "today_count", label: "Enquiries", short: "Enquiries" },
      { key: "today_value", label: "Value without tax", short: "Value", money: true },
    ],
  },
  {
    title: "Today's quotations",
    tone: "none",
    note: "Assigned",
    cards: [
      { key: "quote_count", label: "Quotations", short: "Quotations" },
      { key: "quote_value", label: "Value without tax", short: "Value", money: true },
    ],
  },
  {
    title: "This week's visits",
    tone: "none",
    note: "Mon – today",
    cards: [
      { key: "visit_count", label: "Total visits", short: "Total" },
      ...visitTypes.map((type) => ({ key: type, label: type, short: type, part: true })),
    ],
  },
  {
    title: "Assigned visits",
    tone: "none",
    note: "Mon – today",
    cards: [{ key: "assigned_visit_count", label: "Assigned", short: "Assigned" }],
  },
  ...ORDER_CARDS,
]

// month_* = 1st of this month till today, prev_* = the same days of last month.
const MONTHLY = [
  { key: "leads", label: "Total leads" },
  { key: "moved", label: "Leads moved to Enquiry Tracker" },
  { key: "received_count", label: "Orders received" },
  { key: "received_value", label: "Orders value without tax", money: true },
]

const num = (n) => Number(n || 0).toLocaleString("en-IN")
const rupees = (n) => `₹${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`
const shortRupees = (n) => {
  const v = Number(n || 0)
  if (v >= 1e7) return `₹${(v / 1e7).toFixed(2)} Cr`
  if (v >= 1e5) return `₹${(v / 1e5).toFixed(2)} L`
  return rupees(v)
}
// "1-26 Dec" and the same days of last month, cut to its last day (31 Mar -> 1-28 Feb), as in the SQL.
const monthRanges = () => {
  const [y, m, day] = todayIST().split("-").map(Number)
  const label = (d) => `1–${d.getDate()} ${d.toLocaleString("en-IN", { month: "short" })}`
  const prevLast = new Date(y, m - 1, 0).getDate()
  return { month: label(new Date(y, m - 1, day)), prev: label(new Date(y, m - 2, Math.min(day, prevLast))) }
}
const NO_ROWS = []
// The page with the rows behind a card's pending number; no names = every SC.
const rowsLink = (page, card, names) => `/${page}?${new URLSearchParams([["due", card.due], ...names.map((name) => ["sc", name])])}`
// The wide tables: every group of columns starts with a line from its heading to the last row, and its headings
// carry the colour of the group's card above (Pipeline, which has two cards, has its own).
const GROUP_EDGE = "border-l-2 border-l-muted-foreground/40"
const groupTint = (tone) => (tone ? TONES[tone].soft : "bg-secondary")
const groupColumns = (groups) => groups.flatMap((g) => g.cards.map((c, i) => ({ ...c, tone: g.tone, page: g.page, edge: i === 0 ? GROUP_EDGE : "" })))
const sum = (rows, key) => rows.reduce((total, row) => total + Number(row[key] || 0), 0)

function DashboardMetrics({ scRows, isUpdating, error, tillDateRows, tillDateError, toolbar, wholeTeam, scFilter = "all", children }) {
  const { canAccess = () => false } = useContext(AuthContext) || {}
  const linkFor = (page, card, names) => (canAccess(page) ? rowsLink(page, card, names) : undefined)
  const loaded = Boolean(scRows)
  const [rows, tillDate] = useMemo(
    () => [scRows, tillDateRows].map((all) => (all || []).filter((r) => !wholeTeam || scFilter === "all" || r.sc === scFilter)),
    [scRows, tillDateRows, wholeTeam, scFilter]
  )
  // An SC with admin pages sees only their own numbers here but every SC's leads there, so the link names them.
  const linkNames = wholeTeam && scFilter === "all" ? NO_ROWS : rows.map((r) => r.sc)
  // The totals paint first, the per-SC tables right after.
  const tableRows = useDeferredValue(wholeTeam ? rows : NO_ROWS, NO_ROWS)

  return (
    // No padding: the cards fill the master card, the 1px gaps over the border colour draw the dividers.
    // grid-cols-1 keeps the column at the card's width; without it the wide tables stretch it.
    // The negative margin cancels the page padding of <main> (App.jsx), so the dashboard runs edge to edge.
    <section className="@container -m-4 grid grid-cols-1 gap-px overflow-hidden border-b bg-border md:-m-6" aria-label="Dashboard metrics">
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-3 bg-card px-4 py-3">
        <div>
          <h1 className="text-base font-semibold text-foreground">Sales Coordinator&apos;s Dashboard</h1>
          <p className="text-xs text-muted-foreground">
            Follow-ups done today:{" "}
            <span className={TONES.green.text}>● 80% or more</span>{" "}
            <span className="whitespace-nowrap text-foreground"><span className="text-warning">●</span> 40–79%</span>{" "}
            <span className={TONES.red.text}>● below 40%</span>
          </p>
        </div>
        <div className="flex items-center">
          <span role="status" className="text-xs text-muted-foreground not-empty:mr-3">{loaded && isUpdating ? "Updating…" : ""}</span>
          {toolbar}
        </div>
      </div>

      {error && (
        <div role="alert" className="bg-card">
          <p className="flex items-center gap-2 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            <AlertCircleIcon className="h-4 w-4 shrink-0" />
            <span>Unable to load dashboard metrics ({error}). {loaded && "These are the last loaded numbers. "}Try refreshing the page.</span>
          </p>
        </div>
      )}

      {tillDateError && (
        <p role="alert" className="bg-card px-4 py-3 text-sm text-destructive">Unable to load the orders till date ({tillDateError}). Try refreshing the page.</p>
      )}
      <TotalCards groups={tillDateGroups()} rows={tillDate} loaded={Boolean(tillDateRows)} columns="@4xl:grid-cols-3" />

      <div className="grid grid-cols-1 gap-px @4xl:grid-cols-2">
        {FOLLOW_UPS.map((group) => (
          <section key={group.title} className="bg-card p-4">
            <h2 className="mb-3 text-sm font-semibold text-foreground">{group.title}</h2>
            <div className="grid grid-cols-3 gap-2">
              {group.cards.map((c) => (
                <TargetRing
                  key={c.key}
                  label={c.label}
                  loaded={loaded}
                  done={sum(rows, `${c.key}_done`)}
                  pending={sum(rows, `${c.key}_pending`)}
                  to={linkFor(group.page, c, linkNames)}
                />
              ))}
            </div>
          </section>
        ))}
      </div>

      <TotalCards groups={ORDER_CARDS} rows={rows} loaded={loaded} columns="@xl:grid-cols-2 @4xl:grid-cols-4" />

      <MonthlyCard rows={rows} tableRows={tableRows} loaded={loaded} />

      {tableRows.length > 0 && <TeamTable rows={tableRows} linkFor={linkFor} />}

      {children}
    </section>
  )
}

// Coloured cards with a count and its full rupee value, summed over the rows. Cards marked `part` split the count
// before them and are a small list beside it.
function TotalCards({ groups, rows, loaded, columns }) {
  return (
    <div className={`grid grid-cols-1 gap-px ${columns}`}>
      {groups.map((group) => (
        <section key={group.title} className="bg-card">
         <div className={`h-full p-4 ${TONES[group.tone].soft}`}>
          <div className="mb-3 flex items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-foreground">{group.title}</h2>
            <span className="text-xs text-muted-foreground">{group.note}</span>
          </div>
          <div className={`grid gap-3 ${group.cards.some((o) => o.part) ? "grid-cols-[auto_1fr]" : "grid-cols-[2fr_3fr] items-end"}`}>
            {group.cards.filter((o) => !o.part).map((o) => {
              const value = sum(rows, o.key)
              return (
                <div key={o.key}>
                  <p className="text-xs text-muted-foreground">{o.label}</p>
                  <CardNumber value={value} money={o.money} tone={group.tone} loaded={loaded} />
                </div>
              )
            })}
            {loaded && group.cards.some((o) => o.part) && (
              <dl className="text-xs text-muted-foreground">
                {group.cards.filter((o) => o.part).map((o) => (
                  <div key={o.key} className="flex justify-between gap-2">
                    <dt>{o.label}</dt>
                    <dd className="font-medium tabular-nums text-foreground">{num(sum(rows, o.key))}</dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
         </div>
        </section>
      ))}
    </div>
  )
}

function CardNumber({ value, money, tone, loaded }) {
  if (!loaded) return <Skeleton />
  return (
    <p className={`mt-0.5 text-xl font-semibold leading-7 tabular-nums @4xl:text-base @4xl:leading-7 @6xl:text-xl ${value > 0 ? TONES[tone].text : "text-foreground"}`}>
      <CountUp value={value} format={money ? rupees : num} />
    </p>
  )
}

export function FilterSelect({ label, all, names, value, onChange }) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="h-8 rounded-md border border-input bg-card px-2 text-xs focus:border-primary focus:outline-none"
    >
      <option value="all">{all}</option>
      {names.map((name) => <option key={name} value={name}>{name}</option>)}
    </select>
  )
}

// Rows of lto_dashboard_field_sales; the row without a person is the team total, where a shared enquiry counts once.
export function FieldSalesSection({ rows, error, wholeTeam }) {
  const all = (rows || NO_ROWS).map((r) => ({ ...r.visit_types, ...r }))
  const [picked, setPicked] = useState("all")
  const names = all.map((r) => r.person).filter(Boolean)
  // someone who left the list since they were picked: back to everyone
  const person = names.includes(picked) ? picked : "all"
  const people = wholeTeam ? all.filter((r) => r.person && (person === "all" || r.person === person)) : NO_ROWS
  const total = all.filter((r) => r.person === (person === "all" ? "" : person))
  const groups = fieldSalesGroups(Object.keys(total[0]?.visit_types || {}))
  const columns = groupColumns(groups)
  const th = "border-b px-3 align-bottom py-2 font-medium text-muted-foreground"
  const groupTh = `px-3 pt-2 text-center align-bottom font-semibold text-foreground ${GROUP_EDGE}`
  return (
    <section className="grid grid-cols-1 gap-px bg-border" aria-labelledby="field-sales">
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-3 bg-card px-4 py-3">
        <h2 id="field-sales" className="text-base font-semibold text-foreground">Field Sales&apos; Dashboard</h2>
        {wholeTeam && <FilterSelect label="Field person" all="All field persons" names={names} value={person} onChange={setPicked} />}
      </div>
      {error && (
        <p role="alert" className="bg-card px-4 py-3 text-sm text-destructive">Unable to load field sales numbers ({error}). Try refreshing the page.</p>
      )}
      <TotalCards groups={groups} rows={total} loaded={Boolean(rows)} columns="@xl:grid-cols-2 @4xl:grid-cols-4" />
      {people.length > 0 && (
        <div className="bg-card p-4">
          <ScCards rows={people}>
            {(r) => (
              <dl className="grid grid-cols-2 gap-2">
                {groups.map((g) => (
                  <div key={g.title}>
                    <dt className="text-muted-foreground">{g.title}</dt>
                    {g.cards.filter((c) => !c.part).map((c) => (
                      <dd key={c.key} className={`tabular-nums ${Number(r[c.key]) > 0 ? TONES[g.tone].text : "text-muted-foreground"}`}>
                        {c.money ? shortRupees(r[c.key]) : num(r[c.key])}
                      </dd>
                    ))}
                  </div>
                ))}
              </dl>
            )}
          </ScCards>
          <div className="hidden overflow-x-auto @2xl:block">
            <table className="w-full text-xs">
              <thead>
                <tr>
                  <th scope="col" rowSpan={2} className={`${th} sticky left-0 bg-card text-left`}>Field person</th>
                  {groups.map((g) => <th key={g.title} scope="colgroup" colSpan={g.cards.length} className={`${groupTh} ${groupTint(g.tone)}`}>{g.title}</th>)}
                </tr>
                <tr>{columns.map((c) => <th key={c.key} scope="col" className={`${th} text-right ${c.edge} ${groupTint(c.tone)}`}>{c.short}</th>)}</tr>
              </thead>
              <tbody>
                {people.map((r) => (
                  <tr key={r.person} className="hover:bg-secondary/60">
                    <th scope="row" className="sticky left-0 whitespace-nowrap border-b bg-card px-3 py-2 text-left font-medium text-foreground">{r.person}</th>
                    {columns.map((c) => (
                      <td key={c.key} className={`whitespace-nowrap border-b px-3 py-2 text-right tabular-nums ${c.edge} ${Number(r[c.key]) > 0 ? TONES[c.tone].text : "text-muted-foreground"}`} title={c.money ? rupees(r[c.key]) : undefined}>
                        {c.money ? shortRupees(r[c.key]) : num(r[c.key])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">An enquiry or visit assigned to several people counts for each of them, but only once in the total.</p>
        </div>
      )}
    </section>
  )
}

const COUNT_UP_MS = 1500
// Counts from 0 to the value while the element with the ref is on screen, and from the number shown when the value
// changes later. Leaving the screen before the end starts it over: Field Sales is on screen for a moment until the
// tables above it are drawn.
function useCountUp(value) {
  const [shown, setShown] = useState(0)
  const [seen, setSeen] = useState(false)
  const current = useRef(0)
  const ref = useRef(null)
  useEffect(() => {
    const observer = new IntersectionObserver((entries) => setSeen(entries.at(-1).isIntersecting))
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (current.current === value) return
    if (!seen) {
      current.current = 0
      return
    }
    const from = current.current
    const duration = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : COUNT_UP_MS
    const start = performance.now()
    let frame
    const step = () => {
      const passed = performance.now() - start
      // fast first, slowing down into the final number
      current.current = passed >= duration ? value : Math.round(value - (value - from) * (1 - passed / duration) ** 3)
      setShown(current.current)
      if (passed < duration) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [seen, value])
  return [ref, shown]
}

// The final number holds the width (nothing beside it moves) and is what screen readers get.
function CountUp({ value, format }) {
  const [ref, shown] = useCountUp(value)
  return (
    <span ref={ref} className="relative inline-block">
      <span className="opacity-0">{format(value)}</span>
      <span aria-hidden="true" className="absolute inset-y-0 left-0 select-none whitespace-nowrap">{format(shown)}</span>
    </span>
  )
}

const LINK = "transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"

const Skeleton = () => <div className="mt-1 h-6 w-14 animate-pulse rounded bg-secondary" role="status" aria-label="Loading" />

const RADIUS = 34
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

// done / target for today, where target = done + still pending. With `to` it opens the pending ones.
function TargetRing({ label, loaded, done, pending, to }) {
  const target = done + pending
  const [ref, count] = useCountUp(loaded ? done : 0)
  // capped: after an SC switch the count comes down from the other SC's number
  const shown = Math.min(count, target)
  const share = target > 0 ? shown / target : 0
  const tone = TONES[loaded ? progressTone(done, target) : "none"]
  const [Box, link] = to && loaded && pending > 0 ? [Link, { to, title: "Show the pending follow-ups" }] : ["div", {}]
  return (
    <Box {...link} className={`flex flex-col items-center gap-1 rounded-md text-center ${link.to ? `group ${LINK}` : ""}`}>
      <div ref={ref} className="relative h-20 w-20 @2xl:h-24 @2xl:w-24">
        <svg viewBox="0 0 80 80" className="h-full w-full -rotate-90" aria-hidden="true">
          <circle cx="40" cy="40" r={RADIUS} fill="none" strokeWidth="6" className="stroke-secondary" />
          <circle
            cx="40" cy="40" r={RADIUS} fill="none" strokeWidth="6" strokeLinecap="round"
            strokeDasharray={`${share * CIRCUMFERENCE} ${CIRCUMFERENCE}`}
            className={share > 0 ? tone.stroke : "opacity-0"}
          />
        </svg>
        <span className={`absolute inset-0 flex items-center justify-center font-bold tabular-nums ${`${done}/${target}`.length > 6 ? "text-xs @2xl:text-sm" : "text-sm @2xl:text-lg"} ${tone.text}`}>
          {loaded ? <span role="img" aria-label={`${done} done out of ${target}`}>{shown}/{target}</span> : <Skeleton />}
        </span>
      </div>
      <p className="text-xs font-medium text-foreground">{label}</p>
      {loaded && <p className={`rounded-full px-2 py-0.5 text-xs font-semibold group-hover:underline ${tone.pill}`}>{target === 0 ? "Nothing due" : `${num(pending)} pending`}</p>}
    </Box>
  )
}

// Change against last month: green up, red down.
function Change({ now, before }) {
  if (!now && !before) return null
  if (now === before) return <span className={`rounded-full px-1.5 py-0.5 text-xs ${TONES.none.pill}`}>No change</span>
  const up = now > before
  // Nothing last month: there is no percentage to give.
  const text = before === 0 ? "New" : `${num(Math.round((Math.abs(now - before) / before) * 100))}%`
  return (
    // relative: keeps the sr-only text inside the table's scroll box, else it widens the whole page
    <span className={`relative whitespace-nowrap rounded-full px-1.5 py-0.5 text-xs font-medium ${TONES[up ? "green" : "red"].pill}`}>
      <span aria-hidden="true">{up ? "▲" : "▼"}</span><span className="sr-only">{up ? "Up" : "Down"}</span> {text}
    </span>
  )
}

function MonthlyCard({ rows, tableRows, loaded }) {
  const ranges = monthRanges()
  const show = (m, n) => (m.money ? rupees(n) : num(n))
  const th = "whitespace-nowrap border-b px-3 py-2 font-medium text-muted-foreground"
  return (
    <section className="bg-card p-4" aria-labelledby="monthly-card">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="monthly-card" className="text-sm font-semibold text-foreground">This month vs last month</h2>
        <span className="text-xs text-muted-foreground">{ranges.month} against {ranges.prev}</span>
      </div>
      <div className="grid grid-cols-2 gap-4 @3xl:grid-cols-4">
        {MONTHLY.map((m) => {
          const now = sum(rows, `month_${m.key}`)
          const before = sum(rows, `prev_${m.key}`)
          return (
            <div key={m.key}>
              <p className="text-xs text-muted-foreground">{m.label}</p>
              {loaded ? (
                <>
                  <p className="mt-0.5 flex flex-wrap items-center gap-2">
                    <span className="text-xl font-semibold leading-7 tabular-nums text-foreground"><CountUp value={now} format={m.money ? rupees : num} /></span>
                    <Change now={now} before={before} />
                  </p>
                  <p className="text-xs text-muted-foreground">Last month {show(m, before)}</p>
                </>
              ) : (
                <Skeleton />
              )}
            </div>
          )
        })}
      </div>
      {tableRows.length > 0 && (
        <>
        <ScCards rows={tableRows}>
          {(r) => (
            <dl className="grid gap-1.5">
              {MONTHLY.map((m) => {
                const now = Number(r[`month_${m.key}`])
                const before = Number(r[`prev_${m.key}`])
                return (
                  <div key={m.key} className="flex flex-wrap items-center justify-between gap-x-2">
                    <dt className="text-muted-foreground">{m.label}</dt>
                    <dd className="ml-auto flex flex-wrap items-center justify-end gap-x-1.5 tabular-nums">
                      <span className="font-medium text-foreground">{show(m, now)}</span>
                      <span className="text-muted-foreground">(last {show(m, before)})</span>
                      <Change now={now} before={before} />
                    </dd>
                  </div>
                )
              })}
            </dl>
          )}
        </ScCards>
        <div className="mt-4 hidden overflow-x-auto @2xl:block">
          <table className="w-full text-xs">
            <thead>
              <tr>
                <th scope="col" className={`${th} text-left`}>SC</th>
                {MONTHLY.map((m) => <th key={m.key} scope="col" className={`${th} text-right`}>{m.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.sc || "none"} className="hover:bg-secondary/60">
                  <th scope="row" className="whitespace-nowrap border-b px-3 py-2 text-left font-medium text-foreground">{r.sc || "No SC assigned"}</th>
                  {MONTHLY.map((m) => {
                    const now = Number(r[`month_${m.key}`])
                    const before = Number(r[`prev_${m.key}`])
                    return (
                      <td key={m.key} className="whitespace-nowrap border-b px-3 py-2 text-right tabular-nums">
                        <span className="font-medium text-foreground">{show(m, now)}</span>{" "}
                        <span className="text-muted-foreground">(last {show(m, before)})</span>{" "}
                        <span className="inline-block min-w-16"><Change now={now} before={before} /></span>
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </>
      )}
    </section>
  )
}

// Narrow screens: one small card per SC or field person instead of a wide table.
function ScCards({ rows, children }) {
  return (
    <ul className="mt-3 grid gap-2 text-xs @2xl:hidden">
      {rows.map((r) => (
        <li key={r.person || r.sc || "none"} className="rounded-md border p-3">
          <h3 className="mb-2 font-semibold text-foreground">{r.person || r.sc || "No SC assigned"}</h3>
          {children(r)}
        </li>
      ))}
    </ul>
  )
}

function DonePill({ row, card, page, linkFor }) {
  const done = Number(row[`${card.key}_done`])
  const pending = Number(row[`${card.key}_pending`])
  const pill = `rounded-full px-1.5 py-0.5 tabular-nums ${TONES[progressTone(done, done + pending)].pill}`
  const to = pending > 0 && row.sc && linkFor(page, card, [row.sc])
  if (!to) return <span className={pill}>{done}/{done + pending}</span>
  return (
    <Link to={to} title={`Show the ${num(pending)} pending follow-ups of ${row.sc}`} className={`${pill} underline decoration-dotted underline-offset-2 hover:decoration-solid focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40`}>
      {done}/{done + pending}
    </Link>
  )
}

function TeamTable({ rows, linkFor }) {
  const cards = groupColumns(FOLLOW_UPS)
  const orders = groupColumns(ORDERS)
  const th = "whitespace-nowrap border-b px-3 py-2 font-medium text-muted-foreground"
  const td = "whitespace-nowrap border-b px-3 py-2 text-right tabular-nums"
  return (
    <section className="bg-card p-4" aria-labelledby="team-breakup">
      <h2 id="team-breakup" className="text-sm font-semibold text-foreground">Team breakup</h2>
      <ScCards rows={rows}>
        {(r) => (
          <>
            <table className="w-full table-fixed text-center">
              <thead>
                <tr className="text-muted-foreground">
                  <td />
                  {FOLLOW_UPS[0].cards.map((c) => <th key={c.key} scope="col" className="pb-1 font-normal">{c.short}</th>)}
                </tr>
              </thead>
              <tbody>
                {FOLLOW_UPS.map((g) => (
                  <tr key={g.title}>
                    <th scope="row" className="py-1 text-left font-normal text-muted-foreground">{g.title}</th>
                    {g.cards.map((c) => <td key={c.key}><DonePill row={r} card={c} page={g.page} linkFor={linkFor} /></td>)}
                  </tr>
                ))}
              </tbody>
            </table>
            <dl className="mt-2 grid grid-cols-3 gap-2 border-t pt-2">
              {ORDERS.map((g) => (
                <div key={g.title}>
                  <dt className="text-muted-foreground">{g.title}</dt>
                  {g.cards.map((o) => (
                    <dd key={o.key} className={`tabular-nums ${Number(r[o.key]) > 0 ? TONES[g.tone].text : "text-muted-foreground"}`}>
                      {o.money ? shortRupees(r[o.key]) : num(r[o.key])}
                    </dd>
                  ))}
                </div>
              ))}
            </dl>
          </>
        )}
      </ScCards>
      <div className="mt-3 hidden overflow-x-auto @2xl:block">
        <table className="w-full text-xs">
          <thead>
            <tr>
              <th scope="col" rowSpan={2} className={`${th} text-left align-bottom`}>SC</th>
              {[...FOLLOW_UPS, ...ORDERS].map((g) => <th key={g.title} scope="colgroup" colSpan={g.cards.length} className={`whitespace-nowrap px-3 pt-2 text-center font-semibold text-foreground ${GROUP_EDGE} ${groupTint(g.tone)}`}>{g.title}</th>)}
            </tr>
            <tr>
              {[...cards, ...orders].map((c) => <th key={c.key} scope="col" className={`${th} text-right ${c.edge} ${groupTint(c.tone)}`}>{c.short}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.sc || "none"} className="hover:bg-secondary/60">
                <th scope="row" className="whitespace-nowrap border-b px-3 py-2 text-left font-medium text-foreground">{r.sc || "No SC assigned"}</th>
                {cards.map((c) => <td key={c.key} className={`${td} ${c.edge}`}><DonePill row={r} card={c} page={c.page} linkFor={linkFor} /></td>)}
                {orders.map((o) => (
                  <td key={o.key} className={`${td} ${o.edge} ${Number(r[o.key]) > 0 ? TONES[o.tone].text : "text-muted-foreground"}`} title={o.money ? rupees(r[o.key]) : undefined}>{o.money ? shortRupees(r[o.key]) : num(r[o.key])}</td>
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
