"use client"

import { useState, useEffect, useRef, createContext, lazy, Suspense } from "react"
import { BrowserRouter as Router, Routes, Route, Navigate } from "react-router-dom"
import Login from "./pages/auth/Login"
import MainNav from "./components/MainNav"
import Footer from "./components/Footer"
import Notification from "./components/Notification"
import Sidebar from "./components/Sidebar"
import UpdateBanner from "./components/UpdateBanner"
import LoadingSpinner from "./components/LoadingSpinner"
import PermissionDenied from "./components/PermissionDenied"
import { allows, firstAllowedPage } from "./constants/pageAccess"
import supabase from "./utils/supabase"

// Lazy-loaded so each page's own code (and its heavy deps, e.g. exports on
// Report) only downloads when that route is actually visited,
// instead of all of them bundled into the one JS file loaded at login --
// that one file was 3.4MB before this (per `vite build`'s own chunk-size
// warning).
const Dashboard = lazy(() => import("./pages/dashboard/Dashboard"))
const Leads = lazy(() => import("./pages/leads/Leads"))
const CallTracker = lazy(() => import("./pages/call-tracker/CallTracker"))
const CallTrackerForm = lazy(() => import("./pages/call-tracker/CallTrackerForm"))
const EnquiryTracker = lazy(() => import("./pages/enquiry-tracker/EnquiryTracker"))
const EnquiryTrackerForm = lazy(() => import("./pages/enquiry-tracker/EnquiryTrackerForm"))
const Quotation = lazy(() => import("./pages/Quotation/Quotation"))
const SeriesQuotation = lazy(() => import("./pages/series_quotation/Quotation"))
const Report = lazy(() => import("./pages/report/Report"))
const FieldSalesLogs = lazy(() => import("./pages/field-sales-logs/FieldSalesPage"))
const DuplicateEnquiryLogs = lazy(() => import("./pages/duplicate-logs/DuplicateEnquiryLogs"))
const FosEnquiries = lazy(() => import("./pages/fos-enquiries/FosEnquiries"))
const FosWeeklyPlan = lazy(() => import("./pages/fos-weekly-plan/FosWeeklyPlan"))
const LostDetailsPage = lazy(() => import("./pages/report/LostDetailsPage"))
const Master = lazy(() => import("./pages/Master/Master"))
const ItemDetails = lazy(() => import("./pages/Master/ItemDetails"))
const Setting = lazy(() => import("./pages/Setting/Setting"))

const RouteFallback = () => (
  <div className="flex h-full w-full items-center justify-center py-16">
    <LoadingSpinner />
  </div>
)

// Create auth context
export const AuthContext = createContext(null)
// Create data context to manage data access based on user type
export const DataContext = createContext(null)

