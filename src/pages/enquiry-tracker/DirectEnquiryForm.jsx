"use client"

import { useState, useContext, useMemo, useRef } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { AuthContext } from "../../App"
import useDuplicateOpenRecordsDialog from "../../components/DuplicateOpenRecordsDialog"
import { fetchOpenRecordsForCompany } from "../../utils/openRecordsCheck"
import { logDuplicateEnquiry } from "../../utils/duplicateLog"
import useDialogBehavior from "../../components/useDialogBehavior"
import supabase from "../../utils/supabase"
import ItemNameInput from "../../components/ItemNameInput";
import GroupCombobox from "../../components/GroupCombobox"
import FormListsAlert from "../../components/FormListsAlert"
import { FORM_CLIENTS_KEY, clientsOfGroup, findClient, uniqueSorted, useFormClients, useFormDropdowns } from "../../utils/formLists"
import { changedValues, clearAutoFilled } from "../../utils/autoFill"
import { resolveScAndCreForNewCompany, resolveGroupCrm, escapeLike } from "../../utils/scAssignment"
import SearchableDropdown from "../../components/SearchableDropdown"
import { toDbPersons } from "../../utils/assignToPerson"
import { fetchClientContacts, syncClientContact } from "../../utils/clientContacts"

const CallTrackerForm = ({ onClose = () => window.history.back(), initialData = null }) => {
  const { showNotification = () => {}, currentUser = null } = useContext(AuthContext) || {}
  const { askDuplicate, duplicateDialog } = useDuplicateOpenRecordsDialog()
  const dialogRef = useDialogBehavior(() => {
    try {
      onClose()
    } catch (error) {
      console.error("Error closing form:", error)
    }
  }, { autoFocus: false })
  const [isSubmitting, setIsSubmitting] = useState(false)
  // Lists fill in behind the form (cached, shared with the New Lead form).
  const queryClient = useQueryClient()
  const dropdownsQuery = useFormDropdowns()
  const clientsQuery = useFormClients()
  const dropdowns = dropdownsQuery.data
  const clients = clientsQuery.data
  // Persons of the selected company.
  const [companyContacts, setCompanyContacts] = useState([])
  const pickedClientRef = useRef(null) // uuid; a late contacts reply for another company is dropped
  // What the current company filled in: taken back when the company changes.
  const autoFilledRef = useRef(initialData || {})

  // Prefill forwarded from Client Master's "Enquiry" action button (via
  // EnquiryTracker.jsx's `newEnquiryPrefill`) -- only present when this form
  // was opened from there, otherwise every field starts blank as before.
  const [newCallTrackerData, setNewCallTrackerData] = useState({
    leadSource: "",
    scName: initialData?.scName || "",
    crmName: initialData?.crmName || "",
    companyName: initialData?.companyName || "",
    groupName: initialData?.groupName || "",
    stateCode: "",
    phoneNumber: initialData?.phoneNumber || "",
    salesPersonName: initialData?.salesPersonName || "",
    location: initialData?.location || "",
    emailAddress: "",
    shippingAddress: "",
    enquiryReceiverName: "",
    enquiryAssignToProject: [], // multi-select: array of names
    gstNumber: initialData?.gstNumber || "",
    isCompanyAutoFilled: !!initialData
  })

  const [enquiryFormData, setEnquiryFormData] = useState({
    enquiryDate: "",
    enquiryState: initialData?.enquiryState || "",
    nob: "",
    salesType: "",
    enquiryApproach: "",
  })

  const [items, setItems] = useState([{ id: "1", name: "", quantity: "" }])


  const groupOptions = useMemo(() => uniqueSorted((clients || []).map((c) => c.company_group_name)), [clients])
  const availableClients = useMemo(() => clientsOfGroup(clients, newCallTrackerData.groupName), [clients, newCallTrackerData.groupName])
  const companyOptions = useMemo(() => uniqueSorted(availableClients.map((c) => c.company_name)), [availableClients])

  // Fills Person Name / Phone / Email from one of the company's saved persons.
  const handlePickContact = (idx) => {
    const person = companyContacts[Number(idx)];
    if (!person) return;
    const values = { salesPersonName: person.person_name || "", phoneNumber: person.mobile || "", emailAddress: person.email || "" };
    autoFilledRef.current = { ...autoFilledRef.current, ...values };
    setNewCallTrackerData(prev => ({
      ...prev,
      ...values,
      isCompanyAutoFilled: false
    }));
  };

  // Call when the company changes: removes the previous company's details
  // (SC / CRM included) and returns both halves of the form as they are now.
  const dropPickedCompany = (changes) => {
    const auto = autoFilledRef.current;
    pickedClientRef.current = null;
    autoFilledRef.current = {};
    setCompanyContacts([]);
    const main = { ...clearAutoFilled(newCallTrackerData, auto), isCompanyAutoFilled: false, ...changes };
    const enquiry = clearAutoFilled(enquiryFormData, auto);
    setNewCallTrackerData(main);
    setEnquiryFormData(enquiry);
    return { main, enquiry };
  };

  // Handle picking a company and auto-fill other fields
  const handleCompanyChange = async (companyName) => {
    const client = findClient(availableClients, companyName);
    const { main, enquiry } = dropPickedCompany({ companyName });
    if (!client) return;

    const details = changedValues({
      groupName: client.company_group_name?.trim(),
      location: client.billing_address,
      gstNumber: client.gst_number,
      stateCode: client.state_code,
      scName: client.sc_name,
      crmName: client.crm_name,
    }, main);
    const enquiryDetails = changedValues({ enquiryState: client.state, salesType: client.sales_type }, enquiry);
    autoFilledRef.current = { ...details, ...enquiryDetails };
    setNewCallTrackerData({ ...main, ...details, isCompanyAutoFilled: true });
    setEnquiryFormData({ ...enquiry, ...enquiryDetails });

    // Primary person prefills; the rest go into the "pick contact person" selector.
    pickedClientRef.current = client.uuid;
    try {
      const people = await fetchClientContacts(client.uuid);
      if (pickedClientRef.current !== client.uuid) return;
      setCompanyContacts(people);
      const person = changedValues({ salesPersonName: people[0]?.person_name, phoneNumber: people[0]?.mobile, emailAddress: people[0]?.email }, main);
      autoFilledRef.current = { ...autoFilledRef.current, ...person };
      // Leave alone whatever was typed while the request was running.
      setNewCallTrackerData(prev => ({ ...prev, ...Object.fromEntries(Object.entries(person).filter(([key]) => prev[key] === main[key])) }));
    } catch (error) {
      console.error("Error fetching client contacts:", error);
      if (pickedClientRef.current === client.uuid) showNotification("Could not load this company's contact persons. Please type them in.", "error");
    }
  }

  // Function to handle adding a new item
  const addItem = () => {
    if (items.length < 300) {
      const newId = (items.length + 1).toString()
      setItems([...items, { id: newId, name: "", quantity: "" }])
    }
  }

  // Function to handle removing an item
  const removeItem = (id) => {
    if (items.length > 1) {
      setItems(items.filter((item) => item.id !== id))
    }
  }

  // Function to update an item
  const updateItem = (id, field, value) => {
    setItems(items.map((item) => (item.id === id ? { ...item, [field]: value } : item)))
  }

  const formatDateToISO = (dateValue) => {
    if (!dateValue) return "";

    try {
      const date = new Date(dateValue);
      if (!isNaN(date.getTime())) {
        return date.toISOString().split('T')[0];
      }
      return dateValue;
    } catch (error) {
      console.error("Error formatting date:", error);
      return dateValue;
    }
  }

  // Function to handle form submission
  const handleSubmit = async () => {
    if (!newCallTrackerData.groupName || !newCallTrackerData.groupName.trim()) {
      showNotification("Group Name is mandatory.", "error");
      return;
    }
    if (!newCallTrackerData.stateCode || !newCallTrackerData.stateCode.trim()) {
      showNotification("State Code is mandatory.", "error");
      return;
    }
    if (!newCallTrackerData.enquiryAssignToProject || newCallTrackerData.enquiryAssignToProject.length === 0) {
      showNotification("Please select at least one person in Enquiry Assign to Person.", "error");
      return;
    }
    // Validate that all items have a name and quantity
    for (const item of items) {
      if (!item.name || !item.name.trim()) {
        showNotification("Item Name is mandatory for all items.", "error");
        return;
      }
      if (!item.quantity || !item.quantity.toString().trim()) {
        showNotification("Quantity is mandatory for all items.", "error");
        return;
      }
    }

    setIsSubmitting(true);

    try {
      // Same customer request logged twice (e.g. En-9454 / En-9463) leaves one
      // copy with no quotation. Warn, don't block -- a client can legitimately
      // send a new requirement. Lists every lead/enquiry of this company that
      // is still open (Enquiry Tracker Pending), whatever its age.
      const companyName = (newCallTrackerData.companyName || "").trim();
      let openRecords = []; // also logged once the enquiry is created (below)
      if (companyName) {
        try {
          openRecords = await fetchOpenRecordsForCompany(companyName);
        } catch (checkErr) {
          console.warn("Open-records check failed, continuing:", checkErr);
        }
        if (openRecords.length > 0) {
          const proceed = await askDuplicate({ companyName, records: openRecords });
          if (!proceed) return;
        }
      }

      // Fetch TAT config for stage_name = "Enquiry Tracker for Enquiries"
      let tatDurationMinutes = 60;

      try {
        const { data: tatData } = await supabase
          .from("lto_tat_config")
          .select("tat_duration")
          .eq("stage_name", "Enquiry Tracker for Enquiries")
          .maybeSingle();

        if (tatData && tatData.tat_duration !== null && tatData.tat_duration !== undefined) {
          tatDurationMinutes = Number(tatData.tat_duration) || 60;
        }
      } catch (err) {
        console.warn("Could not fetch TAT config for Enquiry Tracker for Enquiries, defaulting to 1 hour:", err);
      }

      const createdAtDate = new Date();
      const plannedAtTime = new Date(createdAtDate.getTime() + tatDurationMinutes * 60 * 1000);

      // Check existing client in client_master
      let existingClient = null;
      if (newCallTrackerData.companyName) {
        try {
          // Literal (wildcard-escaped), duplicate-safe lookup.
          const { data: clientRows } = await supabase
            .from("lto_client_master")
            .select("uuid, client_code, sc_name, crm_name, company_group_name, state, state_code")
            .ilike("company_name", escapeLike(newCallTrackerData.companyName))
            .order("updated_at", { ascending: false })
            .limit(1);
          existingClient = clientRows && clientRows.length > 0 ? clientRows[0] : null;
        } catch (err) {
          console.warn("Could not fetch client from client_master:", err);
        }
      }

      // 1. Auto-assign SC Name (and, for group companies, CRE) via the same
      // shared rule Leads.jsx uses (src/utils/scAssignment.js): existing
      // client's own values win first; otherwise a brand-new/still-missing
      // company gets SC+CRE copied from the group's last-created company,
      // or falls back to the sc_distribution round-robin for SC only (CRE
      // stays null -- only assigned later, at order conversion).
      let assignedScName = existingClient?.sc_name || newCallTrackerData.scName || null;
      let assignedCrmName = existingClient?.crm_name || newCallTrackerData.crmName || null;

      const groupForLookup = existingClient?.company_group_name || newCallTrackerData.groupName;
      if (!assignedScName) {
        const resolved = await resolveScAndCreForNewCompany({
          groupName: groupForLookup,
          salesType: enquiryFormData.salesType,
          leadSource: newCallTrackerData.leadSource,
          nob: enquiryFormData.nob,
        });
        assignedScName = resolved.scName || assignedScName;
        if (!assignedCrmName) {
          assignedCrmName = resolved.crmName;
        }
      }
      // SC known but CRM still blank (e.g. the client has an SC but no CRM yet):
      // take the group's CRM, without touching SC rotation.
      if (assignedScName && !assignedCrmName) {
        assignedCrmName = (await resolveGroupCrm(groupForLookup)) || null;
      }

      const baseRowData = {
        created_at: createdAtDate.toISOString(),
        planned_at: plannedAtTime.toISOString(),
        enquiry_status: "New",
        lead_source: newCallTrackerData.leadSource,
        sales_coordinator_name: assignedScName,
        crm_name: assignedCrmName,
        company_name: newCallTrackerData.companyName,
        phone_number: newCallTrackerData.phoneNumber,
        sales_person_name: newCallTrackerData.salesPersonName,
        location: newCallTrackerData.location,
        email: newCallTrackerData.emailAddress,
        shipping_address: newCallTrackerData.shippingAddress,
        enquiry_receiver_name: newCallTrackerData.enquiryReceiverName,
        enquiry_assign_to_person: toDbPersons(newCallTrackerData.enquiryAssignToProject),
        gst_number: newCallTrackerData.gstNumber,
        enquiry_date: enquiryFormData.enquiryDate ? formatDateToISO(enquiryFormData.enquiryDate) : null,
        enquiry_for_state: enquiryFormData.enquiryState,
        nob: enquiryFormData.nob,
        sales_type: enquiryFormData.salesType,
        enquiry_approach: enquiryFormData.enquiryApproach,
      };

      // 1. Insert header into enquiries table.
      //    Do NOT send enquiry_no — the DB trigger (lto_set_enquiry_no) assigns it
      //    atomically using MAX() to avoid duplicate-key races.
      const { data: insertedEnquiry, error: enquiryError } = await supabase
        .from("lto_enquiries")
        .insert([baseRowData])
        .select()
        .single();

      if (enquiryError) {
        console.error("Error inserting enquiry:", enquiryError.message);
        showNotification("Error saving enquiry: " + enquiryError.message, "error");
        return;
      }

      const newEnquiryId = insertedEnquiry.id;
      const assignedEnquiryNo = insertedEnquiry.enquiry_no;

      // 2. Insert items into enquiry_items table
      const itemRows = items.map(item => ({
        enquiry_id: newEnquiryId,
        item_name: item.name,
        quantity: parseInt(item.quantity, 10) || 1,
      }));

      const { error: itemsError } = await supabase
        .from("lto_enquiry_items")
        .insert(itemRows);

      if (itemsError) {
        console.error("Error inserting enquiry items:", itemsError.message);
      }

      if (newCallTrackerData.companyName) {
        try {
          const personForContact = { name: newCallTrackerData.salesPersonName, mobile: newCallTrackerData.phoneNumber, email: newCallTrackerData.emailAddress };
          if (!existingClient) {
            const { data: newClientRow, error: clientInsErr } = await supabase.from("lto_client_master").insert([{
              company_name: newCallTrackerData.companyName.trim(),
              company_group_name: newCallTrackerData.groupName || null,
              state: enquiryFormData.enquiryState || null,
              state_code: newCallTrackerData.stateCode || null,
              billing_address: newCallTrackerData.location || null,
              gst_number: newCallTrackerData.gstNumber || null,
              sc_name: assignedScName || null,
              crm_name: assignedCrmName || null,
              sales_type: enquiryFormData.salesType || null,
              isRelevant: true,
              category: "sales",
              already_in_tracker: `Enquiry Tracker (${assignedEnquiryNo || 'New'})`
            }]).select("uuid").single();
            if (clientInsErr) throw clientInsErr;
            queryClient.invalidateQueries({ queryKey: FORM_CLIENTS_KEY });
            await syncClientContact(newClientRow?.uuid, personForContact);
          } else {
            await syncClientContact(existingClient.uuid, personForContact);
            const updatePayload = {
              already_in_tracker: `Enquiry Tracker (${assignedEnquiryNo || 'New'})`,
              updated_at: new Date().toISOString(),
              state: enquiryFormData.enquiryState || existingClient.state || null,
              state_code: newCallTrackerData.stateCode || existingClient.state_code || null
            };
            if (newCallTrackerData.groupName && !existingClient.company_group_name) {
              updatePayload.company_group_name = newCallTrackerData.groupName;
            }
            if (!existingClient.sc_name && assignedScName) {
              updatePayload.sc_name = assignedScName;
            }
            if (!existingClient.crm_name && assignedCrmName) {
              updatePayload.crm_name = assignedCrmName;
            }
            await supabase
              .from("lto_client_master")
              .update(updatePayload)
              .eq("uuid", existingClient.uuid);
          }
        } catch (cmErr) {
          console.error("Error updating client_master tracking status:", cmErr);
          showNotification("Enquiry saved, but the client could not be added to Client Master: " + (cmErr.message || cmErr), "error");
        }
      }

      // The user confirmed "Create anyway" over existing open records: log it
      // (bell + Duplicate Enquiry Logs). Best-effort -- never blocks the enquiry.
      if (openRecords.length > 0) {
        try {
          await logDuplicateEnquiry({
            companyName,
            newRecordType: "enquiry",
            newRecordId: newEnquiryId,
            newRecordNo: assignedEnquiryNo,
            createdBy: currentUser?.fullName || currentUser?.username,
            openRecords,
          });
        } catch (logErr) {
          console.warn("Could not write the duplicate-enquiry log:", logErr);
        }
      }

      showNotification(`Call tracker updated successfully. Enquiry No: ${assignedEnquiryNo || 'Generated'}`, "success");
      onClose(true);
    } catch (err) {
      console.error("Unexpected error:", err);
      showNotification("Error saving data: " + err.message, "error");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[100] p-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="direct-enquiry-title"
        className="bg-card rounded-lg shadow-lg border max-w-2xl w-full max-h-[90vh] overflow-y-auto"
      >
        <div className="p-4 border-b">
          <div className="flex justify-between items-center">
            <h2 id="direct-enquiry-title" className="text-base font-semibold text-foreground">Direct Enquiry</h2>
            <button
              type="button"
              onClick={() => {
                try {
                  onClose();
                } catch (error) {
                  console.error("Error closing form:", error);
                  const modal = document.querySelector('.fixed.inset-0');
                  if (modal) {
                    modal.style.display = 'none';
                  }
                }
              }}
              aria-label="Close"
              className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <svg
                aria-hidden="true"
                xmlns="http://www.w3.org/2000/svg"
                className="h-5 w-5"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>

        <FormListsAlert queries={[dropdownsQuery, clientsQuery]} />

        <div className="p-4 space-y-6">
          <div className="space-y-4">
            <div className="space-y-2">
              <label htmlFor="leadSource" className="block text-sm font-medium text-foreground">
                Enquiry Source
               <span className="text-destructive">*</span></label>
              <select
                id="leadSource"
                className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none"
                value={newCallTrackerData.leadSource}
                onChange={(e) => setNewCallTrackerData(prev => ({ ...prev, leadSource: e.target.value }))}
                required
              >
                <option value="">Select source</option>
                {(dropdowns?.lead_source || []).map((source, index) => (
                  <option key={index} value={source}>
                    {source}
                  </option>
                ))}
              </select>
            </div>

            {/* Group Name dropdown */}
            <div className="space-y-2">
              <label htmlFor="groupName" className="block text-sm font-medium text-foreground">
                Group Name
               <span className="text-destructive">*</span></label>
              <select
                id="groupName"
                className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none"
                value={newCallTrackerData.groupName || ""}
                onChange={(e) => {
                  dropPickedCompany({ groupName: e.target.value, companyName: "" });
                }}
                required
              >
                <option value="">Select Group Name</option>
                {groupOptions.map((group, index) => (
                  <option key={index} value={group}>
                    {group}
                  </option>
                ))}
              </select>
            </div>

            {/* Searchable Company Name dropdown */}
            <div className="space-y-2">
              <label htmlFor="companyName" className="block text-sm font-medium text-foreground">
                Company Name
               <span className="text-destructive">*</span></label>
              <GroupCombobox
                id="companyName"
                value={newCallTrackerData.companyName}
                options={companyOptions}
                onChange={handleCompanyChange}
                onType={(companyName) => dropPickedCompany({ companyName })}
                allowCreate={false}
                placeholder="Select or type a new company"
                emptyText={clients ? "No company in this group yet. Type a new one to add it." : "Loading companies..."}
                noMatchText="Not in the list. It will be added as a new company."
                required
              />
            </div>

            <div className="space-y-2">
              <label htmlFor="phoneNumber" className="block text-sm font-medium text-foreground">
                Phone Number
               <span className="text-destructive">*</span></label>
              <input
                id="phoneNumber"
                className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none"
                placeholder="Enter phone number"
                value={newCallTrackerData.phoneNumber}
                onChange={(e) => setNewCallTrackerData(prev => ({ ...prev, phoneNumber: e.target.value, isCompanyAutoFilled: false }))}
                required
              />
            </div>

            <div className="space-y-2">
              <label htmlFor="salesPersonName" className="block text-sm font-medium text-foreground">
                Person Name
               <span className="text-destructive">*</span></label>
              <input
                id="salesPersonName"
                className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none"
                placeholder="Enter person name"
                value={newCallTrackerData.salesPersonName}
                onChange={(e) => setNewCallTrackerData(prev => ({ ...prev, salesPersonName: e.target.value, isCompanyAutoFilled: false }))}
                required
              />
              {companyContacts.length > 1 && (
                <select
                  aria-label="Pick contact person"
                  value=""
                  onChange={(e) => handlePickContact(e.target.value)}
                  className="h-8 w-full rounded-md border border-input bg-card px-2 text-xs text-muted-foreground focus:border-primary focus:outline-none"
                >
                  <option value="">Pick another contact person ({companyContacts.length})</option>
                  {companyContacts.map((c, i) => (
                    <option key={i} value={i}>{[c.person_name, c.mobile].filter(Boolean).join(" - ")}{c.is_primary ? " (primary)" : ""}</option>
                  ))}
                </select>
              )}
            </div>

            <div className="space-y-2">
              <label htmlFor="location" className="block text-sm font-medium text-foreground">
                Billing Address
               <span className="text-destructive">*</span></label>
              <input
                id="location"
                className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none"
                placeholder="Enter billing address"
                value={newCallTrackerData.location}
                onChange={(e) => setNewCallTrackerData(prev => ({ ...prev, location: e.target.value, isCompanyAutoFilled: false }))}
                required
              />
            </div>

            <div className="space-y-2">
              <label htmlFor="emailAddress" className="block text-sm font-medium text-foreground">
                Email Address
              </label>
              <input
                id="emailAddress"
                type="email"
                className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none"
                placeholder="Enter email address"
                value={newCallTrackerData.emailAddress}
                onChange={(e) => setNewCallTrackerData(prev => ({ ...prev, emailAddress: e.target.value, isCompanyAutoFilled: false }))}
              />
            </div>

            <div className="space-y-2">
              <label htmlFor="shippingAddress" className="block text-sm font-medium text-foreground">
                Shipping Address
               <span className="text-destructive">*</span></label>
              <input
                id="shippingAddress"
                className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none"
                placeholder="Enter shipping address"
                value={newCallTrackerData.shippingAddress}
                onChange={(e) => setNewCallTrackerData(prev => ({
                  ...prev,
                  shippingAddress: e.target.value,
                  isCompanyAutoFilled: false
                }))}
                required
              />
            </div>

            <div className="space-y-2">
              <label htmlFor="enquiryReceiverName" className="block text-sm font-medium text-foreground">
                Enquiry Receiver Name
               <span className="text-destructive">*</span></label>
              <select
                id="enquiryReceiverName"
                className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none"
                value={newCallTrackerData.enquiryReceiverName}
                onChange={(e) => setNewCallTrackerData(prev => ({
                  ...prev,
                  enquiryReceiverName: e.target.value,
                  isCompanyAutoFilled: false
                }))}
                required
              >
                <option value="">Select receiver</option>
                {(dropdowns?.lead_receiver_name || []).map((receiver, index) => (
                  <option key={index} value={receiver}>
                    {receiver}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2">
              <span className="block text-sm font-medium text-foreground">
                Enquiry Assign to Person
               <span className="text-destructive">*</span></span>
              <SearchableDropdown
                isMulti
                options={(dropdowns?.lead_assign_to || []).map((project) => ({ value: project, label: project }))}
                value={newCallTrackerData.enquiryAssignToProject}
                onChange={(persons) => setNewCallTrackerData(prev => ({
                  ...prev,
                  enquiryAssignToProject: persons,
                  isCompanyAutoFilled: false
                }))}
                placeholder="Select person(s)"
              />
            </div>

            <div className="space-y-2">
              <label htmlFor="gstNumber" className="block text-sm font-medium text-foreground">
                GST Number
               <span className="text-destructive">*</span></label>
              <input
                id="gstNumber"
                className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none"
                placeholder="Enter GST number"
                value={newCallTrackerData.gstNumber}
                onChange={(e) => setNewCallTrackerData(prev => ({
                  ...prev,
                  gstNumber: e.target.value,
                  isCompanyAutoFilled: false
                }))}
                required
              />
            </div>

            <div className="space-y-2">
              <label htmlFor="stateCode" className="block text-sm font-medium text-foreground">
                State Code
               <span className="text-destructive">*</span></label>
              <input
                id="stateCode"
                className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none"
                placeholder="Enter State Code"
                value={newCallTrackerData.stateCode}
                onChange={(e) => setNewCallTrackerData(prev => ({
                  ...prev,
                  stateCode: e.target.value,
                  isCompanyAutoFilled: false
                }))}
                required
              />
            </div>

          </div>

          {/* Enquiry Details section */}
          <div className="space-y-6 border p-4 rounded-md mt-4">
            <h3 className="text-base font-semibold text-foreground">Enquiry Details</h3>
            <hr className="" />

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <label htmlFor="enquiryDate" className="block text-sm font-medium text-foreground">
                  Enquiry Received Date
                 <span className="text-destructive">*</span></label>
                <input
                  id="enquiryDate"
                  type="date"
                  className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none"
                  value={enquiryFormData.enquiryDate}
                  onChange={(e) => setEnquiryFormData({ ...enquiryFormData, enquiryDate: e.target.value })}
                  required
                />
              </div>

              <div className="space-y-2">
                <label htmlFor="enquiryState" className="block text-sm font-medium text-foreground">
                  Enquiry for State
                 <span className="text-destructive">*</span></label>
                <select
                  id="enquiryState"
                  className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none"
                  value={enquiryFormData.enquiryState}
                  onChange={(e) => setEnquiryFormData({ ...enquiryFormData, enquiryState: e.target.value })}
                  required
                >
                  <option value="">Select state</option>
                  {(dropdowns?.state || []).map((state, index) => (
                    <option key={index} value={state}>
                      {state}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <label htmlFor="nob" className="block text-sm font-medium text-foreground">
                  NOB
                 <span className="text-destructive">*</span></label>
                <select
                  id="nob"
                  className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none"
                  value={enquiryFormData.nob}
                  onChange={(e) => setEnquiryFormData({ ...enquiryFormData, nob: e.target.value })}
                  required
                >
                  <option value="">Select NOB</option>
                  {(dropdowns?.nob || []).map((nob, index) => (
                    <option key={index} value={nob}>
                      {nob}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <label htmlFor="salesType" className="block text-sm font-medium text-foreground">
                  Enquiry Type
                 <span className="text-destructive">*</span></label>
                <select
                  id="salesType"
                  className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none"
                  value={enquiryFormData.salesType}
                  onChange={(e) => setEnquiryFormData({ ...enquiryFormData, salesType: e.target.value })}
                  required
                >
                  <option value="">Select type</option>
                  {(dropdowns?.sales_type || []).map((type, index) => (
                    <option key={index} value={type}>
                      {type}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <label htmlFor="enquiryApproach" className="block text-sm font-medium text-foreground">
                  Enquiry Approach
                 <span className="text-destructive">*</span></label>
                <select
                  id="enquiryApproach"
                  className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none"
                  value={enquiryFormData.enquiryApproach}
                  onChange={(e) => setEnquiryFormData({ ...enquiryFormData, enquiryApproach: e.target.value })}
                  required
                >
                  <option value="">Select approach</option>
                  {(dropdowns?.enquiry_approach || []).map((approach, index) => (
                    <option key={index} value={approach}>
                      {approach}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-semibold text-foreground">Items</h4>
                <button
                  type="button"
                  onClick={addItem}
                  disabled={items.length >= 300}
                  className={`px-3 py-1 text-xs border border-warning/30 text-warning-foreground hover:bg-warning/5 rounded-md ${items.length >= 300 ? 'opacity-50 cursor-not-allowed' : ''}`}
                >
                  + Add Item {items.length >= 300 ? '(Max reached)' : ''}
                </button>
              </div>

              {items.map((item) => (
                <div key={item.id} className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
                  <div className="md:col-span-5 space-y-2">
                    <label htmlFor={`itemName-${item.id}`} className="block text-sm font-medium text-foreground">
                      Item Name <span className="text-destructive">*</span>
                    </label>
                    <ItemNameInput
                      id={`itemName-${item.id}`}
                      className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none"
                      value={item.name}
                      onChange={(name) => updateItem(item.id, "name", name)}
                      required
                    />
                  </div>

                  <div className="md:col-span-5 space-y-2">
                    <label htmlFor={`quantity-${item.id}`} className="block text-sm font-medium text-foreground">
                      Quantity <span className="text-destructive">*</span>
                    </label>
                    <input
                      id={`quantity-${item.id}`}
                      className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none"
                      placeholder="Enter quantity"
                      value={item.quantity}
                      onChange={(e) => updateItem(item.id, "quantity", e.target.value)}
                      required
                    />
                  </div>

                  <div className="md:col-span-2">
                    <button
                      type="button"
                      onClick={() => removeItem(item.id)}
                      disabled={items.length === 1}
                      aria-label={`Remove item ${items.indexOf(item) + 1}`}
                      className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-destructive disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <svg
                        aria-hidden="true"
                        xmlns="http://www.w3.org/2000/svg"
                        width="16"
                        height="16"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="M3 6h18"></path>
                        <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"></path>
                        <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"></path>
                      </svg>
                    </button>
                  </div>
                </div>
              ))}
            </div>

          </div>
        </div>

        <div className="p-4 border-t flex justify-between">
          <button
            type="button"
            onClick={() => {
              try {
                onClose();
              } catch (error) {
                console.error("Error closing form:", error);
                const modal = document.querySelector('.fixed.inset-0');
                if (modal) {
                  modal.style.display = 'none';
                }
              }
            }}
            className="h-9 px-4 rounded-md border border-input bg-card text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={isSubmitting}
            className="h-9 px-4 rounded-md bg-primary text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isSubmitting ? "Submitting..." : "Submit"}
          </button>
        </div>
      </div>
      {duplicateDialog}
    </div>
  )
}

export default CallTrackerForm
