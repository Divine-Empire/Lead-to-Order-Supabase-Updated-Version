import { Link, useLocation } from "react-router-dom"
import { HomeIcon, UsersIcon, PhoneCallIcon, BarChartIcon, FileTextIcon, ShieldIcon, LogoutIcon, DatabaseIcon, SettingsIcon } from "./Icons"
import { useContext, useState, useEffect, useRef } from "react"
import { ChevronsLeft, ChevronsRight, MapPin, X, ClipboardList, Users, CalendarDays } from "lucide-react"
import { AuthContext } from "../App"
import supabase from "../utils/supabase"

function Sidebar({ mobileMenuOpen, setMobileMenuOpen }) {
    const location = useLocation()
    const authContext = useContext(AuthContext) || {}
    const { isAdmin = () => false, canAccess = () => true, logout = () => {}, getUsernamesToFilter = () => [] } = authContext
    const [counts, setCounts] = useState({
        callTracker: null,
        enquiryTracker: null,
        clientMaster: null,
        itemsMaster: null,
        duplicateLogs: null
    })


    useEffect(() => {
        const fetchCounts = async () => {
            try {
                const safeFetch = async (queryPromise) => {
                    try {
                        const res = await queryPromise;
                        return res || { count: 0 };
                    } catch {
                        return { count: 0 };
                    }
                };

                // Role-based access: non-admin (USER) accounts only ever count
                // rows belonging to their own assigned SC (+ delegated alternate
                // access); admins see the true system-wide counts.
                const usernamesToFilter = isAdmin() ? null : getUsernamesToFilter();

                // Call Tracker + Enquiry Tracker pending counts: ONE database call
                // (Database/64_sidebar_counts_rpc.sql) instead of paging every
                // tracker / enquiry row into the browser.
                let callCount = 0;
                let enquiryCount = 0;
                try {
                    const { data, error } = await supabase.rpc("lto_sidebar_counts", { p_sc_names: usernamesToFilter });
                    if (error) throw error;
                    callCount = Number(data?.call_tracker) || 0;
                    enquiryCount = Number(data?.enquiry_tracker) || 0;
                } catch (e) {
                    console.error("Error fetching tracker counts:", e);
                }

                let clientTotalQuery = supabase.from("lto_client_master").select("*", { count: "exact", head: true });
                let clientNotRelevantQuery = supabase.from("lto_client_master").select("*", { count: "exact", head: true }).eq("isRelevant", false);
                if (usernamesToFilter) {
                    clientTotalQuery = clientTotalQuery.in("sc_name", usernamesToFilter);
                    clientNotRelevantQuery = clientNotRelevantQuery.in("sc_name", usernamesToFilter);
                }

                const [
                    clientTotalRes,
                    clientNotRelevantRes,
                    itemsRes,
                    dupLogsRes
                ] = await Promise.all([
                    // Client Master total clients count
                    safeFetch(clientTotalQuery),

                    // Client Master non-relevant clients count
                    safeFetch(clientNotRelevantQuery),

                    // Items total count (master data -- not SC-scoped)
                    safeFetch(supabase.from("lto_items").select("*", { count: "exact", head: true })),

                    // Duplicate Enquiry Logs not yet read by an admin (admin-only stage)
                    isAdmin()
                        ? safeFetch(supabase.from("lto_duplicate_enquiry_logs").select("*", { count: "exact", head: true }).eq("read_by_admin", false))
                        : Promise.resolve({ count: null })
                ]);

                const relevantClientCount = Math.max(0, (clientTotalRes?.count || 0) - (clientNotRelevantRes?.count || 0));
                const itemsCount = itemsRes?.count || 0;

                setCounts({
                    callTracker: callCount,
                    enquiryTracker: enquiryCount,
                    clientMaster: relevantClientCount,
                    itemsMaster: itemsCount,
                    duplicateLogs: dupLogsRes?.count ?? null
                });
            } catch (err) {
                console.error("Error fetching sidebar counts:", err);
            }
        };

        fetchCounts();
    }, [location.pathname]);

    // Esc closes the mobile drawer
    useEffect(() => {
        if (!mobileMenuOpen) return undefined
        const onKey = (e) => { if (e.key === "Escape") setMobileMenuOpen(false) }
        document.addEventListener("keydown", onKey)
        return () => document.removeEventListener("keydown", onKey)
    }, [mobileMenuOpen, setMobileMenuOpen])

    const isMasterRoute = location.pathname.startsWith("/master");
    const [masterExpanded, setMasterExpanded] = useState(() => isMasterRoute);

    // Desktop-only icon-rail mode (md and up). Remembered per browser; the
    // mobile drawer is always full width.
    const [collapsed, setCollapsed] = useState(() => {
        try { return localStorage.getItem("sidebarCollapsed") === "1" } catch { return false }
    });
    const toggleCollapsed = () => {
        clearTimeout(peekTimer.current);
        setPeek(false);
        setCollapsed((prev) => {
            const next = !prev;
            try { localStorage.setItem("sidebarCollapsed", next ? "1" : "0") } catch { /* storage unavailable */ }
            return next;
        });
    };
    // Collapsed rail opens over the page while the pointer (or keyboard focus) is
    // on it, with a short delay each way so a stray pass of the mouse doesn't
    // flash it open. Only for real hover devices; on touch the toggle button
    // pins it open as before.
    const [peek, setPeek] = useState(false);
    const peekTimer = useRef(null);
    const setPeekSoon = (value, delay) => {
        clearTimeout(peekTimer.current);
        peekTimer.current = setTimeout(() => setPeek(value), delay);
    };
    useEffect(() => () => clearTimeout(peekTimer.current), []);
    const canHover = () => window.matchMedia("(hover: hover) and (min-width: 768px)").matches;
    const rail = collapsed && !peek; // what is actually drawn: icons only
    const hideWhenCollapsed = rail ? "md:hidden" : "";
    const centerWhenCollapsed = rail ? "md:justify-center md:px-0" : "";

    useEffect(() => {
        if (location.pathname.startsWith("/master")) {
            setMasterExpanded(true);
        }
    }, [location.pathname]);

    const MASTER_SUB_STAGES = [
        { href: "/master/client", label: "Client Master", id: "client" },
        { href: "/master/items", label: "Item-Master", id: "items", adminOnly: true },
        { href: "/master/sc-crm-distribution", label: "SC-CRM Distribution", id: "sc-crm-distribution", adminOnly: true },
        { href: "/master/dropdowns", label: "Dropdowns", id: "dropdowns", adminOnly: true },
        { href: "/master/consignors", label: "Consignor Details", id: "consignors", adminOnly: true },
        { href: "/master/tat-config", label: "TAT Configuration", id: "tat-config", adminOnly: true },
        { href: "/master/report-persons", label: "Report Persons", id: "report-persons", adminOnly: true },
    ];

    // Master Data pages are granted one by one (page access "master:<id>").
    const visibleMasterSubStages = MASTER_SUB_STAGES.filter((sub) => canAccess(`master:${sub.id}`));

    // Exact match or a sub-path -- plain startsWith would light up both
    // "/quotation" and a longer path that starts with it.
    const isActive = (item) => (item.href === "/" ? location.pathname === "/" : location.pathname === item.href || location.pathname.startsWith(`${item.href}/`))
    const countFor = (href) =>
        href === "/call-tracker" ? counts.callTracker : href === "/enquiry-tracker" ? counts.enquiryTracker : href === "/duplicate-logs" ? counts.duplicateLogs : null

    // Flat stage-wise navigation. Visibility rules: Report is for everyone,
    // Settings is admin-only, Master Data sub-stages are restricted to Client Master for User role.
    // Each item carries its page access key (constants/pageAccess.js); only allowed ones are listed.
    const allNavItems = [
        { key: "dashboard", href: "/", label: "Dashboard", icon: HomeIcon },
        { key: "leads", href: "/leads", label: "Leads", icon: UsersIcon },
        { key: "call-tracker", href: "/call-tracker", label: "Call Tracker", icon: PhoneCallIcon },
        { key: "enquiry-tracker", href: "/enquiry-tracker", label: "Enquiry Tracker", icon: BarChartIcon },
        { key: "quotation", href: "/quotation", label: "Quotation", icon: FileTextIcon },
        // Landscape two-series (Lite Plus / Ultra Tough) quotation.
        { key: "series-quotation", href: "/series-quotation", label: "Series Quotation", icon: FileTextIcon },
        // Open leads / enquiries the user is Enquiry Receiver or Assigned Person on.
        { key: "fos-enquiries", href: "/fos-enquiries", label: "FOS Enquiries", icon: Users },
        // Field Sales Person's Mon-Sat visit plan, current week vs previous week.
        { key: "weekly-plan", href: "/fos-weekly-plan", label: "Weekly Plan", icon: CalendarDays },
        // Read-only list of field sales visit submissions (field_sales_form).
        { key: "field-sales-logs", href: "/field-sales-logs", label: "Field Sales Logs", icon: MapPin },
        // Lead / enquiry creations over existing open ones.
        { key: "duplicate-logs", href: "/duplicate-logs", label: "Duplicate Enquiry Logs", icon: ClipboardList },
        { key: "report", href: "/report", label: "Report", icon: ShieldIcon },
        { key: "master", isMaster: true, label: "Master Data", icon: DatabaseIcon },
    ];
    const navItems = allNavItems.filter((item) => canAccess(item.key));
    if (isAdmin && isAdmin()) {
        navItems.push({ href: "/setting", label: "Settings", icon: SettingsIcon });
    }

    return (
        <>
            {/* Mobile Sidebar Overlay */}
            {mobileMenuOpen && (
                <div
                    className="fixed inset-0 z-40 bg-black/50 md:hidden"
                    onClick={() => setMobileMenuOpen(false)}
                    aria-hidden="true"
                />
            )}

            {/* On desktop the wrapper keeps the rail's 56px in the layout while the aside floats open over the page. */}
            <div className={`md:relative md:shrink-0 md:transition-[width] md:duration-300 motion-reduce:transition-none ${collapsed ? "md:w-14" : "md:w-56 2xl:w-60"}`}>
            <aside
                aria-label="Sidebar"
                onMouseEnter={() => { if (collapsed && canHover()) setPeekSoon(true, 120); }}
                onMouseLeave={() => { if (collapsed) setPeekSoon(false, 250); }}
                onFocus={() => { if (collapsed && canHover()) { clearTimeout(peekTimer.current); setPeek(true); } }}
                onBlur={(e) => { if (collapsed && !e.currentTarget.contains(e.relatedTarget)) setPeekSoon(false, 0); }}
                className={`fixed inset-y-0 left-0 z-50 flex w-56 shrink-0 transform flex-col border-r bg-card transition-[transform,width,box-shadow] duration-300 ease-in-out motion-reduce:transition-none md:inset-auto md:translate-x-0 md:absolute md:inset-y-0 md:left-0 md:overflow-hidden ${collapsed ? (peek ? "md:w-60 md:shadow-xl" : "md:w-14") : "md:w-56 2xl:w-60"} ${mobileMenuOpen ? "translate-x-0" : "-translate-x-full"}`}
            >
                <div className={`flex shrink-0 items-center justify-between border-b border-[#eaf0f5] p-4 ${centerWhenCollapsed}`}>
                    <Link to="/" className="flex min-w-0 items-center gap-3" onClick={() => setMobileMenuOpen(false)}>
                        <img src="/divine-logo.svg" alt="Divine" className="h-8 w-auto shrink-0" />
                        <div className={`min-w-0 leading-tight ${hideWhenCollapsed}`}>
                            <p className="text-base font-bold tracking-tight text-[#263241]">Lead to Order</p>
                            <p className="text-xs text-[#64748b]">Divine Empire</p>
                        </div>
                    </Link>
                    <button
                        type="button"
                        aria-label="Close menu"
                        onClick={() => setMobileMenuOpen(false)}
                        className="rounded-lg p-1.5 transition-colors hover:bg-accent md:hidden"
                    >
                        <X size={18} className="text-[#64748b]" aria-hidden="true" />
                    </button>
                </div>

                <nav aria-label="Main" className="flex flex-1 flex-col gap-0.5 overflow-y-auto px-2 py-3">
                    {navItems.map((item) => {
                        if (item.isMaster) {
                            const isMasterActive = location.pathname.startsWith("/master");
                            const Icon = item.icon;
                            return (
                                <div key="master-data-collapsible" className="flex flex-col">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            // The rail has no room for sub-items: expand it first.
                                            if (rail) { toggleCollapsed(); setMasterExpanded(true); return; }
                                            setMasterExpanded((prev) => !prev);
                                        }}
                                        title={rail ? item.label : undefined}
                                        aria-expanded={masterExpanded}
                                        className={`group flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-sm transition-colors duration-150 ${centerWhenCollapsed} ${
                                            isMasterActive
                                                ? "bg-[#f0f6fc] font-semibold text-[#1b5e98]"
                                                : "font-medium text-[#4b5a6e] hover:bg-[#f4f7fa] hover:text-[#263241]"
                                        }`}
                                    >
                                        <span className="flex min-w-0 items-center gap-3">
                                            <Icon className={`h-[17px] w-[17px] shrink-0 ${isMasterActive ? "text-[#2274b8]" : "text-[#8a9bb0] group-hover:text-[#4b5a6e]"}`} />
                                            <span className={`truncate ${hideWhenCollapsed}`}>{item.label}</span>
                                        </span>
                                        <svg
                                            xmlns="http://www.w3.org/2000/svg"
                                            width="16"
                                            height="16"
                                            viewBox="0 0 24 24"
                                            fill="none"
                                            stroke="currentColor"
                                            strokeWidth="2"
                                            strokeLinecap="round"
                                            strokeLinejoin="round"
                                            className={`h-4 w-4 shrink-0 text-[#8a9bb0] transition-transform duration-200 ${masterExpanded ? "rotate-180" : ""} ${hideWhenCollapsed}`}
                                            aria-hidden="true"
                                        >
                                            <polyline points="6 9 12 15 18 9"></polyline>
                                        </svg>
                                    </button>

                                    {masterExpanded && !rail && (
                                        <div className="ml-4 mt-0.5 flex flex-col gap-0.5 border-l border-border pl-2">
                                            {visibleMasterSubStages.map((sub) => {
                                                const isSubActive = location.pathname === sub.href || 
                                                    (sub.id === "tat-config" && location.pathname === "/master/tat");
                                                const subCount = sub.id === "client" ? counts.clientMaster : sub.id === "items" ? counts.itemsMaster : null;
                                                return (
                                                    <Link
                                                        key={sub.href}
                                                        to={sub.href}
                                                        onClick={() => setMobileMenuOpen(false)}
                                                        aria-current={isSubActive ? "page" : undefined}
                                                        className={`relative flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition-colors duration-150 ${
                                                            isSubActive
                                                                ? "bg-[#f0f6fc] font-semibold text-[#1b5e98]"
                                                                : "font-medium text-[#4b5a6e] hover:bg-[#f4f7fa] hover:text-[#263241]"
                                                        }`}
                                                    >
                                                        <span className="flex items-center gap-2 truncate">
                                                            <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${isSubActive ? "bg-[#3b8ad0]" : "bg-[#c3cedb]"}`} />
                                                            <span className="truncate">{sub.label}</span>
                                                        </span>
                                                        {subCount !== null && (
                                                            <span className="ml-1.5 shrink-0 rounded bg-primary/10 px-1.5 text-[10px] font-semibold tabular-nums text-brand-700">
                                                                {subCount}
                                                            </span>
                                                        )}
                                                    </Link>
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>
                            );
                        }

                        const active = isActive(item);
                        const Icon = item.icon;
                        const count = countFor(item.href);
                        return (
                            <Link
                                key={item.href}
                                to={item.href}
                                onClick={() => setMobileMenuOpen(false)}
                                aria-current={active ? "page" : undefined}
                                title={rail ? item.label : undefined}
                                className={`group flex items-center justify-between gap-3 rounded-lg px-3 py-2 text-sm transition-colors duration-150 ${centerWhenCollapsed} ${
                                    active
                                        ? "bg-[#f0f6fc] font-semibold text-[#1b5e98]"
                                        : "font-medium text-[#4b5a6e] hover:bg-[#f4f7fa] hover:text-[#263241]"
                                }`}
                            >
                                <span className="flex min-w-0 items-center gap-3">
                                    <Icon className={`h-[17px] w-[17px] shrink-0 ${active ? "text-[#2274b8]" : "text-[#8a9bb0] group-hover:text-[#4b5a6e]"}`} />
                                    <span className={`truncate ${hideWhenCollapsed}`}>{item.label}</span>
                                </span>
                                <span className={`flex shrink-0 items-center gap-2 ${hideWhenCollapsed}`}>
                                    {count !== null && (
                                        <span className="rounded bg-primary/10 px-1.5 text-xs font-semibold tabular-nums text-brand-700">
                                            {count}
                                        </span>
                                    )}
                                    {active && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#3b8ad0]" />}
                                </span>
                            </Link>
                        );
                    })}
                </nav>

                <div className="shrink-0 border-t border-[#eaf0f5] p-2">
                    <button
                        type="button"
                        onClick={toggleCollapsed}
                        aria-label={collapsed ? "Keep sidebar open" : "Collapse sidebar"}
                        aria-expanded={!collapsed}
                        title={collapsed ? "Keep sidebar open" : "Collapse sidebar"}
                        className={`hidden h-9 w-full items-center gap-3 rounded-md px-3 text-sm text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground md:flex ${centerWhenCollapsed}`}
                    >
                        {collapsed ? <ChevronsRight className="h-4 w-4 shrink-0" /> : <ChevronsLeft className="h-4 w-4 shrink-0" />}
                        <span className={hideWhenCollapsed}>{collapsed ? "Keep open" : "Collapse"}</span>
                    </button>
                    <button
                        onClick={logout}
                        title={rail ? "Log out" : undefined}
                        className={`flex h-9 w-full items-center gap-3 rounded-md px-3 text-sm text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive ${centerWhenCollapsed}`}
                    >
                        <LogoutIcon className="h-4 w-4 shrink-0" />
                        <span className={hideWhenCollapsed}>Log out</span>
                    </button>
                </div>
            </aside>
            </div>
        </>
    )
}

export default Sidebar
