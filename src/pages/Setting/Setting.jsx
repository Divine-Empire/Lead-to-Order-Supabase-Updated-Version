"use client"

import { useState, useEffect, useContext, useRef } from "react"
import { useNavigate } from "react-router-dom"
import { Shield, User, ShieldAlert, Plus, Pencil, Trash2, CheckSquare, Square, MapPin, RefreshCw, Eye, EyeOff } from "lucide-react"
import { AuthContext } from "../../App"
import supabase from "../../utils/supabase"
import LoadingSpinner from "../../components/LoadingSpinner"
import MasterDialog from "../../components/MasterDialog"
import useConfirmDialog from "../../components/useConfirmDialog"
import ModalView from "../../components/ModalView"
import { PAGES, PAGE_GROUPS, DEFAULT_USER_PAGES, NEW_USER_PAGES } from "../../constants/pageAccess"
import { FilterSearch } from "../../components/FilterBar"

// One category per event, from lto_notification_events.channels.
const eventCategory = (ev) => {
  const ch = ev?.channels || []
  return ch.includes('whatsapp') && ch.includes('email') ? 'both' : ch.includes('email') ? 'email' : 'whatsapp'
}
const CATEGORIES = [
  { key: 'whatsapp', label: 'WhatsApp events' },
  { key: 'email', label: 'Email events' },
  { key: 'both', label: 'WhatsApp + Email events' }
]
const CATEGORY_LABEL = { whatsapp: 'WhatsApp', email: 'Email', both: 'WhatsApp + Email' }

// login.job_role values (Database/76_job_role.sql)
const JOB_ROLES = {
  admin: 'Admin', sc: 'SC', crm: 'CRM', field_sales: 'Field Sales', service_engineer: 'Service Engineer',
  warehouse: 'Warehouse', accountant: 'Accountant', calibration: 'Calibration', purchaser: 'Purchaser'
}

