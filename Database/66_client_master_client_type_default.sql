-- 66_client_master_client_type_default.sql
-- Migration 55 made lto_client_master.client_type NOT NULL but gave it no
-- default, and the trigger that computes it is AFTER INSERT -- so any INSERT
-- that doesn't pass client_type fails with a not-null violation. The order
-- conversion sync (orderConversionClientSync.js) inserts new companies this
-- way, logs the error to the console only, and the order is saved anyway:
-- the company never reached Client Master (e.g. En-11155 RAJ CONBUILD LIMITED).
-- Default to 'New'; trg_client_type_master then recomputes it right after
-- the insert (Existing if it has a code / orders).
alter table public.lto_client_master alter column client_type set default 'New';
