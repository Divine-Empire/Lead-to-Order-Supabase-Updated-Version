-- login.job_role / is_hod: what a person does. It only drives dashboards; user_access.role (admin/user)
-- keeps deciding page access. Shared by every system that signs in through public.login.
BEGIN;
ALTER TABLE public.login ADD COLUMN IF NOT EXISTS job_role text;
ALTER TABLE public.login ADD COLUMN IF NOT EXISTS is_hod boolean NOT NULL DEFAULT false;
ALTER TABLE public.login DROP CONSTRAINT IF EXISTS login_job_role_chk;
ALTER TABLE public.login ADD CONSTRAINT login_job_role_chk CHECK (job_role IN
  ('admin', 'sc', 'crm', 'field_sales', 'service_engineer', 'warehouse', 'accountant', 'calibration', 'purchaser'));

-- Add the two fields to the existing RPCs in place (each anchor must match exactly once).
DO $do$
DECLARE r record; v_def text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public.app_user_json(uuid,text)', $a$'full_name', v_l.full_name,$a$,
      $b$'full_name', v_l.full_name, 'job_role', v_l.job_role, 'is_hod', v_l.is_hod,$b$),
    ('public.app_lto_user_json(uuid)', $a$'full_name', v_l.full_name,$a$,
      $b$'full_name', v_l.full_name, 'job_role', v_l.job_role, 'is_hod', v_l.is_hod,$b$),
    ('public.app_lto_save_user(text,text,jsonb)', $a$  RETURN public.app_lto_user_json(v_id);$a$,
      $b$  -- absent key = older frontend: keep what is stored
  IF p_user ? 'job_role' THEN
    UPDATE public.login SET job_role = nullif(p_user->>'job_role', ''),
                            is_hod = coalesce((p_user->>'is_hod')::boolean, false)
     WHERE id = v_id;
  END IF;

  RETURN public.app_lto_user_json(v_id);$b$)
  ) t(fn, anchor, repl) LOOP
    v_def := pg_get_functiondef(r.fn::regprocedure);
    CONTINUE WHEN v_def LIKE '%job_role%';
    IF (length(v_def) - length(replace(v_def, r.anchor, ''))) <> length(r.anchor) THEN
      RAISE EXCEPTION 'anchor not found exactly once in %', r.fn;
    END IF;
    EXECUTE replace(v_def, r.anchor, r.repl);
  END LOOP;
END $do$;

-- LTO users only, from the user-reviewed list (Users_Unique_List.csv). People marked "Remove" stay empty.
UPDATE public.login l SET job_role = v.job_role, is_hod = v.is_hod
  FROM (VALUES
    ('AMAY SWARNKAR', 'sc', false), ('CHAHAT PANDEY', 'sc', false), ('GANGA DHRITLAHARE', 'sc', false),
    ('GEETA BHIWAGADE', 'sc', false), ('NIKITA ROUT', 'sc', false), ('PRIYA SWARNKAR', 'sc', false),
    ('RIYA THAKUR', 'sc', false),
    ('ABANI KUMAR PUTI', 'field_sales', false), ('AMAN JHA', 'field_sales', false),
    ('KANCHAN AKHILESH', 'field_sales', false), ('PRAKHAR SHARMA', 'field_sales', false),
    ('PRAYASH PANDEY', 'field_sales', false), ('RANJAN KUMAR PRUSTY', 'field_sales', false),
    ('RISHABH CHOUBEY', 'field_sales', false), ('SUMON MISRA', 'field_sales', false),
    ('RADHIKA CHILAMWAR', 'admin', false), ('SUBHAM AGARWAL', 'admin', false),
    ('DHALESHWAR KUMAR SAHU', 'admin', false), ('YOGENDRA KUMAR', 'admin', false),
    ('KISHAN PATEL', NULL, true), ('KRITIKA GUPTA', NULL, true),
    ('NEERAJ AGARWAL', NULL, true), ('PRASANNA GUPTA', NULL, true)
  ) v(full_name, job_role, is_hod)
 WHERE upper(btrim(l.full_name)) = v.full_name;
COMMIT;
