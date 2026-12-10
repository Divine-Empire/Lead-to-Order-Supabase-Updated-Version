import React from 'react';
import { Inbox } from 'lucide-react';

/** Nothing to show yet, or nothing matches the filters. Offer the next step via `action`. */
export const EmptyState = ({ title, description, action }) => (
  <div className="flex flex-col items-center justify-center gap-2 px-6 py-14 text-center">
    <Inbox className="h-8 w-8 text-muted-foreground" aria-hidden="true" />
    <p className="text-sm font-medium text-foreground">{title}</p>
    {description && <p className="max-w-sm text-sm text-muted-foreground">{description}</p>}
    {action && <div className="mt-2">{action}</div>}
  </div>
);

/** Rows are loading: spinner centred over the table body (an overlay when old rows are still shown). */
export const TableLoading = ({ label = 'Loading...', solid = false }) => (
  <div
    role="status"
    aria-live="polite"
    className={`absolute inset-0 z-30 flex flex-col items-center justify-center gap-2 ${solid ? 'bg-card' : 'bg-card/70'}`}
  >
    <span className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" aria-hidden="true" />
    <span className="text-sm text-muted-foreground">{label}</span>
  </div>
);
