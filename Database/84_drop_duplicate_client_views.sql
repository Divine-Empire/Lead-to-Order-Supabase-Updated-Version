-- lto_client_master_list is the one client view for LTO, OTP, Service-Support and Inbound. Dropped: the same view with two
-- slow columns no app read (has_open_work, has_any_work), and the group names, now read from lto_client_master.
-- No CASCADE: it stops if anything still depends on them. Undo: 84_rollback_client_views.sql.
BEGIN;
DROP VIEW public.lto_client_master_with_status, public.lto_client_group_names;
COMMIT;
