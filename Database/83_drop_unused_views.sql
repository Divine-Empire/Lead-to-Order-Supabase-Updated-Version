-- Drops four views no app reads, and lto_dashboard_overview: the old dashboard's function, the only reader of the first
-- two, not called since the role-based dashboard (77). No CASCADE: it stops if anything still depends on them.
-- Undo: 83_rollback_dropped_views.sql.
BEGIN;
DROP FUNCTION public.lto_dashboard_overview(text[], date, date, date, date, date, date, date, date);
DROP VIEW public.lto_quotations_sent_view, public.lto_orders_received_view,
          public.enquiry_to_order_sheet_view, public.lead_to_order_sheet_view;
COMMIT;
