-- Final cleanup, part B: run ONLY after the new frontend is deployed (the old
-- frontend still writes client_name / client_mobile_number / is_newly_converted).
-- Contacts were already copied to lto_client_contacts (56_*.sql).
DROP INDEX IF EXISTS idx_lto_client_master_is_newly_converted;
ALTER TABLE lto_client_master
  DROP COLUMN IF EXISTS client_name,
  DROP COLUMN IF EXISTS client_mobile_number,
  DROP COLUMN IF EXISTS is_newly_converted;