function Setting() {
  const authContext = useContext(AuthContext) || {}
  const {
    currentUser = null,
    isAdmin = () => false,
    showNotification = () => {}
  } = authContext
  const { askConfirm, confirmDialog } = useConfirmDialog()
  const navigate = useNavigate()
  // The admin RPCs need the admin's username + password on every call. The password is
  // asked once on entering Settings and kept in memory only (never storage).
  const credsRef = useRef(null)
  const [credsReady, setCredsReady] = useState(false)
  const [pwInput, setPwInput] = useState('')
  const [pwUsername, setPwUsername] = useState(currentUser?.username || '')
  const [pwError, setPwError] = useState('')
  const [pwBusy, setPwBusy] = useState(false)
  const [showPw, setShowPw] = useState(false)
  const [users, setUsers] = useState([])
  const [isLoading, setIsLoading] = useState(true)
  const [isUpdating, setIsUpdating] = useState(false)

  // Modal state
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [modalMode, setModalMode] = useState('add') // 'add' or 'edit'
  const [editingUsername, setEditingUsername] = useState(null)
  const [formData, setFormData] = useState({
    username: '',
    password: '',
    userType: 'user',
    fullName: '',
    restrictedLeadSources: [],
    fosAlternateAccess: [],
    pageAccess: NEW_USER_PAGES,
    whatsappNumber: '', email: '', position: '', department: '', canLogin: true, jobRole: '', isHod: false,
    notifyEvents: []
  })
  // Names seen as receiver / assigned person on enquiries and leads (FOS Enquiries picker)
  const [fosNameOptions, setFosNameOptions] = useState([])
  const [fosNameQuery, setFosNameQuery] = useState('')
  const [eventOptions, setEventOptions] = useState([]) // lto_notification_events: what a user can be messaged about
  const [rulesByUser, setRulesByUser] = useState(new Map()) // login id -> { events: [event_key], channel }
  const [leadSourceOptions, setLeadSourceOptions] = useState([])
  const [visiblePasswords, setVisiblePasswords] = useState(new Set())
  const [userSearch, setUserSearch] = useState('')
  const [pagesUser, setPagesUser] = useState(null) // user whose page list is open in the dialog
  const [accessUser, setAccessUser] = useState(null) // user whose Data Access is open in the view dialog
  const [showFormPassword, setShowFormPassword] = useState(false)

  const togglePasswordVisibility = (username) => {
    setVisiblePasswords(prev => {
      const next = new Set(prev)
      next.has(username) ? next.delete(username) : next.add(username)
      return next
    })
  }

  useEffect(() => {
    fetchNotifyData()
    fetchLeadSourceOptions()
    fetchFosNames()
  }, [])

  const isNotAuthorized = (err) => /not authorized/i.test(err?.message || '')

  // Calls an admin RPC with the in-memory credentials; a 'not authorized' answer clears them and re-prompts.
  const callAdminRpc = async (fn, args = {}) => {
    const creds = credsRef.current
    if (!creds) {
      setCredsReady(false)
      const err = new Error('Please confirm your password.')
      err.handled = true
      throw err
    }
    const { data, error } = await supabase.rpc(fn, { p_admin_username: creds.username, p_admin_password: creds.password, ...args })
    if (error) {
      if (isNotAuthorized(error)) {
        credsRef.current = null
        setCredsReady(false)
        setPwInput('')
        setPwError('')
        showNotification("Please confirm your password again", "error")
        error.handled = true
      }
      throw error
    }
    return data
  }

  const normalizeUsers = (data) => (data || []).map(u => ({
    ...u,
    userType: u.role || 'user',
    fullName: u.full_name || '',
    restrictedLeadSources: u.restricted_lead_sources || [],
    fosAlternateAccess: u.fos_alternate_access || [],
    whatsappNumber: u.profile?.whatsapp_number || '',
    email: u.profile?.email || '',
    position: u.profile?.position || '',
    department: u.profile?.department || '',
    canLogin: u.can_login !== false,
    jobRole: u.job_role || '',
    isHod: Boolean(u.is_hod),
    // Admins see every page (no list stored); others come back with their explicit list.
    pageAccess: u.role === 'admin' ? DEFAULT_USER_PAGES : (Array.isArray(u.pages) ? u.pages : [])
  }))

  const applyUsers = (data) => {
    const list = normalizeUsers(data).sort((a, b) => a.fullName.trim().localeCompare(b.fullName.trim()))
    setUsers(list)
    const map = new Map()
    list.forEach(u => {
      if (Array.isArray(u.events) && u.events.length) map.set(u.id, { events: u.events.map(e => e.event_key) })
    })
    setRulesByUser(map)
  }

  const handleConfirmPassword = async (e) => {
    e.preventDefault()
    if (!pwUsername.trim() || !pwInput) {
      setPwError('Enter your username and password')
      return
    }
    setPwBusy(true)
    setPwError('')
    try {
      const { data, error } = await supabase.rpc('app_lto_list_users', { p_admin_username: pwUsername.trim(), p_admin_password: pwInput })
      if (error) {
        if (isNotAuthorized(error)) setPwError('Not authorized: wrong username or password')
        else setPwError(error.message || 'Could not verify your password')
        return
      }
      credsRef.current = { username: pwUsername.trim(), password: pwInput }
      applyUsers(data)
      setIsLoading(false)
      setPwInput('')
      setCredsReady(true)
    } catch (err) {
      console.error("Error verifying password:", err)
      setPwError('Could not verify your password')
    } finally {
      setPwBusy(false)
    }
  }

  const fetchFosNames = async () => {
    try {
      const { data, error } = await supabase.rpc('lto_fos_person_names')
      if (error) throw error
      setFosNameOptions(data || [])
    } catch (error) {
      console.error("Error fetching FOS person names:", error)
    }
  }

  const fetchNotifyData = async () => {
    try {
      const { data: events, error: eErr } = await supabase.from('lto_notification_events').select('event_key, label, description, channels').eq('is_active', true).order('label', { ascending: true })
      if (eErr) throw eErr
      setEventOptions(events || [])
    } catch (error) {
      console.error("Error fetching notification events:", error)
      showNotification("Failed to fetch notification events", "error")
    }
  }

  const fetchLeadSourceOptions = async () => {
    try {
      const { data, error } = await supabase
        .from('lto_dropdown')
        .select('value')
        .eq('category', 'lead_source')
        .order('value', { ascending: true })

      if (error) throw error
      setLeadSourceOptions((data || []).map(d => d.value).filter(Boolean))
    } catch (error) {
      console.error("Error fetching lead source options:", error)
      showNotification("Failed to fetch lead source list", "error")
    }
  }

  const fetchUsers = async () => {
    if (!credsRef.current) return
    setIsLoading(true)
    try {
      applyUsers(await callAdminRpc('app_lto_list_users'))
    } catch (error) {
      console.error("Error fetching users:", error)
      if (!error.handled) showNotification(error.message || "Failed to fetch users", "error")
    } finally {
      setIsLoading(false)
    }
  }

  const handleDeleteUser = async (username) => {
    if (username === currentUser.username) {
      showNotification("You cannot delete your own account", "error")
      return
    }
    const target = users.find(u => u.username === username)

    askConfirm({
      title: "Delete user?",
      message: `Are you sure you want to delete user '${username}'?`,
      confirmText: "Delete",
    }, async () => {
      setIsUpdating(true)
      try {
        await callAdminRpc('app_lto_delete_user', { p_login_id: target?.id })
        showNotification(`Deleted user ${username}`, "success")
        await fetchUsers()
      } catch (error) {
        console.error("Error deleting user:", error)
        if (!error.handled) showNotification(error.message || "Failed to delete user", "error")
      } finally {
        setIsUpdating(false)
      }
    })
  }

  const handleRefresh = () => {
    fetchUsers()
    fetchNotifyData()
    fetchLeadSourceOptions()
  }

  const openAddModal = () => {
    setModalMode('add')
    setFormData({ username: '', password: '', userType: 'user', fullName: '', restrictedLeadSources: [], fosAlternateAccess: [], pageAccess: NEW_USER_PAGES, whatsappNumber: '', email: '', position: '', department: '', canLogin: true, jobRole: '', isHod: false, notifyEvents: [] })
    setFosNameQuery('')
    setShowFormPassword(false)
    setIsModalOpen(true)
  }

  const openEditModal = (user) => {
    setModalMode('edit')
    setShowFormPassword(false)
    setEditingUsername(user.username)
    setFormData({
      username: user.username,
      password: user.password || '',
      userType: user.userType || user.usertype || 'user',
      fullName: user.fullName || user.full_name || '',
      restrictedLeadSources: user.restrictedLeadSources || user.restricted_lead_sources || [],
      fosAlternateAccess: user.fosAlternateAccess || user.fos_alternate_access || [],
      pageAccess: user.pageAccess || DEFAULT_USER_PAGES,
      whatsappNumber: user.whatsappNumber || '',
      email: user.email || '',
      position: user.position || '',
      department: user.department || '',
      canLogin: user.canLogin !== false,
      jobRole: user.jobRole || '',
      isHod: Boolean(user.isHod),
      notifyEvents: rulesByUser.get(user.id)?.events || []
    })
    setFosNameQuery('')
    setIsModalOpen(true)
  }

  const handlePageToggle = (key) => {
    setFormData(prev => {
      const current = prev.pageAccess || []
      return { ...prev, pageAccess: current.includes(key) ? current.filter(k => k !== key) : [...current, key] }
    })
  }

  // Tick / clear every page of one group (or all pages when group is null).
  const setPagesFor = (group, on) => {
    const keys = PAGES.filter(p => !group || p.group === group).map(p => p.key)
    setFormData(prev => {
      const rest = (prev.pageAccess || []).filter(k => !keys.includes(k))
      return { ...prev, pageAccess: on ? [...rest, ...keys] : rest }
    })
  }

  const handleFosNameToggle = (name) => {
    setFormData(prev => {
      const current = prev.fosAlternateAccess || []
      return {
        ...prev,
        fosAlternateAccess: current.includes(name) ? current.filter(v => v !== name) : [...current, name]
      }
    })
  }

  // Plain multi-select toggle -- unlike ScDistributionMaster's version there's
  // no "ALL SOURCES" sentinel here: an empty list simply means "not
  // restricted," so no shortcut/mutual-exclusion handling is needed.
  const handleLeadSourceToggle = (option) => {
    setFormData(prev => {
      const current = prev.restrictedLeadSources || [];
      const next = current.includes(option)
        ? current.filter(v => v !== option)
        : [...current, option];
      return { ...prev, restrictedLeadSources: next };
    });
  }

  const handleNotifyEventToggle = (key) => {
    setFormData(prev => {
      const current = prev.notifyEvents || []
      return { ...prev, notifyEvents: current.includes(key) ? current.filter(k => k !== key) : [...current, key] }
    })
  }

  const handleFormSubmit = async (e) => {
    e.preventDefault()
    const canLogin = formData.canLogin !== false
    if (canLogin && !formData.username) {
      showNotification("Username is required", "error")
      return
    }
    if (canLogin && modalMode === 'add' && !formData.password) {
      showNotification("Password is required for new users", "error")
      return
    }
    const whatsapp = String(formData.whatsappNumber || '').replace(/\D/g, '')
    if (whatsapp && !/^[6-9]\d{9}$/.test(whatsapp)) {
      showNotification("WhatsApp number must be a 10-digit mobile number", "error")
      return
    }
    const email = String(formData.email || '').trim().toLowerCase()
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      showNotification("Enter a valid email address", "error")
      return
    }
    if ((formData.notifyEvents || []).length) {
      const categories = (formData.notifyEvents || []).map(k => eventCategory(eventOptions.find(ev => ev.event_key === k)))
      const needsWhatsapp = categories.some(c => c !== 'email')
      const needsEmail = categories.some(c => c !== 'whatsapp')
      if (needsWhatsapp && !whatsapp) {
        showNotification("Add a WhatsApp number to send this user WhatsApp messages", "error")
        return
      }
      if (needsEmail && !email) {
        showNotification("Add an email address to send this user emails", "error")
        return
      }
    }
    const fullName = String(formData.fullName || '').replace(/\s+/g, ' ').trim().toUpperCase()
    if (!fullName) {
      showNotification("Full Name is required", "error")
      return
    }
    const nameTaken = users.some(u => u.username !== editingUsername && String(u.fullName || '').trim().toUpperCase() === fullName)
    if (nameTaken) {
      showNotification("Another user already has this Full Name", "error")
      return
    }
    if (
      modalMode === 'edit' &&
      editingUsername === currentUser.username &&
      formData.userType !== (isAdmin() ? 'admin' : 'user')
    ) {
      showNotification("You cannot change your own role", "error")
      return
    }

    if (canLogin && formData.userType !== 'admin' && (formData.pageAccess || []).length === 0) {
      showNotification("Select at least one page this user can open", "error")
      return
    }

    // Contact-only entries need no credentials: the DB generates the internal username and a
    // random password when the username is blank, and can_login = false blocks sign-in.
    const events = (formData.notifyEvents || []).map(event_key => ({
      event_key,
      channel: eventCategory(eventOptions.find(ev => ev.event_key === event_key))
    }))
    const pUser = {
      username: formData.username || '',
      full_name: fullName,
      role: formData.userType,
      can_login: canLogin,
      job_role: formData.jobRole,
      is_hod: formData.isHod,
      profile: {
        whatsapp_number: whatsapp || null,
        email: email || null,
        position: formData.position.trim() || null,
        department: formData.department.trim() || null
      },
      restricted_lead_sources: formData.restrictedLeadSources,
      fos_alternate_access: formData.userType === 'admin' ? [] : formData.fosAlternateAccess,
      // Admin sees every page, so no list is stored for them.
      pages: formData.userType === 'admin' ? [] : formData.pageAccess,
      events
    }
    if (formData.password) pUser.password = formData.password
    if (modalMode === 'edit') pUser.id = users.find(u => u.username === editingUsername)?.id

    setIsUpdating(true)
    try {
      await callAdminRpc('app_lto_save_user', { p_user: pUser })
      showNotification(modalMode === 'add' ? "User added successfully" : "User updated successfully", "success")
      setIsModalOpen(false)
      await fetchUsers()
    } catch (error) {
      console.error("Error saving user:", error)
      if (!error.handled) showNotification(error.message || "Failed to save user", "error")
    } finally {
      setIsUpdating(false)
    }
  }

  if (!isAdmin()) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center h-full p-8">
        <div className="bg-card p-8 rounded-lg text-center max-w-md w-full border">
          <div className="mx-auto w-16 h-16 bg-destructive/10 rounded-full flex items-center justify-center mb-4">
            <ShieldAlert className="w-8 h-8 text-destructive" aria-hidden="true" />
          </div>
          <h2 className="text-lg font-semibold text-foreground mb-2">Access Denied</h2>
          <p className="text-sm text-muted-foreground">
            You do not have permission to view or manage settings. Only administrators can access this page.
          </p>
        </div>
      </div>
    )
  }

  const query = userSearch.trim().toLowerCase()
  const visibleUsers = query
    ? users.filter((u) => `${u.fullName || ''} ${u.username || ''}`.toLowerCase().includes(query))
    : users

  return (
    <div className="flex flex-col gap-3 h-full min-h-0">
      {/* Header */}
      <div className="flex shrink-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
            <Shield className="h-4 w-4 text-primary" aria-hidden="true" />
            User Management
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">Manage user accounts, credentials, and lead-source data access.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <FilterSearch
            value={userSearch}
            onChange={setUserSearch}
            placeholder="Search by full name or username..."
            className="!flex-none w-full sm:w-72"
          />
          <span className="inline-flex h-7 items-center rounded-full border bg-secondary px-3 text-xs font-medium text-foreground tabular-nums">
            {userSearch.trim() ? `${visibleUsers.length} of ${users.length}` : users.length} Active Users
          </span>
          <button
            type="button"
            onClick={handleRefresh}
            disabled={isLoading}
            className="inline-flex h-9 items-center gap-2 rounded-md border border-input bg-card px-3 text-sm font-medium text-foreground transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw size={16} className={isLoading ? "animate-spin" : ""} aria-hidden="true" />
            Refresh
          </button>
          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex h-9 items-center gap-2 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            <Plus size={16} aria-hidden="true" />
            Add User
          </button>
        </div>
      </div>

      {/* User Management Section */}
      <div className="min-h-0 flex-1 overflow-auto rounded-lg border bg-card">
        {isLoading ? (
          <div className="p-12">
            <LoadingSpinner fullScreen={false} text="Loading users..." />
          </div>
        ) : (
          <table className="w-full border-separate border-spacing-0 text-left text-sm" aria-label="Users">
            <thead className="sticky top-0 z-10 bg-secondary">
              <tr className="text-xs font-semibold text-brand-800">
                <th scope="col" className="border-b bg-secondary px-4 py-2.5">Actions</th>
                <th scope="col" className="border-b bg-secondary px-4 py-2.5">Full Name</th>
                <th scope="col" className="border-b bg-secondary px-4 py-2.5">Username</th>
                <th scope="col" className="border-b bg-secondary px-4 py-2.5">Password</th>
                <th scope="col" className="border-b bg-secondary px-4 py-2.5">Role</th>
                <th scope="col" className="border-b bg-secondary px-4 py-2.5">Page Access</th>
                <th scope="col" className="border-b bg-secondary px-4 py-2.5">Data Access</th>
                <th scope="col" className="border-b bg-secondary px-4 py-2.5">Contact</th>
              </tr>
            </thead>
            <tbody className="bg-card">
              {visibleUsers.map((user) => {
                const isSelf = user.username === currentUser.username
                const isPasswordVisible = visiblePasswords.has(user.username)
                return (
                  <tr key={user.username} className="hover:bg-secondary/60 transition-colors">
                    <td className="whitespace-nowrap border-b px-4 py-3">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEditModal(user)}
                          className="flex h-8 w-8 items-center justify-center rounded-md transition-colors text-info hover:bg-accent"
                          aria-label={`Edit ${user.username}`}
                          title="Edit User"
                        >
                          <Pencil size={16} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteUser(user.username)}
                          disabled={isSelf}
                          className="flex h-8 w-8 items-center justify-center rounded-md transition-colors text-destructive hover:bg-destructive/10 disabled:cursor-not-allowed disabled:opacity-40"
                          aria-label={`Delete ${user.username}`}
                          title={isSelf ? "You cannot delete your own account" : "Delete User"}
                        >
                          <Trash2 size={16} aria-hidden="true" />
                        </button>
                      </div>
                    </td>
                    <td className="whitespace-nowrap border-b px-4 py-3 font-medium text-foreground">
                      {user.fullName || <span className="font-normal text-muted-foreground">No Full Name set</span>}
                    </td>
                    <td className="whitespace-nowrap border-b px-4 py-3 font-mono text-xs text-foreground">
                      {user.username}
                    </td>
                    <td className="whitespace-nowrap border-b px-4 py-3">
                      <div className="flex items-center gap-1">
                        <span className="font-mono text-muted-foreground">
                          {isPasswordVisible ? (user.password || "") : "•".repeat(Math.max(6, (user.password || "").length))}
                        </span>
                        <button
                          type="button"
                          onClick={() => togglePasswordVisibility(user.username)}
                          className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                          aria-label={isPasswordVisible ? `Hide password for ${user.username}` : `Show password for ${user.username}`}
                          aria-pressed={isPasswordVisible}
                          title={isPasswordVisible ? "Hide password" : "Show password"}
                        >
                          {isPasswordVisible ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
                        </button>
                      </div>
                    </td>
                    <td className="whitespace-nowrap border-b px-4 py-3">
                      {user.userType === 'admin' ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground">
                          <Shield className="h-3.5 w-3.5" aria-hidden="true" />
                          Admin
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 rounded-full border bg-secondary px-2.5 py-1 text-xs font-medium text-foreground">
                          <User className="h-3.5 w-3.5" aria-hidden="true" />
                          User
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap border-b px-4 py-3">
                      {user.userType === 'admin' ? (
                        <span className="inline-flex items-center rounded-full border border-success/30 bg-success/10 px-2.5 py-1 text-xs font-medium text-success">
                          All pages
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setPagesUser(user)}
                          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-primary/30 bg-primary/5 px-2.5 text-xs font-medium text-primary transition-colors hover:bg-primary/10"
                          aria-label={`View page access for ${user.username}`}
                        >
                          <Eye size={14} aria-hidden="true" />
                          {user.pageAccess.length} {user.pageAccess.length === 1 ? 'page' : 'pages'}
                        </button>
                      )}
                    </td>
                    <td className="border-b px-4 py-3">
                      {user.userType === 'admin' ? (
                        <span className="inline-flex items-center rounded-full border border-success/30 bg-success/10 px-2.5 py-1 text-xs font-medium text-success">
                          All Records (Full Access)
                        </span>
                      ) : (user.restrictedLeadSources && user.restrictedLeadSources.length > 0) || (user.fosAlternateAccess && user.fosAlternateAccess.length > 0) ? (
                        <button
                          type="button"
                          onClick={() => setAccessUser(user)}
                          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-primary/30 bg-primary/5 px-2.5 text-xs font-medium text-primary transition-colors hover:bg-primary/10"
                          aria-label={`View data access for ${user.username}`}
                        >
                          <Eye size={14} aria-hidden="true" />
                          View
                        </button>
                      ) : (
                        <span className="text-xs text-muted-foreground">Own records (by name)</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap border-b px-4 py-3 text-xs">
                      {!user.canLogin && (
                        <span className="mb-1 inline-flex items-center rounded-full border bg-secondary px-2 py-0.5 font-medium text-muted-foreground">Contact only</span>
                      )}
                      {(user.jobRole || user.isHod) && (
                        <p className="font-medium text-primary">{[JOB_ROLES[user.jobRole], user.isHod && 'HOD'].filter(Boolean).join(', ')}</p>
                      )}
                      {user.position && <p className="font-medium text-foreground">{user.position}{user.department ? ` | ${user.department}` : ''}</p>}
                      {user.whatsappNumber && <p className="font-mono text-muted-foreground">{user.whatsappNumber}</p>}
                      {user.email && <p className="text-muted-foreground">{user.email}</p>}
                      {rulesByUser.get(user.id)?.events.length > 0 && (
                        <p className="mt-1 text-primary">
                          {rulesByUser.get(user.id).events.map(k => {
                            const ev = eventOptions.find(e => e.event_key === k)
                            return ev ? `${ev.label} (${CATEGORY_LABEL[eventCategory(ev)]})` : k
                          }).join(', ')}
                        </p>
                      )}
                      {!user.jobRole && !user.isHod && !user.position && !user.whatsappNumber && !user.email && user.canLogin && <span className="text-muted-foreground">-</span>}
                    </td>
                  </tr>
                )
              })}
              {visibleUsers.length === 0 && (
                <tr>
                  <td colSpan="8" className="px-6 py-8 text-center text-muted-foreground">
                    {users.length === 0 ? 'No users found.' : 'No users match your search.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </div>

      <ModalView
        isOpen={Boolean(pagesUser)}
        onClose={() => setPagesUser(null)}
        title={pagesUser ? `Page Access - ${pagesUser.fullName || pagesUser.username}` : ''}
        maxWidth="max-w-xl"
      >
        {pagesUser && (
          <div className="space-y-4 text-sm">
            {PAGE_GROUPS.map((group) => {
              const allowed = PAGES.filter(p => p.group === group && pagesUser.pageAccess.includes(p.key))
              return (
                <div key={group}>
                  <p className="mb-1.5 font-medium text-foreground">{group}</p>
                  {allowed.length === 0 ? (
                    <p className="text-muted-foreground">No pages</p>
                  ) : (
                    <div className="flex flex-wrap gap-1">
                      {allowed.map((p) => (
                        <span key={p.key} className="inline-flex items-center rounded-full border bg-secondary px-2 py-0.5 text-xs font-medium text-foreground">{p.label}</span>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </ModalView>

      <ModalView
        isOpen={Boolean(accessUser)}
        onClose={() => setAccessUser(null)}
        title={accessUser ? `Data Access - ${accessUser.fullName || accessUser.username}` : ''}
        maxWidth="max-w-xl"
      >
        {accessUser && (
          <div className="space-y-4 text-sm">
            <div>
              <p className="mb-1.5 font-medium text-foreground">Lead sources</p>
              {accessUser.restrictedLeadSources && accessUser.restrictedLeadSources.length > 0 ? (
                <div className="flex flex-wrap gap-1">
                  {accessUser.restrictedLeadSources.map((src) => (
                    <span key={src} className="inline-flex items-center gap-1 rounded-full border border-warning/40 bg-warning/15 px-2 py-0.5 text-xs font-medium text-foreground">
                      <MapPin className="h-3 w-3" aria-hidden="true" />
                      {src}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="text-muted-foreground">Own records (by name)</p>
              )}
            </div>
            {accessUser.fosAlternateAccess && accessUser.fosAlternateAccess.length > 0 && (
              <div>
                <p className="mb-1.5 font-medium text-foreground">FOS Enquiries: also sees</p>
                <div className="flex flex-wrap gap-1">
                  {accessUser.fosAlternateAccess.map((p) => (
                    <span key={p} className="inline-flex items-center rounded-full border bg-secondary px-2 py-0.5 text-xs font-medium text-foreground">{p}</span>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </ModalView>

      {/* Confirm-password modal: the admin RPCs need the admin's credentials */}
      {!credsReady && (
        <MasterDialog title="Confirm your password" onClose={() => navigate('/')} maxWidth="max-w-sm">
          <form onSubmit={handleConfirmPassword} className="p-4 space-y-4">
            <p className="text-sm text-muted-foreground">Enter your password to manage users.</p>
            <div>
              <label htmlFor="confirm-username" className="mb-1 block text-sm font-medium text-foreground">Username</label>
              <input
                id="confirm-username"
                type="text"
                value={pwUsername}
                onChange={(e) => setPwUsername(e.target.value)}
                className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none"
                autoComplete="username"
              />
            </div>
            <div>
              <label htmlFor="confirm-password" className="mb-1 block text-sm font-medium text-foreground">Password</label>
              <div className="relative">
                <input
                  id="confirm-password"
                  type={showPw ? 'text' : 'password'}
                  value={pwInput}
                  onChange={(e) => setPwInput(e.target.value)}
                  className="h-9 w-full rounded-md border border-input bg-card px-3 pr-10 text-sm focus:border-primary focus:outline-none"
                  autoComplete="current-password"
                  autoFocus
                />
                <button
                  type="button"
                  onClick={() => setShowPw(v => !v)}
                  className="absolute right-1 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  aria-label={showPw ? 'Hide password' : 'Show password'}
                >
                  {showPw ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
                </button>
              </div>
            </div>
            {pwError && <p role="alert" className="text-sm text-destructive">{pwError}</p>}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => navigate('/')}
                className="h-9 px-4 rounded-md border border-input bg-card text-sm font-medium text-foreground transition-colors hover:bg-accent"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={pwBusy}
                className="h-9 px-4 rounded-md bg-primary text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {pwBusy ? 'Checking...' : 'Continue'}
              </button>
            </div>
          </form>
        </MasterDialog>
      )}

      {/* Add/Edit User Modal */}
      {isModalOpen && (
        <MasterDialog
          title={modalMode === 'add' ? 'Add New User' : 'Edit User'}
          onClose={() => setIsModalOpen(false)}
          maxWidth="max-w-xl"
        >
          <form onSubmit={handleFormSubmit} className="p-4 space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="user-username" className="mb-1 block text-sm font-medium text-foreground">Username</label>
                <input
                  id="user-username"
                  type="text"
                  value={formData.username}
                  onChange={(e) => setFormData({...formData, username: e.target.value})}
                  className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none"
                  placeholder={formData.canLogin === false ? "Optional for contact only" : "e.g. jdoe"}
                  required={formData.canLogin !== false}
                />
              </div>
              <div>
                <label htmlFor="user-fullname" className="mb-1 block text-sm font-medium text-foreground">Full Name</label>
                <input
                  id="user-fullname"
                  type="text"
                  value={formData.fullName}
                  onChange={(e) => setFormData({...formData, fullName: e.target.value})}
                  className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm uppercase focus:border-primary focus:outline-none"
                  placeholder="e.g. RISHABH CHOUBEY"
                  required
                />
              </div>
            </div>
            <p className="-mt-2 text-xs text-muted-foreground">
              Type the Full Name exactly as the "SC Assigned" name on leads/enquiries so this user only sees records assigned to them.
            </p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="user-whatsapp" className="mb-1 block text-sm font-medium text-foreground">WhatsApp Number</label>
                <input
                  id="user-whatsapp"
                  type="tel"
                  inputMode="numeric"
                  maxLength={10}
                  value={formData.whatsappNumber}
                  onChange={(e) => setFormData({...formData, whatsappNumber: e.target.value.replace(/\D/g, '').slice(0, 10)})}
                  className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none"
                  placeholder="10-digit mobile"
                />
              </div>
              <div>
                <label htmlFor="user-email" className="mb-1 block text-sm font-medium text-foreground">Email</label>
                <input
                  id="user-email"
                  type="email"
                  value={formData.email}
                  onChange={(e) => setFormData({...formData, email: e.target.value})}
                  className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none"
                  placeholder="name@company.com"
                />
              </div>
              <div>
                <label htmlFor="user-position" className="mb-1 block text-sm font-medium text-foreground">Position</label>
                <input
                  id="user-position"
                  type="text"
                  value={formData.position}
                  onChange={(e) => setFormData({...formData, position: e.target.value})}
                  className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none"
                  placeholder="e.g. Sales Head"
                />
              </div>
              <div>
                <label htmlFor="user-department" className="mb-1 block text-sm font-medium text-foreground">Department</label>
                <input
                  id="user-department"
                  type="text"
                  value={formData.department}
                  onChange={(e) => setFormData({...formData, department: e.target.value})}
                  className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none"
                  placeholder="Optional"
                />
              </div>
              <div>
                <label htmlFor="user-job-role" className="mb-1 block text-sm font-medium text-foreground">Job Role</label>
                <select
                  id="user-job-role"
                  value={formData.jobRole}
                  onChange={(e) => setFormData({...formData, jobRole: e.target.value})}
                  className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none"
                >
                  <option value="">Not set</option>
                  {Object.entries(JOB_ROLES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </select>
                <p className="mt-1 text-xs text-muted-foreground">Decides the dashboard only, not page access.</p>
              </div>
              <label className="flex items-center gap-2 text-sm font-medium text-foreground">
                <input
                  type="checkbox"
                  checked={formData.isHod}
                  onChange={(e) => setFormData({...formData, isHod: e.target.checked})}
                  className="h-4 w-4 accent-primary"
                />
                HOD (sees the whole team on the dashboard)
              </label>
            </div>
            <label className="flex items-center gap-2 text-sm font-medium text-foreground">
              <input
                type="checkbox"
                checked={formData.canLogin !== false}
                onChange={(e) => setFormData({...formData, canLogin: e.target.checked})}
                className="h-4 w-4 rounded border-input"
              />
              Can sign in to this app
              <span className="font-normal text-muted-foreground">(untick for a contact that only receives WhatsApp / mail)</span>
            </label>
            <div className="rounded-md border p-3">
              <p className="mb-2 text-sm font-medium text-foreground">Send this user messages for</p>
              {eventOptions.length === 0 ? (
                <p className="text-xs text-muted-foreground">No events available.</p>
              ) : (
                <div className="space-y-3">
                  {CATEGORIES.map(cat => {
                    const list = eventOptions.filter(ev => eventCategory(ev) === cat.key)
                    if (!list.length) return null
                    return (
                      <fieldset key={cat.key} className="space-y-1.5">
                        <legend className="mb-1 text-xs font-semibold text-brand-800">{cat.label}</legend>
                        {list.map(ev => (
                          <label key={ev.event_key} className="flex items-start gap-2 text-sm text-foreground">
                            <input
                              type="checkbox"
                              checked={(formData.notifyEvents || []).includes(ev.event_key)}
                              onChange={() => handleNotifyEventToggle(ev.event_key)}
                              className="mt-0.5 h-4 w-4 rounded border-input"
                            />
                            <span>
                              {ev.label}
                              {ev.description && <span className="block text-xs text-muted-foreground">{ev.description}</span>}
                            </span>
                          </label>
                        ))}
                      </fieldset>
                    )
                  })}
                </div>
              )}
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="user-password" className="mb-1 block text-sm font-medium text-foreground">
                  Password
                  {modalMode === 'edit' && <span className="ml-1 font-normal text-muted-foreground">(optional)</span>}
                </label>
                <div className="relative">
                  <input
                    id="user-password"
                    type={showFormPassword ? "text" : "password"}
                    value={formData.password}
                    onChange={(e) => setFormData({...formData, password: e.target.value})}
                    className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none pr-10"
                    placeholder={modalMode === 'edit' ? "Enter new password" : "Enter password"}
                    required={modalMode === 'add' && formData.canLogin !== false}
                  />
                  <button
                    type="button"
                    onClick={() => setShowFormPassword(v => !v)}
                    className="absolute right-1.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                    aria-label={showFormPassword ? "Hide password" : "Show password"}
                    aria-pressed={showFormPassword}
                    title={showFormPassword ? "Hide password" : "Show password"}
                  >
                    {showFormPassword ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                  </button>
                </div>
                {modalMode === 'edit' && (
                  <p className="mt-1 text-xs text-muted-foreground">Leave blank to keep the current password.</p>
                )}
              </div>
              <div>
                <label htmlFor="user-role" className="mb-1 block text-sm font-medium text-foreground">Role</label>
                <select
                  id="user-role"
                  value={formData.userType}
                  onChange={(e) => setFormData({...formData, userType: e.target.value})}
                  className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none"
                >
                  <option value="user">User (Assigned Access Only)</option>
                  <option value="admin">Admin</option>
                </select>
              </div>
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <p className="text-sm font-medium text-foreground">Page Access</p>
                {formData.userType !== 'admin' && (
                  <span className="flex items-center gap-3 text-xs">
                    <button type="button" onClick={() => setPagesFor(null, true)} className="font-medium text-primary hover:underline">Select all</button>
                    <button type="button" onClick={() => setPagesFor(null, false)} className="font-medium text-destructive hover:underline">Clear</button>
                  </span>
                )}
              </div>
              {formData.userType === 'admin' ? (
                <p className="rounded-lg border bg-secondary/50 p-3 text-xs text-muted-foreground">Admins can open every page, including Settings.</p>
              ) : (
                <>
                  <div className="max-h-56 space-y-3 overflow-y-auto rounded-lg border bg-secondary/50 p-3">
                    {PAGE_GROUPS.map((group) => (
                      <div key={group}>
                        <div className="mb-1 flex items-center justify-between">
                          <p className="text-xs font-semibold text-brand-800">{group}</p>
                          <span className="flex items-center gap-2 text-xs">
                            <button type="button" onClick={() => setPagesFor(group, true)} className="text-primary hover:underline">All</button>
                            <button type="button" onClick={() => setPagesFor(group, false)} className="text-muted-foreground hover:underline">None</button>
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          {PAGES.filter(p => p.group === group).map((p) => {
                            const checked = (formData.pageAccess || []).includes(p.key)
                            return (
                              <button
                                key={p.key}
                                type="button"
                                role="checkbox"
                                aria-checked={checked}
                                onClick={() => handlePageToggle(p.key)}
                                className={`flex w-full items-center gap-2 rounded-md border p-2 text-left text-xs font-medium transition-colors ${
                                  checked
                                    ? "border-primary/40 bg-card font-semibold text-foreground"
                                    : "border-transparent bg-transparent text-muted-foreground hover:bg-card"
                                }`}
                              >
                                {checked ? <CheckSquare className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" /> : <Square className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
                                <span className="truncate">{p.label}</span>
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>

            {formData.userType !== 'admin' && (
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <p className="text-sm font-medium text-foreground">Restrict to Lead Source(s)</p>
                  <span className="text-xs text-muted-foreground">Optional</span>
                </div>
                <p className="mb-2 text-xs text-muted-foreground">
                  Leave unchecked to use the normal "own name" access above. If you check
                  any source(s) here, this user will instead see EVERY record tagged with
                  that source, regardless of who it's assigned to.
                </p>
                <div className="grid max-h-40 grid-cols-2 gap-2 overflow-y-auto rounded-lg border bg-secondary/50 p-3">
                  {leadSourceOptions.length === 0 ? (
                    <span className="col-span-2 text-xs text-muted-foreground">No lead sources configured yet.</span>
                  ) : leadSourceOptions.map((opt) => {
                    const checked = (formData.restrictedLeadSources || []).includes(opt);
                    return (
                      <button
                        key={opt}
                        type="button"
                        role="checkbox"
                        aria-checked={checked}
                        onClick={() => handleLeadSourceToggle(opt)}
                        className={`flex w-full items-center gap-2 rounded-md border p-2 text-left text-xs font-medium transition-colors ${
                          checked
                            ? "border-primary/40 bg-card font-semibold text-foreground"
                            : "border-transparent bg-transparent text-muted-foreground hover:bg-card"
                        }`}
                      >
                        {checked ? <CheckSquare className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" /> : <Square className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
                        <span className="truncate">{opt}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {formData.userType !== 'admin' && (
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <p className="text-sm font-medium text-foreground">FOS Enquiries: also show records of</p>
                  <span className="text-xs text-muted-foreground">
                    {(formData.fosAlternateAccess || []).length > 0 ? `${formData.fosAlternateAccess.length} selected` : 'Optional'}
                  </span>
                </div>
                <p className="mb-2 text-xs text-muted-foreground">
                  For a HOD: pick the people whose enquiries (as Enquiry Receiver or Assigned Person) this user should also see in the
                  FOS Enquiries stage. This applies to FOS Enquiries only.
                </p>
                <input
                  type="text"
                  value={fosNameQuery}
                  onChange={(e) => setFosNameQuery(e.target.value)}
                  placeholder="Search name"
                  aria-label="Search person"
                  className="mb-2 h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none"
                />
                <div className="grid max-h-44 grid-cols-1 gap-1 overflow-y-auto rounded-lg border bg-secondary/50 p-2 sm:grid-cols-2">
                  {(() => {
                    const selected = formData.fosAlternateAccess || []
                    const q = fosNameQuery.trim().toUpperCase()
                    const names = [...new Set([...selected, ...fosNameOptions])]
                    // Selected people first, then the rest alphabetically; the search narrows both.
                    const shown = names
                      .filter((n) => !q || n.includes(q))
                      .sort((a, b) => (selected.includes(b) ? 1 : 0) - (selected.includes(a) ? 1 : 0) || a.localeCompare(b))
                    if (shown.length === 0) {
                      return <span className="col-span-2 p-1 text-xs text-muted-foreground">{fosNameOptions.length === 0 ? 'No names found yet.' : 'No match.'}</span>
                    }
                    return shown.map((name) => {
                      const checked = selected.includes(name)
                      return (
                        <button
                          key={name}
                          type="button"
                          role="checkbox"
                          aria-checked={checked}
                          onClick={() => handleFosNameToggle(name)}
                          className={`flex w-full items-center gap-2 rounded-md border p-2 text-left text-xs font-medium transition-colors ${
                            checked
                              ? "border-primary/40 bg-card font-semibold text-foreground"
                              : "border-transparent bg-transparent text-muted-foreground hover:bg-card"
                          }`}
                        >
                          {checked ? <CheckSquare className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" /> : <Square className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
                          <span className="truncate">{name}</span>
                        </button>
                      )
                    })
                  })()}
                </div>
              </div>
            )}

            <div className="flex justify-end gap-3 border-t pt-4">
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="h-9 px-4 rounded-md border border-input bg-card text-sm font-medium text-foreground transition-colors hover:bg-accent"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isUpdating}
                className="h-9 px-4 rounded-md bg-primary text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isUpdating ? 'Saving...' : 'Save User'}
              </button>
            </div>
          </form>
        </MasterDialog>
      )}
      {confirmDialog}
    </div>
  )
}

export default Setting