function App() {
  const [isAuthenticated, setIsAuthenticated] = useState(() => {
    return localStorage.getItem("isAuthenticated") === "true"
  })
  const [notifications, setNotifications] = useState([])
  const [currentUser, setCurrentUser] = useState(() => {
    const storedUser = localStorage.getItem("currentUser")
    return storedUser ? JSON.parse(storedUser) : null
  })
  const [userType, setUserType] = useState(() => {
    return localStorage.getItem("userType") || null
  })
  const [userData, setUserData] = useState(null)
  // Page keys this user may open (login.page_access); null = no explicit list (default non-admin set).
  const [pageAccess, setPageAccess] = useState(() => {
    try {
      const raw = localStorage.getItem("pageAccess")
      return raw ? JSON.parse(raw) : null
    } catch {
      return null
    }
  })
  const [alternateAccess, setAlternateAccess] = useState(() => {
    return localStorage.getItem("alternateAccess") || null
  })
  // If non-empty, this account is scoped by lead_source instead of by name
  // (own Full Name + alternate_access) -- see getLeadSourcesToFilter below.
  const [restrictedLeadSources, setRestrictedLeadSources] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem("restrictedLeadSources") || "[]")
    } catch {
      return []
    }
  })
  const [fosAlternateAccess, setFosAlternateAccess] = useState(() => {
    try {
      const v = JSON.parse(localStorage.getItem("fosAlternateAccess") || "[]")
      return Array.isArray(v) ? v : []
    } catch {
      return []
    }
  })
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  // A stored session is re-checked against the login table before any page
  // renders (see below); until then the routes are held back.
  const [sessionChecked, setSessionChecked] = useState(() => localStorage.getItem("isAuthenticated") !== "true")
  // Latest values for the background re-check (its listeners outlive renders).
  const currentUserRef = useRef(currentUser)
  const userTypeRef = useRef(userType)
  useEffect(() => { currentUserRef.current = currentUser }, [currentUser])
  useEffect(() => { userTypeRef.current = userType }, [userType])

  // Drops a session whose user/role can't be confirmed in the login table.
  const endInvalidSession = () => {
    logoutRef.current?.("Your session is no longer valid. Please log in again.")
  }
  const logoutRef = useRef(null)
  const lastSessionCheckRef = useRef(0) // focus + visibilitychange fire together: one app_session per 5 s

  // Check if user is already logged in and fetch latest alternate_access from database
  useEffect(() => {
    const auth = localStorage.getItem("isAuthenticated")
    const storedUser = localStorage.getItem("currentUser")
    const storedUserType = localStorage.getItem("userType")

    if (auth === "true" && storedUser) {
      const parsedUser = JSON.parse(storedUser)
      setIsAuthenticated(true)
      setCurrentUser(parsedUser)
      setUserType(storedUserType)

      // Re-check the session via app_session (access, role, pages, scoping).
      const fetchLatestAlternateAccess = async () => {
        const fallback = () => {
          const storedAlternateAccess = localStorage.getItem("alternateAccess")
          let storedRestrictedLeadSources = []
          try { storedRestrictedLeadSources = JSON.parse(localStorage.getItem("restrictedLeadSources") || "[]") } catch { /* keep [] */ }
          setAlternateAccess(storedAlternateAccess || null)
          setRestrictedLeadSources(storedRestrictedLeadSources)
          fetchUserData(parsedUser.fullName, storedUserType, storedAlternateAccess, storedRestrictedLeadSources)
        }
        // A session stored by the previous version has no loginId: log in again once.
        if (!parsedUser.loginId) {
          endInvalidSession()
          return
        }
        try {
          lastSessionCheckRef.current = Date.now()
          const { data, error } = await supabase.rpc('app_session', { p_system: 'lto', p_login_id: parsedUser.loginId })
          if (error) {
            console.error("Error checking session:", error)
            fallback()
            return
          }
          // null = user removed, login disabled or LTO access removed.
          if (!data) {
            endInvalidSession()
            return
          }
          const info = applySessionPayload(data, parsedUser)
          fetchUserData(info.fullName, data.role, info.alternateAccess, info.restricted)
        } catch (err) {
          console.error("Error checking session:", err)
          fallback()
        }
      }

            fetchLatestAlternateAccess().finally(() => setSessionChecked(true))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Re-check username + role against the login table while the app is open
  // (tab regains focus, and every 5 minutes), so a role/account changed in
  // the DB -- or a localStorage role edited by hand -- doesn't survive.
  // A failed request (offline etc.) never logs anyone out.
  useEffect(() => {
    if (!isAuthenticated) return undefined
    const verifySession = async () => {
      const loginId = currentUserRef.current?.loginId
      if (!loginId) return
      if (Date.now() - lastSessionCheckRef.current < 5000) return
      lastSessionCheckRef.current = Date.now()
      try {
        const { data, error } = await supabase.rpc('app_session', { p_system: 'lto', p_login_id: loginId })
        if (error) return // network / server problem: keep the session
        if (!data) {
          endInvalidSession()
          return
        }
        applySessionPayload(data, currentUserRef.current)
      } catch {
        /* ignore: keep the current session */
      }
    }
    const onVisible = () => { if (document.visibilityState === "visible") verifySession() }
    document.addEventListener("visibilitychange", onVisible)
    window.addEventListener("focus", verifySession)
    const timer = setInterval(verifySession, 5 * 60 * 1000)
    return () => {
      document.removeEventListener("visibilitychange", onVisible)
      window.removeEventListener("focus", verifySession)
      clearInterval(timer)
    }
  }, [isAuthenticated])

  // Function to fetch data based on user type FROM SUPABASE.
  // For non-admins, `fullName` (the user's Full Name, matched against the
  // "SC Assigned" / sales coordinator name on leads & enquiries) scopes the
  // data -- UNLESS `restrictedLeadSources` is non-empty, in which case that
  // completely replaces the name-based scoping with a lead_source-based one
  // (see login.restricted_lead_sources): this account sees every record
  // whose lead_source matches, regardless of who it's assigned to.
  const fetchUserData = async (fullName, userType, altAccess = null, restrictedLeadSources = []) => {
    try {
      const hasLeadSourceRestriction = Array.isArray(restrictedLeadSources) && restrictedLeadSources.length > 0;

      if (userType === "admin") {
        // Admin sees all data - fetch from appropriate Supabase tables
        const { data: leadsData, error: leadsError } = await supabase
          .from('lto_leads')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(100);

        const { data: enquiryData, error: enquiryError } = await supabase
          .from('lto_enquiries')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(100);

        if (leadsError || enquiryError) {
          console.error("Error fetching data from Supabase:", leadsError || enquiryError);
          showNotification("Failed to fetch data from database", "error");
          return;
        }

        // Combine data from different tables
        const combinedData = {
          leads: leadsData || [],
          enquiries: enquiryData || []
        };
        
        setUserData(combinedData);
      } else if (hasLeadSourceRestriction) {
        // Lead-source-restricted user: every record whose lead_source
        // matches, regardless of who it's assigned to -- name-based scoping
        // (fullName/altAccess) does not apply at all in this branch.
        const { data: userLeads, error: userLeadsError } = await supabase
          .from('lto_leads')
          .select('*')
          .in('lead_source', restrictedLeadSources)
          .order('created_at', { ascending: false })
          .limit(100);

        const { data: userEnquiries, error: userEnquiriesError } = await supabase
          .from('lto_enquiries')
          .select('*')
          .in('lead_source', restrictedLeadSources)
          .order('created_at', { ascending: false })
          .limit(100);

        if (userLeadsError || userEnquiriesError) {
          console.error("Error fetching lead-source-restricted data from Supabase:", userLeadsError || userEnquiriesError);
          showNotification("Failed to fetch user data", "error");
          return;
        }

        setUserData({ leads: userLeads || [], enquiries: userEnquiries || [] });
      } else {
        // Regular user sees data assigned to their Full Name + any alternate_access names
        // Build a list of full names to fetch data for
        let namesToFetch = [fullName].filter(Boolean);

        // If alternate_access has comma-separated full names, add them to the list
        if (altAccess && altAccess.trim() !== '') {
          const alternateNames = altAccess.split(',').map(u => u.trim()).filter(u => u !== '');
          namesToFetch = [...new Set([...namesToFetch, ...alternateNames])];
        }

        // Fetch leads assigned (sc_name) to any of the names in the list
        const { data: userLeads, error: userLeadsError } = await supabase
          .from('lto_leads')
          .select('*')
          .in('sc_name', namesToFetch)
          .order('created_at', { ascending: false })
          .limit(100);

        // Fetch enquiries assigned (sales_person_name) to any of the names in the list
        const { data: userEnquiries, error: userEnquiriesError } = await supabase
          .from('lto_enquiries')
          .select('*')
          .in('sales_person_name', namesToFetch)
          .order('created_at', { ascending: false })
          .limit(100);

        if (userLeadsError || userEnquiriesError) {
          console.error("Error fetching user data from Supabase:", userLeadsError || userEnquiriesError);
          showNotification("Failed to fetch user data", "error");
          return;
        }

        const userSpecificData = {
          leads: userLeads || [],
          enquiries: userEnquiries || []
        };
        
        setUserData(userSpecificData);
      }
    } catch (error) {
      console.error("Data fetching error:", error);
      showNotification("An error occurred while fetching data", "error");
    }
  }

  const login = async (username, password) => {
    try {
      const { data, error } = await supabase.rpc('app_login', { p_system: 'lto', p_username: username, p_password: password })

      if (error) {
        console.error("Login error:", error);
        showNotification("An error occurred during login", "error");
        return false;
      }
      if (!data) {
        showNotification("Invalid credentials", "error");
        return false;
      }

      const userInfo = {
        loginId: data.login_id,
        username: data.username,
        fullName: data.full_name || null,
        loginTime: new Date().toISOString()
      }
      const info = applySessionPayload(data, userInfo)
      setIsAuthenticated(true);
      localStorage.setItem("isAuthenticated", "true");

      // Fetch data based on user type FROM SUPABASE, scoped by full_name + alternate_access (or lead source restriction)
      await fetchUserData(info.fullName, data.role, info.alternateAccess, info.restricted);

      showNotification(`Welcome, ${username}! (${data.role})`, "success");
      return true;
    } catch (error) {
      console.error("Login error:", error);
      showNotification("An error occurred during login", "error");
      return false;
    }
  }

  // May be passed straight to an onClick (then `message` is an event, not text).
  const logout = (reason) => {
    const message = typeof reason === "string" ? reason : "Logged out successfully";
    setSessionChecked(true);
    setIsAuthenticated(false);
    setCurrentUser(null);
    setUserType(null);
    setUserData(null);
    setAlternateAccess(null);
    setRestrictedLeadSources([]);
    setPageAccess(null);
    setFosAlternateAccess([]);
    localStorage.removeItem("fosAlternateAccess");
    localStorage.removeItem("pageAccess");
    localStorage.removeItem("isAuthenticated");
    localStorage.removeItem("currentUser");
    localStorage.removeItem("userType");
    localStorage.removeItem("alternateAccess");
    localStorage.removeItem("restrictedLeadSources");
    localStorage.removeItem('quotation_auto_save');
    showNotification(message, message === "Logged out successfully" ? "success" : "error");
  }
  logoutRef.current = logout

  // Each call pushes its OWN toast onto a stack, keyed by a unique id --
  // duration is in ms; pass 0 (or null) to keep that specific toast up
  // until dismissNotification(id) is called for it, used for "syncing,
  // don't close this window" indicators that should stay visible for the
  // whole duration of a background operation, not just 3 seconds.
  //
  // Returns the new toast's id so a caller running a loading->result
  // sequence (e.g. a background sheet sync) can dismiss exactly ITS OWN
  // loading toast before showing its result, rather than the old
  // single-slot behavior where any two calls sharing the same message text
  // could dismiss/overwrite each other -- the real cause of the toast
  // seeming to "blink" when multiple syncs overlapped.
  const showNotification = (message, type = "info", duration = 3000) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    setNotifications((current) => [...current, { id, message, type }]);
    if (duration) {
      setTimeout(() => {
        setNotifications((current) => current.filter((n) => n.id !== id));
      }, duration);
    }
    return id;
  }

  const dismissNotification = (id) => {
    setNotifications((current) => current.filter((n) => n.id !== id));
  }
  
  // Check if user has admin privileges
  const isAdmin = () => {
    return userType === "admin";
  }

  // Get list of Full Names to filter by (current user's Full Name + alternate access names).
  // Leads/enquiries are scoped by matching this against the "SC Assigned"
  // column (sc_name / sales_person_name / sales_coordinator_name).
  // Name kept as `getUsernamesToFilter` since it's used throughout the app as
  // the generic "names to scope this user's data by" helper.
  const getUsernamesToFilter = () => {
    let names = [currentUser?.fullName, currentUser?.username].filter(Boolean);
    if (currentUser?.fullName) {
      const firstName = currentUser.fullName.trim().split(/\s+/)[0];
      if (firstName && firstName !== currentUser.fullName) {
        names.push(firstName);
      }
    }
    if (alternateAccess && alternateAccess.trim() !== '') {
      const alternateNames = alternateAccess.split(',').map(u => u.trim()).filter(u => u !== '');
      names = [...new Set([...names, ...alternateNames])];
    }
    return names;
  }

  // True when this account is scoped by lead_source (login.restricted_lead_sources
  // is non-empty) rather than by name -- always false for admins, who are
  // never restricted by either mechanism.
  const hasLeadSourceRestriction = () => {
    return !isAdmin() && Array.isArray(restrictedLeadSources) && restrictedLeadSources.length > 0;
  }

  // Lead_source values this account is restricted to. Callers should check
  // hasLeadSourceRestriction() first and, when true, filter records by
  // lead_source using this list INSTEAD OF the usual getUsernamesToFilter()
  // name-based scoping -- the two are mutually exclusive per account.
  const getLeadSourcesToFilter = () => {
    return Array.isArray(restrictedLeadSources) ? restrictedLeadSources : [];
  }

  // Applies an app_login / app_session payload to state + localStorage; returns the values used for data scoping.
  function applySessionPayload(payload, baseUser) {
    const lto = payload.lto || {}
    const role = payload.role || null
    const fullName = payload.full_name || baseUser?.fullName || null
    const alt = lto.alternate_access || null
    const restricted = Array.isArray(lto.restricted_lead_sources) ? lto.restricted_lead_sources : []
    const fos = Array.isArray(lto.fos_alternate_access) ? lto.fos_alternate_access : []
    // jobRole / isHod only decide what the dashboard shows; page access stays on `role`.
    const user = { ...(baseUser || {}), loginId: payload.login_id, username: payload.username || baseUser?.username, fullName, jobRole: payload.job_role || null, isHod: Boolean(payload.is_hod) }
    setUserType(role)
    if (role) localStorage.setItem("userType", role)
    else localStorage.removeItem("userType")
    setAlternateAccess(alt)
    setRestrictedLeadSources((prev) => (JSON.stringify(prev) === JSON.stringify(restricted) ? prev : restricted))
    setFosAlternateAccess((prev) => (JSON.stringify(prev) === JSON.stringify(fos) ? prev : fos))
    applyPageAccess(role === "admin" ? null : payload.pages) // admins stay unrestricted
    setCurrentUser((prev) => (prev && prev.loginId === user.loginId && prev.fullName === user.fullName && prev.username === user.username && prev.jobRole === user.jobRole && prev.isHod === user.isHod ? prev : { ...(prev || {}), ...user }))
    localStorage.setItem("alternateAccess", alt || '')
    localStorage.setItem("restrictedLeadSources", JSON.stringify(restricted))
    localStorage.setItem("fosAlternateAccess", JSON.stringify(fos))
    localStorage.setItem("currentUser", JSON.stringify(user))
    return { fullName, alternateAccess: alt, restricted }
  }

  // Keeps the page list in state + localStorage (only rewrites when it actually changed).
  function applyPageAccess(list) {
    const next = Array.isArray(list) ? list : null
    setPageAccess((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next))
    if (next) localStorage.setItem("pageAccess", JSON.stringify(next))
    else localStorage.removeItem("pageAccess")
  }

  // Page-wise access: admins open everything; others only the pages in their page_access list.
  // "master" is true when any Master Data page is allowed.
  const canAccess = (key) => isAdmin() || allows(pageAccess, key)

  // Protected route component. pageKey = the page access key (src/constants/pageAccess.js).
  const ProtectedRoute = ({ children, adminOnly = false, pageKey = null }) => {
    if (!isAuthenticated) {
      return <Navigate to="/login" />;
    }
    
    // If admin-only route and user is not admin, redirect to dashboard
    if (adminOnly && !isAdmin()) {
      showNotification("You don't have permission to access this page", "error");
      return <Navigate to="/" />;
    }
    
    if (pageKey && !canAccess(pageKey)) {
      const first = firstAllowedPage(canAccess)
      // No access to the landing page: send them to the first page they do have.
      if (pageKey === "dashboard" && first && first.href !== "/") return <Navigate to={first.href} replace />
      return <PermissionDenied homeHref={first?.href} homeLabel={first?.label} />
    }

    return children;
  }

  return (
    <AuthContext.Provider value={{ 
      canAccess,
      pageAccess,
      isAuthenticated, 
      login, 
      logout, 
      showNotification,
      dismissNotification,
      currentUser,
      userType, 
      isAdmin: isAdmin,
      alternateAccess,
      loginId: currentUser?.loginId || null,
      fosAlternateAccess,
      getUsernamesToFilter,
      restrictedLeadSources,
      hasLeadSourceRestriction,
      getLeadSourcesToFilter
    }}>
      <DataContext.Provider value={{ userData, fetchUserData }}>
        <Router>
          <div className="flex flex-col h-screen">
            <UpdateBanner />
          <div className="flex flex-1 bg-background text-foreground overflow-hidden">
            {isAuthenticated && (
              <Sidebar
                mobileMenuOpen={mobileMenuOpen}
                setMobileMenuOpen={setMobileMenuOpen}
              />
            )}

            <div className="flex flex-1 flex-col overflow-hidden">
              {isAuthenticated && (
                <MainNav
                  logout={logout}
                  setMobileMenuOpen={setMobileMenuOpen}
                />
              )}

              <main className={`flex-1 overflow-auto ${isAuthenticated ? 'p-4 md:p-6' : ''}`}>
                {isAuthenticated && !sessionChecked ? <RouteFallback /> : (
                <Suspense fallback={<RouteFallback />}>
                <Routes>
                  <Route path="/login" element={!isAuthenticated ? <Login /> : <Navigate to="/" />} />
                  <Route
                    path="/"
                    element={
                      <ProtectedRoute pageKey="dashboard">
                        <Dashboard />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/leads"
                    element={
                      <ProtectedRoute pageKey="leads">
                        <Leads />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/call-tracker"
                    element={
                      <ProtectedRoute pageKey="call-tracker">
                        <CallTracker />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/call-tracker/new"
                    element={
                      <ProtectedRoute pageKey="call-tracker">
                        <CallTrackerForm />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/call-tracker/form"
                    element={
                      <ProtectedRoute pageKey="call-tracker">
                        <CallTrackerForm />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/call-tracker-form"
                    element={
                      <ProtectedRoute pageKey="call-tracker">
                        <CallTrackerForm />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/enquiry-tracker"
                    element={
                      <ProtectedRoute pageKey="enquiry-tracker">
                        <EnquiryTracker />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/enquiry-tracker/form"
                    element={
                      <ProtectedRoute pageKey="enquiry-tracker">
                        <EnquiryTrackerForm />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/enquiry-tracker/new"
                    element={
                      <ProtectedRoute pageKey="enquiry-tracker">
                        <EnquiryTrackerForm />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/quotation"
                    element={
                      <ProtectedRoute pageKey="quotation">
                        <Quotation key="quotation" />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/series-quotation"
                    element={
                      <ProtectedRoute pageKey="series-quotation">
                        <SeriesQuotation key="series-quotation" />
                      </ProtectedRoute>
                    }
                  />
                  <Route path="/quotation-beta" element={<Navigate to="/series-quotation" replace />} />
                  <Route
                    path="/duplicate-logs"
                    element={
                      <ProtectedRoute pageKey="duplicate-logs">
                        <DuplicateEnquiryLogs key="duplicate-logs" />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/fos-weekly-plan"
                    element={
                      <ProtectedRoute pageKey="weekly-plan">
                        <FosWeeklyPlan key="fos-weekly-plan" />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/fos-enquiries"
                    element={
                      <ProtectedRoute pageKey="fos-enquiries">
                        <FosEnquiries key="fos-enquiries" />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/field-sales-logs"
                    element={
                      <ProtectedRoute pageKey="field-sales-logs">
                        <FieldSalesLogs key="field-sales-logs" />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/report"
                    element={
                      <ProtectedRoute pageKey="report">
                        <Report />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/report/lost-details"
                    element={
                      <ProtectedRoute pageKey="report">
                        <LostDetailsPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/master"
                    element={
                      <ProtectedRoute pageKey="master">
                        <Master />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/master/:substage"
                    element={
                      <ProtectedRoute pageKey="master">
                        <Master />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/master/items/:id"
                    element={
                      <ProtectedRoute pageKey="master:items">
                        <ItemDetails />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/setting"
                    element={
                      <ProtectedRoute adminOnly={true}>
                        <Setting />
                      </ProtectedRoute>
                    }
                  />
                  <Route path="*" element={<Navigate to="/" />} />
                </Routes>
                </Suspense>
                )}
              </main>
              {isAuthenticated && <Footer />}
            </div>

            <Notification notifications={notifications} />
          </div>
          </div>
        </Router>
      </DataContext.Provider>
    </AuthContext.Provider>
  )
}

export default App