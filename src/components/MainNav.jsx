import { MenuIcon } from "./Icons"
import { useContext } from "react"
import { AuthContext } from "../App"
import { useLocation } from "react-router-dom"
import NotificationBell from "./NotificationBell"

function initials(name) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean)
  return ((parts[0]?.[0] || "") + (parts[1]?.[0] || "")).toUpperCase() || "U"
}

// Title + description per page, keyed by route prefix (longest match wins).
const MASTER_DESC = "Centralized master records, distribution rules, and catalog management"
const PAGE_METADATA = {
  "/leads": { title: "Lead Management", description: "Enter the details of the new lead" },
  "/call-tracker": { title: "Call Tracker", description: "Track and manage all your follow-up calls" },
  "/enquiry-tracker": { title: "Enquiry Tracker", description: "Track the progress of enquiries through the sales pipeline" },
  "/quotation": { title: "Quotation", description: "Create and manage quotations for your leads" },
  "/series-quotation": { title: "Series Quotation", description: "Create Lite Plus and Ultra Tough series quotations" },
  "/fos-weekly-plan": { title: "Weekly Plan", description: "Plan the week's field visits and compare it with the previous week" },
  "/fos-enquiries": { title: "FOS Enquiries", description: "Open leads and enquiries where you are the Enquiry Receiver or Assigned Person" },
  "/field-sales-logs": { title: "Field Sales Logs", description: "Browse field sales visit logs and export them" },
  "/duplicate-logs": { title: "Duplicate Enquiry Logs", description: "Leads and enquiries created over existing open ones, and who has read each alert" },
  "/report": { title: "Reports", description: "View sales performance reports and charts" },
  "/master": { title: "Master Data", description: MASTER_DESC },
  "/master/client": { title: "Master Data - Client Master", description: MASTER_DESC },
  "/master/sc-crm-distribution": { title: "Master Data - SC-CRM Distribution", description: MASTER_DESC },
  "/master/sc-distribution": { title: "Master Data - SC-CRM Distribution", description: MASTER_DESC },
  "/master/crm-distribution": { title: "Master Data - SC-CRM Distribution", description: MASTER_DESC },
  "/master/dropdowns": { title: "Master Data - Dropdowns", description: MASTER_DESC },
  "/master/consignors": { title: "Master Data - Consignor Details", description: MASTER_DESC },
  "/master/items": { title: "Master Data - Item-Master", description: MASTER_DESC },
  "/master/tat-config": { title: "Master Data - TAT Configuration", description: MASTER_DESC },
  "/master/report-persons": { title: "Master Data - Report Persons", description: MASTER_DESC },
  "/setting": { title: "Settings", description: "System settings and database management" },
}
const DASHBOARD_META = { title: "Leads To Order System", description: "Monitor your sales pipeline and track conversions in real-time" }

function pageMeta(path) {
  if (path === "/") return DASHBOARD_META
  const key = Object.keys(PAGE_METADATA)
    .filter((p) => path === p || path.startsWith(p + "/"))
    .sort((x, y) => y.length - x.length)[0]
  return PAGE_METADATA[key] || { title: "", description: "" }
}

function MainNav({ setMobileMenuOpen }) {
  const authContext = useContext(AuthContext) || {}
  const { currentUser = null, userType = null, isAdmin = () => false } = authContext
  const location = useLocation()

  const { title, description } = pageMeta(location.pathname)
  const showAdminView = (location.pathname.startsWith("/call-tracker") || location.pathname.startsWith("/enquiry-tracker")) && isAdmin && isAdmin()
  const displayName = currentUser?.fullName || currentUser?.username || "User"

  return (
    <header className="sticky top-0 z-40 flex min-h-14 w-full items-center justify-between gap-3 border-b border-brand-200 bg-card px-4 py-2 shadow-[inset_0_2px_0_0_hsl(var(--brand-lime))] md:px-6">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <button
          type="button"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground md:hidden"
          onClick={() => setMobileMenuOpen(true)}
          aria-label="Open navigation menu"
        >
          <MenuIcon className="h-5 w-5" />
        </button>

        <div className="min-w-0">
          {title && <h1 className="truncate text-base font-semibold leading-tight text-foreground md:text-lg">{title}</h1>}
          <div className="flex items-center gap-2">
            {description && <p className="hidden truncate text-xs text-muted-foreground md:block mt-0.5">{description}</p>}
            {showAdminView && (
              <span className="inline-flex shrink-0 items-center rounded border border-success/25 bg-success/10 px-2 py-0.5 text-xs font-medium text-success">
                Admin view: showing all data
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <NotificationBell />
        <span
          className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground"
          aria-hidden="true"
        >
          {initials(displayName)}
        </span>
        <div className="hidden leading-tight sm:block">
          <p className="text-sm font-medium text-foreground">{displayName}</p>
          {userType && <p className="text-xs capitalize text-muted-foreground">{userType}</p>}
        </div>
      </div>
    </header>
  )
}

export default MainNav
