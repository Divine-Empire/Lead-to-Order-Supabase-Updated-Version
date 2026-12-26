-- lto_dashboard_overview ignored p_sc for quotations, orders, pending tasks and recent activity, so an SC
-- saw the whole company there. Same signature and output; each anchor must match exactly once.
DO $do$
DECLARE
  r record;
  v_def text := pg_get_functiondef('public.lto_dashboard_overview(text[],date,date,date,date,date,date,date,date)'::regprocedure);
  v_ids text := $x$(p_sc IS NULL OR record_id IN (SELECT id FROM lto_enquiries WHERE sales_coordinator_name = ANY (p_sc)
                                            UNION ALL SELECT id FROM lto_leads WHERE sc_name = ANY (p_sc)))$x$;
BEGIN
  IF v_def LIKE '%UNION ALL SELECT id FROM lto_leads%' THEN RETURN; END IF;
  FOR r IN SELECT * FROM (VALUES
    ($a$FROM lto_quotations_sent_view;$a$, 'FROM lto_quotations_sent_view WHERE ' || v_ids || ';'),
    ($a$FROM lto_orders_received_view;$a$, 'FROM lto_orders_received_view WHERE ' || v_ids || ';'),
    ($a$FROM lto_quotations_sent_view
                    WHERE $a$, 'FROM lto_quotations_sent_view WHERE ' || v_ids || ' AND '),
    ($a$FROM lto_orders_received_view
                WHERE $a$, 'FROM lto_orders_received_view WHERE ' || v_ids || ' AND '),
    ($a$AND is_order_received_status = 'yes'
    ) o;$a$, $b$AND is_order_received_status = 'yes'
         AND (p_sc IS NULL OR enquiry_id IN (SELECT id FROM lto_enquiries WHERE sales_coordinator_name = ANY (p_sc)))
    ) o;$b$),
    ($a$ORDER BY next_call_date ASC NULLS FIRST$a$, $b$WHERE p_sc IS NULL OR assigned_to = ANY (p_sc)
         ORDER BY next_call_date ASC NULLS FIRST$b$),
    ($a$AND (t.quotation_number IS NULL OR t.quotation_number = '')$a$,
      $b$AND (t.quotation_number IS NULL OR t.quotation_number = '')
             AND (p_sc IS NULL OR e.sales_coordinator_name = ANY (p_sc))$b$),
    ($a$AND t.is_order_received_status IS NULL$a$,
      $b$AND t.is_order_received_status IS NULL
             AND (p_sc IS NULL OR e.sales_coordinator_name = ANY (p_sc))$b$),
    ($a$created_at FROM lto_leads ORDER BY$a$, $b$created_at FROM lto_leads WHERE p_sc IS NULL OR sc_name = ANY (p_sc) ORDER BY$b$),
    ($a$ORDER BY c.created_at DESC LIMIT 8$a$, $b$WHERE p_sc IS NULL OR c.sc_name = ANY (p_sc)
           ORDER BY c.created_at DESC LIMIT 8$b$),
    ($a$WHERE quotation_type = 'normal' ORDER BY$a$, $b$WHERE quotation_type = 'normal'
           AND (p_sc IS NULL OR enquiry_reference_no IN (SELECT enquiry_no FROM lto_enquiries WHERE sales_coordinator_name = ANY (p_sc)
                                                         UNION ALL SELECT lead_no FROM lto_leads WHERE sc_name = ANY (p_sc)))
         ORDER BY$b$),
    ($a$WHERE t.is_order_received_status = 'yes'
$a$, $b$WHERE t.is_order_received_status = 'yes'
             AND (p_sc IS NULL OR e.sales_coordinator_name = ANY (p_sc))
$b$)
  ) t(anchor, repl) LOOP
    IF (length(v_def) - length(replace(v_def, r.anchor, ''))) <> length(r.anchor) THEN
      RAISE EXCEPTION 'anchor not found exactly once: %', r.anchor;
    END IF;
    v_def := replace(v_def, r.anchor, r.repl);
  END LOOP;
  EXECUTE v_def;
END $do$;
