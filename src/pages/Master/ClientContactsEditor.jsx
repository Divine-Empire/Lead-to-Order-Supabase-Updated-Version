import { Plus, Trash2 } from "lucide-react";

import { emptyContact } from "./clientContactUtils";

const inputClass =
  "h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus:border-primary focus:outline-none";

// Editor for a company's persons (lto_client_contacts) and their events
// (lto_client_contact_events: birthday / marriage anniversary).
function ClientContactsEditor({ contacts, onChange }) {
  const update = (key, patch) => onChange(contacts.map((c) => (c.key === key ? { ...c, ...patch } : c)));

  const setPrimary = (key) => onChange(contacts.map((c) => ({ ...c, is_primary: c.key === key })));

  const remove = (key) => {
    const rest = contacts.filter((c) => c.key !== key);
    // Keep exactly one primary among whoever is left.
    if (rest.length > 0 && !rest.some((c) => c.is_primary)) rest[0] = { ...rest[0], is_primary: true };
    onChange(rest);
  };

  const add = () => onChange([...contacts, emptyContact(contacts.length === 0)]);

  return (
    <fieldset className="space-y-3">
      <div className="flex items-center justify-between">
        <legend className="text-sm font-semibold text-foreground">Contact persons</legend>
        <button
          type="button"
          onClick={add}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-primary/30 px-2.5 text-xs font-medium text-primary transition-colors hover:bg-accent"
        >
          <Plus size={14} aria-hidden="true" />
          Add person
        </button>
      </div>

      {contacts.length === 0 && (
        <p className="text-sm text-muted-foreground">No contact persons yet. Use Add person to create one.</p>
      )}

      {contacts.map((c, i) => (
        <div key={c.key} className="rounded-md border bg-secondary/30 p-3 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-foreground">
              <input
                type="radio"
                name="client-primary-contact"
                checked={c.is_primary}
                onChange={() => setPrimary(c.key)}
                className="h-4 w-4 accent-primary"
              />
              Primary contact
            </label>
            <button
              type="button"
              onClick={() => remove(c.key)}
              className="flex h-8 w-8 items-center justify-center rounded-md text-destructive transition-colors hover:bg-destructive/10"
              aria-label={`Remove person ${i + 1}`}
              title="Remove person"
            >
              <Trash2 size={16} aria-hidden="true" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor={`${c.key}-name`} className="block text-xs font-medium text-muted-foreground">Name</label>
              <input id={`${c.key}-name`} value={c.person_name} onChange={(e) => update(c.key, { person_name: e.target.value })} className={inputClass} />
            </div>
            <div className="space-y-1">
              <label htmlFor={`${c.key}-mobile`} className="block text-xs font-medium text-muted-foreground">Mobile</label>
              <input id={`${c.key}-mobile`} inputMode="tel" value={c.mobile} onChange={(e) => update(c.key, { mobile: e.target.value })} className={inputClass} />
            </div>
            <div className="space-y-1">
              <label htmlFor={`${c.key}-email`} className="block text-xs font-medium text-muted-foreground">Email</label>
              <input id={`${c.key}-email`} type="email" value={c.email} onChange={(e) => update(c.key, { email: e.target.value })} className={inputClass} />
            </div>
            <div className="space-y-1">
              <label htmlFor={`${c.key}-designation`} className="block text-xs font-medium text-muted-foreground">Designation</label>
              <input id={`${c.key}-designation`} value={c.designation} onChange={(e) => update(c.key, { designation: e.target.value })} className={inputClass} />
            </div>
            <div className="space-y-1">
              <label htmlFor={`${c.key}-bday`} className="block text-xs font-medium text-muted-foreground">Birthday</label>
              <input id={`${c.key}-bday`} type="date" value={c.birthday} onChange={(e) => update(c.key, { birthday: e.target.value })} className={inputClass} />
            </div>
            <div className="space-y-1">
              <label htmlFor={`${c.key}-anniv`} className="block text-xs font-medium text-muted-foreground">Marriage anniversary</label>
              <input id={`${c.key}-anniv`} type="date" value={c.marriage_anniversary} onChange={(e) => update(c.key, { marriage_anniversary: e.target.value })} className={inputClass} />
            </div>
          </div>
        </div>
      ))}
    </fieldset>
  );
}

export default ClientContactsEditor;
