-- 73: keep series quotations (quotation_type='series') out of the existing normal-quotation readers for now.
-- Originals (pre-change) of these 3 functions + view were dumped before applying; remove the filter lines to include series again.
CREATE OR REPLACE FUNCTION public.lto_sync_items_from_quotation()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_ref           text;
  v_quotation_no  text;
  v_has_items     boolean;
BEGIN
  IF NEW.quotation_number IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.quotation_number IS NOT DISTINCT FROM NEW.quotation_number THEN
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'lto_enquiry_tracker' THEN
    SELECT e.enquiry_no INTO v_ref FROM public.lto_enquiries e WHERE e.id = NEW.enquiry_id;
  ELSIF TG_TABLE_NAME = 'lto_enquiry_tracker_for_leads' THEN
    SELECT l.lead_no INTO v_ref FROM public.lto_leads l WHERE l.id = NEW.lead_id;
  ELSE
    RETURN NEW;
  END IF;

  IF v_ref IS NULL THEN
    RETURN NEW;
  END IF;

  -- Same quotation-match rule as otp_sync_order_from_tracker (OTP_Supabase
  -- Database/44_/47_): the specific quotation this tracker row points at.
  SELECT q.quotation_no INTO v_quotation_no
    FROM public.lto_make_quotations q
   WHERE q.enquiry_reference_no IS NOT NULL
     AND q.quotation_type = 'normal' -- series quotations excluded for now
     AND upper(trim(q.enquiry_reference_no)) = upper(trim(v_ref))
     AND upper(trim(q.quotation_no)) = upper(trim(NEW.quotation_number))
   ORDER BY q.created_at DESC
   LIMIT 1;

  IF v_quotation_no IS NULL THEN
    RETURN NEW; -- no matching quotation found -- leave existing items untouched
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.lto_make_quotation_items qi
     WHERE qi.quotation_no = v_quotation_no
       AND upper(trim(qi.item_name)) NOT IN ('FREIGHT', 'PACKAGING AND FORWARDING')
  ) INTO v_has_items;

  IF NOT v_has_items THEN
    RETURN NEW; -- quotation has no real items -- don't wipe existing ones for nothing
  END IF;

  IF TG_TABLE_NAME = 'lto_enquiry_tracker' THEN
    DELETE FROM public.lto_enquiry_items WHERE enquiry_id = NEW.enquiry_id;

    INSERT INTO public.lto_enquiry_items (enquiry_id, item_name, quantity)
    SELECT NEW.enquiry_id, qi.item_name, qi.quantity::integer
      FROM public.lto_make_quotation_items qi
     WHERE qi.quotation_no = v_quotation_no
       AND upper(trim(qi.item_name)) NOT IN ('FREIGHT', 'PACKAGING AND FORWARDING');
  ELSE
    DELETE FROM public.lto_lead_items WHERE lead_id = NEW.lead_id;

    INSERT INTO public.lto_lead_items (lead_id, item_name, quantity)
    SELECT NEW.lead_id, qi.item_name, qi.quantity::integer
      FROM public.lto_make_quotation_items qi
     WHERE qi.quotation_no = v_quotation_no
       AND upper(trim(qi.item_name)) NOT IN ('FREIGHT', 'PACKAGING AND FORWARDING');
  END IF;

  RETURN NEW;
END;
$function$

;
CREATE OR REPLACE FUNCTION public.otp_sync_order_from_tracker()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_ref                  text;   -- enquiry_no or lead_no, used to find the matching quotation
  v_company_name          text;
  v_contact_person        text;
  v_phone_number          text;
  v_email                 text;
  v_billing_address       text;
  v_shipping_address      text;
  v_gst_number            text;
  v_state                 text;
  v_source_ref            text;
  v_crm_name              text;
  v_items                 jsonb;
  v_total_qty             integer;

  v_q_quotation_no        text;
  v_q_grand_total         numeric;
  v_q_ship_to_address     text;
  v_q_contact_name        text;
  v_q_contact_no          text;
  v_q_billing_address     text;
  v_q_gst_number          text;
  v_q_pdf_url             text;
  v_q_items               jsonb;
  v_q_total_qty           integer;
  v_q_item_count          integer;

  v_oa_tat_minutes        integer;
BEGIN
  IF NEW.is_order_received_status IS DISTINCT FROM 'yes' THEN
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'lto_enquiry_tracker' THEN
    SELECT e.company_name, NULL, e.phone_number, e.email,
           NULL, e.shipping_address, e.gst_number, e.enquiry_for_state,
           e.enquiry_no, e.crm_name
      INTO v_company_name, v_contact_person, v_phone_number, v_email,
           v_billing_address, v_shipping_address, v_gst_number, v_state,
           v_source_ref, v_crm_name
      FROM public.lto_enquiries e
     WHERE e.id = NEW.enquiry_id;

    SELECT COALESCE(jsonb_agg(jsonb_build_object('item_name', i.item_name, 'quantity', i.quantity, 'description', NULL, 'rate', NULL)), '[]'::jsonb),
           COALESCE(SUM(i.quantity), 0)
      INTO v_items, v_total_qty
      FROM public.lto_enquiry_items i
     WHERE i.enquiry_id = NEW.enquiry_id;

    v_ref := v_source_ref;

  ELSIF TG_TABLE_NAME = 'lto_enquiry_tracker_for_leads' THEN
    SELECT l.company_name, l.person_name, l.phone_number, l.email_address,
           l.address, NULL, l.gst_number, l.state,
           l.lead_no, l.crm_name
      INTO v_company_name, v_contact_person, v_phone_number, v_email,
           v_billing_address, v_shipping_address, v_gst_number, v_state,
           v_source_ref, v_crm_name
      FROM public.lto_leads l
     WHERE l.id = NEW.lead_id;

    SELECT COALESCE(jsonb_agg(jsonb_build_object('item_name', i.item_name, 'quantity', i.quantity, 'description', NULL, 'rate', NULL)), '[]'::jsonb),
           COALESCE(SUM(i.quantity), 0)
      INTO v_items, v_total_qty
      FROM public.lto_lead_items i
     WHERE i.lead_id = NEW.lead_id;

    v_ref := v_source_ref;
  ELSE
    RETURN NEW;
  END IF;

  -- Prefer the SPECIFIC quotation the tracker row points at.
  IF NEW.quotation_number IS NOT NULL THEN
    SELECT q.quotation_no, q.grand_total, q.ship_to_address,
           q.consignee_contact_name, q.consignee_contact_no,
           cm.billing_address, cm.gst_number, q.pdf_url
      INTO v_q_quotation_no, v_q_grand_total, v_q_ship_to_address,
           v_q_contact_name, v_q_contact_no,
           v_q_billing_address, v_q_gst_number, v_q_pdf_url
      FROM public.lto_make_quotations q
      LEFT JOIN public.lto_client_master cm ON cm.uuid = q.consignee_client_id
     WHERE q.enquiry_reference_no IS NOT NULL
       AND q.quotation_type = 'normal' -- series quotations excluded for now
       AND upper(trim(q.enquiry_reference_no)) = upper(trim(v_ref))
       AND upper(trim(q.quotation_no)) = upper(trim(NEW.quotation_number))
     ORDER BY q.created_at DESC
     LIMIT 1;
  END IF;

  -- Fallback: no quotation_number on the tracker, or it didn't match
  -- anything — latest quotation for this enquiry (unchanged prior
  -- behaviour, same match rule as vw_enquiry_master's latest_quotation CTE).
  IF v_q_quotation_no IS NULL THEN
    SELECT q.quotation_no, q.grand_total, q.ship_to_address,
           q.consignee_contact_name, q.consignee_contact_no,
           cm.billing_address, cm.gst_number, q.pdf_url
      INTO v_q_quotation_no, v_q_grand_total, v_q_ship_to_address,
           v_q_contact_name, v_q_contact_no,
           v_q_billing_address, v_q_gst_number, v_q_pdf_url
      FROM public.lto_make_quotations q
      LEFT JOIN public.lto_client_master cm ON cm.uuid = q.consignee_client_id
     WHERE q.enquiry_reference_no IS NOT NULL
       AND q.quotation_type = 'normal' -- series quotations excluded for now
       AND upper(trim(q.enquiry_reference_no)) = upper(trim(v_ref))
     ORDER BY q.created_at DESC, q.quotation_no DESC
     LIMIT 1;
  END IF;

  -- Prefer the matched quotation's own items over the enquiry/lead's
  -- original item list -- see 47_order_items_from_matched_quotation.sql.
  -- Now also carries each item's `description` (migration 48) and `rate`
  -- (this migration).
  IF v_q_quotation_no IS NOT NULL THEN
    SELECT COUNT(*) INTO v_q_item_count
      FROM public.lto_make_quotation_items qi
     WHERE qi.quotation_no = v_q_quotation_no
       AND upper(trim(qi.item_name)) NOT IN ('FREIGHT', 'PACKAGING AND FORWARDING');

    IF v_q_item_count > 0 THEN
      SELECT jsonb_agg(jsonb_build_object('item_name', qi.item_name, 'quantity', qi.quantity, 'description', qi.technical_specs, 'rate', qi.rate)),
             SUM(qi.quantity)::integer
        INTO v_q_items, v_q_total_qty
        FROM public.lto_make_quotation_items qi
       WHERE qi.quotation_no = v_q_quotation_no
         AND upper(trim(qi.item_name)) NOT IN ('FREIGHT', 'PACKAGING AND FORWARDING');

      v_items := v_q_items;
      v_total_qty := v_q_total_qty;
    END IF;
  END IF;

  -- Fill gaps from the quotation/client-master data; tracker/parent-row
  -- values (already in the v_* variables) win whenever they're present.
  v_contact_person   := COALESCE(v_contact_person, v_q_contact_name);
  v_phone_number     := COALESCE(v_phone_number, v_q_contact_no);
  v_billing_address  := COALESCE(v_billing_address, v_q_billing_address);
  v_shipping_address := COALESCE(v_shipping_address, v_q_ship_to_address);
  v_gst_number       := COALESCE(v_gst_number, v_q_gst_number);

  SELECT tat_minutes INTO v_oa_tat_minutes FROM public.otp_stage_tat WHERE stage_key = 'order_acceptable';
  v_oa_tat_minutes := COALESCE(v_oa_tat_minutes, 7200);

  INSERT INTO public.otp_orders (
    source_tracker_id, source_kind, source_ref, order_no,
    company_name, contact_person, phone_number, email,
    billing_address, shipping_address, gst_number, state, crm_name,
    po_number, destination, transport_mode, payment_mode, payment_terms_days,
    acceptance_via, acceptance_file_upload, warranty, amount_with_tax,
    quotation_number, quotation_copy,
    items, total_qty, order_acceptable_planned, order_location
  ) VALUES (
    NEW.id, CASE WHEN TG_TABLE_NAME = 'lto_enquiry_tracker' THEN 'enquiry' ELSE 'lead' END, v_source_ref, NEW.order_no,
    v_company_name, v_contact_person, v_phone_number, v_email,
    v_billing_address, v_shipping_address, v_gst_number, v_state, v_crm_name,
    NEW.po_number, NEW.destination, NEW.transport_mode, NEW.payment_mode, NEW.payment_terms_days,
    NEW.acceptance_via, NEW.acceptance_file_upload, NEW.warranty,
    COALESCE(NEW.amount_with_tax, v_q_grand_total),
    COALESCE(NEW.quotation_number, v_q_quotation_no), v_q_pdf_url,
    v_items, v_total_qty, now() + (v_oa_tat_minutes || ' minutes')::interval, NEW.order_location
  )
  ON CONFLICT (source_tracker_id) DO UPDATE SET
    order_no = EXCLUDED.order_no,
    company_name = EXCLUDED.company_name,
    contact_person = EXCLUDED.contact_person,
    phone_number = EXCLUDED.phone_number,
    email = EXCLUDED.email,
    billing_address = EXCLUDED.billing_address,
    shipping_address = EXCLUDED.shipping_address,
    gst_number = EXCLUDED.gst_number,
    state = EXCLUDED.state,
    crm_name = EXCLUDED.crm_name,
    po_number = EXCLUDED.po_number,
    destination = EXCLUDED.destination,
    transport_mode = EXCLUDED.transport_mode,
    payment_mode = EXCLUDED.payment_mode,
    payment_terms_days = EXCLUDED.payment_terms_days,
    acceptance_via = EXCLUDED.acceptance_via,
    acceptance_file_upload = EXCLUDED.acceptance_file_upload,
    warranty = EXCLUDED.warranty,
    amount_with_tax = EXCLUDED.amount_with_tax,
    quotation_number = EXCLUDED.quotation_number,
    quotation_copy = EXCLUDED.quotation_copy,
    items = EXCLUDED.items,
    total_qty = EXCLUDED.total_qty,
    -- A blank tracker value never wipes a location an OTP admin already set.
    order_location = COALESCE(EXCLUDED.order_location, public.otp_orders.order_location);

  RETURN NEW;
END;
$function$

;
CREATE OR REPLACE FUNCTION public.lto_dashboard_overview(p_sc text[], p_cur_start date, p_cur_end date, p_prev_start date, p_prev_end date, p_chart_start date, p_chart_end date, p_trend_start date, p_trend_end date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
DECLARE
  v_lead_cur  bigint; v_lead_prev  bigint;
  v_enq_cur   bigint; v_enq_prev   bigint;
  v_quot_cur  bigint; v_quot_prev  bigint;
  v_ord_cur   bigint; v_ord_prev   bigint;
  v_pend_fu   bigint; v_pend_enq   bigint;
  v_open_leads bigint; v_open_lead_fu bigint;
  v_open_enq   bigint; v_open_enq_fu  bigint;
  v_quot_todo  bigint;
  v_today      date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_funnel    jsonb;
  v_sources   jsonb;
  v_trend     jsonb;
  v_pending   jsonb;
  v_recent    jsonb;
BEGIN
  -- ---- metric cards --------------------------------------------------
  SELECT count(*) FILTER (WHERE (p_cur_start  IS NULL OR created_at >= p_cur_start)  AND (p_cur_end  IS NULL OR created_at < p_cur_end  + 1)),
         count(*) FILTER (WHERE (p_prev_start IS NULL OR created_at >= p_prev_start) AND (p_prev_end IS NULL OR created_at < p_prev_end + 1))
    INTO v_lead_cur, v_lead_prev
    FROM lto_leads
   WHERE p_sc IS NULL OR sc_name = ANY (p_sc);

  SELECT count(*) FILTER (WHERE (p_cur_start  IS NULL OR created_at >= p_cur_start)  AND (p_cur_end  IS NULL OR created_at < p_cur_end  + 1)),
         count(*) FILTER (WHERE (p_prev_start IS NULL OR created_at >= p_prev_start) AND (p_prev_end IS NULL OR created_at < p_prev_end + 1))
    INTO v_enq_cur, v_enq_prev
    FROM lto_enquiries
   WHERE p_sc IS NULL OR sales_coordinator_name = ANY (p_sc);

  -- These two views de-duplicate the whole tracker tables; reading each once
  -- for both windows halves that work.
  SELECT count(*) FILTER (WHERE (p_cur_start  IS NULL OR created_at >= p_cur_start)  AND (p_cur_end  IS NULL OR created_at < p_cur_end  + 1)),
         count(*) FILTER (WHERE (p_prev_start IS NULL OR created_at >= p_prev_start) AND (p_prev_end IS NULL OR created_at < p_prev_end + 1))
    INTO v_quot_cur, v_quot_prev
    FROM lto_quotations_sent_view;

  SELECT count(*) FILTER (WHERE (p_cur_start  IS NULL OR created_at >= p_cur_start)  AND (p_cur_end  IS NULL OR created_at < p_cur_end  + 1)),
         count(*) FILTER (WHERE (p_prev_start IS NULL OR created_at >= p_prev_start) AND (p_prev_end IS NULL OR created_at < p_prev_end + 1))
    INTO v_ord_cur, v_ord_prev
    FROM lto_orders_received_view;

  -- "Pending" = open right now, so no date window.
  SELECT count(*) INTO v_pend_fu
    FROM call_tracker_pending_view
   WHERE p_sc IS NULL OR assigned_to = ANY (p_sc);

  SELECT count(*) INTO v_pend_enq
    FROM enquiry_pending_view
   WHERE source_type = 'enquiry' AND (p_sc IS NULL OR assigned_to = ANY (p_sc));

  -- ---- open-record snapshot cards (no date window) -------------------
  -- Open leads = leads still in Call Tracker; open enquiries = enquiries still
  -- in Enquiry Tracker. A follow-up is pending when its next date is today or
  -- earlier, or when no date has been set yet.
  SELECT count(*), count(*) FILTER (WHERE next_call_date IS NULL OR next_call_date <= v_today)
    INTO v_open_leads, v_open_lead_fu
    FROM call_tracker_pending_view
   WHERE p_sc IS NULL OR assigned_to = ANY (p_sc);

  SELECT count(*), count(*) FILTER (WHERE next_call_date IS NULL OR next_call_date <= v_today)
    INTO v_open_enq, v_open_enq_fu
    FROM enquiry_pending_view
   WHERE source_type = 'enquiry' AND (p_sc IS NULL OR assigned_to = ANY (p_sc));

  -- Open enquiries / leads still waiting at Make Quotation (quotation not generated yet).
  SELECT count(*) INTO v_quot_todo
    FROM enquiry_pending_view
   WHERE current_stage IN ('make-quotation', 'Make Quotation')
     AND (p_sc IS NULL OR assigned_to = ANY (p_sc));

  -- ---- funnel (chart window) ----------------------------------------
  SELECT jsonb_build_object(
    'leads', (SELECT count(*) FROM lto_leads
               WHERE (p_sc IS NULL OR sc_name = ANY (p_sc))
                 AND (p_chart_start IS NULL OR created_at >= p_chart_start)
                 AND (p_chart_end   IS NULL OR created_at <  p_chart_end + 1)),
    'enquiries', (SELECT count(*) FROM lto_enquiries
                   WHERE (p_sc IS NULL OR sales_coordinator_name = ANY (p_sc))
                     AND (p_chart_start IS NULL OR created_at >= p_chart_start)
                     AND (p_chart_end   IS NULL OR created_at <  p_chart_end + 1)),
    -- One per enquiry / lead (the same de-duplicated views as the metric cards),
    -- so the funnel agrees with Quotations Sent / Orders Received.
    'quotations', (SELECT count(*) FROM lto_quotations_sent_view
                    WHERE (p_chart_start IS NULL OR created_at >= p_chart_start)
                      AND (p_chart_end   IS NULL OR created_at <  p_chart_end + 1)),
    'orders', (SELECT count(*) FROM lto_orders_received_view
                WHERE (p_chart_start IS NULL OR created_at >= p_chart_start)
                  AND (p_chart_end   IS NULL OR created_at <  p_chart_end + 1))
  ) INTO v_funnel;

  -- ---- lead sources (chart window) ----------------------------------
  SELECT COALESCE(jsonb_agg(jsonb_build_object('name', lead_source, 'value', n) ORDER BY n DESC, lead_source), '[]'::jsonb)
    INTO v_sources
    FROM (
      SELECT lead_source, count(*) AS n
        FROM lto_leads
       WHERE lead_source IS NOT NULL AND lead_source <> ''
         AND (p_sc IS NULL OR sc_name = ANY (p_sc))
         AND (p_chart_start IS NULL OR created_at >= p_chart_start)
         AND (p_chart_end   IS NULL OR created_at <  p_chart_end + 1)
       GROUP BY lead_source
    ) s;

  -- ---- monthly trend -------------------------------------------------
  SELECT COALESCE(jsonb_agg(jsonb_build_object('month', to_char(m.month, 'YYYY-MM'), 'leads', l.n, 'enquiries', e.n, 'orders', o.n) ORDER BY m.month), '[]'::jsonb)
    INTO v_trend
    FROM generate_series(date_trunc('month', p_trend_start)::date, (p_trend_end - 1), interval '1 month') AS m(month)
    CROSS JOIN LATERAL (
      SELECT count(*) AS n FROM lto_leads
       WHERE created_at >= m.month AND created_at < m.month + interval '1 month'
         AND (p_sc IS NULL OR sc_name = ANY (p_sc))
    ) l
    CROSS JOIN LATERAL (
      SELECT count(*) AS n FROM lto_enquiries
       WHERE created_at >= m.month AND created_at < m.month + interval '1 month'
         AND (p_sc IS NULL OR sales_coordinator_name = ANY (p_sc))
    ) e
    CROSS JOIN LATERAL (
      SELECT count(*) AS n FROM lto_enquiry_tracker
       WHERE created_at >= m.month AND created_at < m.month + interval '1 month'
         AND is_order_received_status = 'yes'
    ) o;

  -- ---- pending tasks (3 each) ---------------------------------------
  SELECT jsonb_build_object(
    'followUps', COALESCE((
      SELECT jsonb_agg(to_jsonb(f)) FROM (
        SELECT record_id, display_no, company_name, next_call_date
          FROM call_tracker_pending_view
         ORDER BY next_call_date ASC NULLS FIRST
         LIMIT 3
      ) f), '[]'::jsonb),
    'quotations', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', q.id, 'enquiry_id', q.enquiry_id, 'created_at', q.created_at,
                                          'quotation_number', q.quotation_number,
                                          'enquiry', jsonb_build_object('enquiry_no', q.enquiry_no, 'company_name', q.company_name)))
        FROM (
          SELECT t.id, t.enquiry_id, t.created_at, t.quotation_number, e.enquiry_no, e.company_name
            FROM lto_enquiry_tracker t
            LEFT JOIN lto_enquiries e ON e.id = t.enquiry_id
           WHERE t.current_stage IN ('make-quotation', 'Make Quotation')
             AND (t.quotation_number IS NULL OR t.quotation_number = '')
           ORDER BY t.created_at DESC
           LIMIT 3
        ) q), '[]'::jsonb),
    'orderStatus', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', q.id, 'enquiry_id', q.enquiry_id, 'created_at', q.created_at,
                                          'enquiry', jsonb_build_object('enquiry_no', q.enquiry_no, 'company_name', q.company_name)))
        FROM (
          SELECT t.id, t.enquiry_id, t.created_at, e.enquiry_no, e.company_name
            FROM lto_enquiry_tracker t
            LEFT JOIN lto_enquiries e ON e.id = t.enquiry_id
           WHERE t.current_stage IN ('order-status', 'Order Status', 'order-expected', 'Order Expected')
             AND t.is_order_received_status IS NULL
           ORDER BY t.created_at DESC
           LIMIT 3
        ) q), '[]'::jsonb)
  ) INTO v_pending;

  -- ---- recent activities (8 newest per source; the page merges them) -
  SELECT jsonb_build_object(
    'leads', COALESCE((
      SELECT jsonb_agg(to_jsonb(r)) FROM (
        SELECT id, lead_no, company_name, sc_name, created_at FROM lto_leads ORDER BY created_at DESC LIMIT 8
      ) r), '[]'::jsonb),
    'followUps', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', r.id, 'lead_id', r.lead_id, 'sc_name', r.sc_name, 'created_at', r.created_at,
                                          'lead', jsonb_build_object('lead_no', r.lead_no, 'company_name', r.company_name)))
        FROM (
          SELECT c.id, c.lead_id, c.sc_name, c.created_at, l.lead_no, l.company_name
            FROM lto_call_tracker_for_leads c
            LEFT JOIN lto_leads l ON l.id = c.lead_id
           ORDER BY c.created_at DESC LIMIT 8
        ) r), '[]'::jsonb),
    'quotations', COALESCE((
      SELECT jsonb_agg(to_jsonb(r)) FROM (
        SELECT id, quotation_no, enquiry_reference_no, prepared_by, created_at FROM lto_make_quotations WHERE quotation_type = 'normal' ORDER BY created_at DESC LIMIT 8
      ) r), '[]'::jsonb),
    'orders', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', r.id, 'enquiry_id', r.enquiry_id, 'approved_by', r.approved_by, 'created_at', r.created_at,
                                          'enquiry', jsonb_build_object('enquiry_no', r.enquiry_no, 'company_name', r.company_name)))
        FROM (
          SELECT t.id, t.enquiry_id, t.approved_by, t.created_at, e.enquiry_no, e.company_name
            FROM lto_enquiry_tracker t
            LEFT JOIN lto_enquiries e ON e.id = t.enquiry_id
           WHERE t.is_order_received_status = 'yes'
           ORDER BY t.created_at DESC LIMIT 8
        ) r), '[]'::jsonb)
  ) INTO v_recent;

  RETURN jsonb_build_object(
    'metrics', jsonb_build_object(
      'current', jsonb_build_object(
        'totalLeads', v_lead_cur, 'pendingFollowups', v_pend_fu, 'quotationsSent', v_quot_cur,
        'ordersReceived', v_ord_cur, 'totalEnquiry', v_enq_cur, 'pendingEnquiry', v_pend_enq,
        'openLeads', v_open_leads, 'openLeadFollowups', v_open_lead_fu,
        'openEnquiries', v_open_enq, 'openEnquiryFollowups', v_open_enq_fu,
        'quotationPending', v_quot_todo),
      'previous', jsonb_build_object(
        'totalLeads', v_lead_prev, 'quotationsSent', v_quot_prev,
        'ordersReceived', v_ord_prev, 'totalEnquiry', v_enq_prev)
    ),
    'funnel', v_funnel,
    'sources', v_sources,
    'trend', v_trend,
    'pending', v_pending,
    'recent', v_recent
  );
END;
$function$

;
CREATE OR REPLACE VIEW public.vw_enquiry_master AS
WITH items_agg AS (
         SELECT lto_enquiry_items.enquiry_id,
            jsonb_agg(jsonb_build_object('item_name', lto_enquiry_items.item_name, 'quantity', lto_enquiry_items.quantity) ORDER BY lto_enquiry_items.created_at) AS items,
            count(*) AS items_count,
            sum(lto_enquiry_items.quantity) AS items_total_qty
           FROM lto_enquiry_items
          GROUP BY lto_enquiry_items.enquiry_id
        ), tracker_merged AS (
         SELECT lto_enquiry_tracker.enquiry_id,
            min(lto_enquiry_tracker.created_at) AS first_activity_at,
            max(lto_enquiry_tracker.created_at) AS last_activity_at,
            max(lto_enquiry_tracker.created_at) FILTER (WHERE (lower(COALESCE(lto_enquiry_tracker.is_order_received_status, ''::text)) = 'yes'::text)) AS order_received_at,
            lto_last_notnull(NULLIF(lto_enquiry_tracker.current_stage, ''::text) ORDER BY lto_enquiry_tracker.created_at, lto_enquiry_tracker.id) AS current_stage_raw,
            lto_last_notnull(NULLIF(lto_enquiry_tracker.enquiry_status, ''::text) ORDER BY lto_enquiry_tracker.created_at, lto_enquiry_tracker.id) AS tracker_enquiry_status,
            lto_last_notnull(NULLIF(lto_enquiry_tracker.remark, ''::text) ORDER BY lto_enquiry_tracker.created_at, lto_enquiry_tracker.id) AS order_remark,
            lto_last_notnull(NULLIF(lto_enquiry_tracker.send_quotation_no, ''::text) ORDER BY lto_enquiry_tracker.created_at, lto_enquiry_tracker.id) AS send_quotation_no,
            lto_last_notnull(NULLIF(lto_enquiry_tracker.quotation_shared_by, ''::text) ORDER BY lto_enquiry_tracker.created_at, lto_enquiry_tracker.id) AS quotation_shared_by,
            lto_last_notnull(NULLIF(lto_enquiry_tracker.quotation_number, ''::text) ORDER BY lto_enquiry_tracker.created_at, lto_enquiry_tracker.id) AS tracker_quotation_number,
            lto_last_notnull(lto_enquiry_tracker.quotation_value_without_tax ORDER BY lto_enquiry_tracker.created_at, lto_enquiry_tracker.id) AS tracker_quotation_value_without_tax,
            lto_last_notnull(lto_enquiry_tracker.quotation_value_with_tax ORDER BY lto_enquiry_tracker.created_at, lto_enquiry_tracker.id) AS tracker_quotation_value_with_tax,
            lto_last_notnull(NULLIF(lto_enquiry_tracker.quotation_upload, ''::text) ORDER BY lto_enquiry_tracker.created_at, lto_enquiry_tracker.id) AS tracker_quotation_upload,
            lto_last_notnull(NULLIF(lto_enquiry_tracker.quotation_remarks, ''::text) ORDER BY lto_enquiry_tracker.created_at, lto_enquiry_tracker.id) AS quotation_remarks,
            lto_last_notnull(NULLIF(lto_enquiry_tracker.quotation_validator_name, ''::text) ORDER BY lto_enquiry_tracker.created_at, lto_enquiry_tracker.id) AS quotation_validator_name,
            lto_last_notnull(NULLIF(lto_enquiry_tracker.quotation_send_status, ''::text) ORDER BY lto_enquiry_tracker.created_at, lto_enquiry_tracker.id) AS quotation_send_status,
            lto_last_notnull(NULLIF(lto_enquiry_tracker.quotation_validation_remark, ''::text) ORDER BY lto_enquiry_tracker.created_at, lto_enquiry_tracker.id) AS quotation_validation_remark,
            lto_last_notnull(lto_enquiry_tracker.send_faq_video ORDER BY lto_enquiry_tracker.created_at, lto_enquiry_tracker.id) AS send_faq_video,
            lto_last_notnull(lto_enquiry_tracker.send_product_video ORDER BY lto_enquiry_tracker.created_at, lto_enquiry_tracker.id) AS send_product_video,
            lto_last_notnull(lto_enquiry_tracker.send_offer_video ORDER BY lto_enquiry_tracker.created_at, lto_enquiry_tracker.id) AS send_offer_video,
            lto_last_notnull(lto_enquiry_tracker.send_product_catalog ORDER BY lto_enquiry_tracker.created_at, lto_enquiry_tracker.id) AS send_product_catalog,
            lto_last_notnull(lto_enquiry_tracker.send_product_image ORDER BY lto_enquiry_tracker.created_at, lto_enquiry_tracker.id) AS send_product_image,
            lto_last_notnull(NULLIF(lto_enquiry_tracker.is_order_received_status, ''::text) ORDER BY lto_enquiry_tracker.created_at, lto_enquiry_tracker.id) AS is_order_received_status,
            lto_last_notnull(NULLIF(lto_enquiry_tracker.acceptance_via, ''::text) ORDER BY lto_enquiry_tracker.created_at, lto_enquiry_tracker.id) AS acceptance_via,
            lto_last_notnull(NULLIF(lto_enquiry_tracker.payment_mode, ''::text) ORDER BY lto_enquiry_tracker.created_at, lto_enquiry_tracker.id) AS payment_mode,
            lto_last_notnull(lto_enquiry_tracker.payment_terms_days ORDER BY lto_enquiry_tracker.created_at, lto_enquiry_tracker.id) AS payment_terms_days,
            lto_last_notnull(NULLIF(lto_enquiry_tracker.warranty, ''::text) ORDER BY lto_enquiry_tracker.created_at, lto_enquiry_tracker.id) AS warranty,
            lto_last_notnull(NULLIF(lto_enquiry_tracker.acceptance_file_upload, ''::text) ORDER BY lto_enquiry_tracker.created_at, lto_enquiry_tracker.id) AS acceptance_file_upload,
            lto_last_notnull(NULLIF(lto_enquiry_tracker.order_lost_apology_video, ''::text) ORDER BY lto_enquiry_tracker.created_at, lto_enquiry_tracker.id) AS order_lost_apology_video,
            lto_last_notnull(NULLIF(lto_enquiry_tracker.if_no_reason_status, ''::text) ORDER BY lto_enquiry_tracker.created_at, lto_enquiry_tracker.id) AS if_no_reason_status,
            lto_last_notnull(NULLIF(lto_enquiry_tracker.if_no_reason_remark, ''::text) ORDER BY lto_enquiry_tracker.created_at, lto_enquiry_tracker.id) AS if_no_reason_remark,
            lto_last_notnull(NULLIF(lto_enquiry_tracker.transport_mode, ''::text) ORDER BY lto_enquiry_tracker.created_at, lto_enquiry_tracker.id) AS transport_mode,
            lto_last_notnull(NULLIF(lto_enquiry_tracker.order_no, ''::text) ORDER BY lto_enquiry_tracker.created_at, lto_enquiry_tracker.id) AS order_no,
            lto_last_notnull(lto_enquiry_tracker.amount_with_tax ORDER BY lto_enquiry_tracker.created_at, lto_enquiry_tracker.id) AS tracker_amount_with_tax,
            lto_last_notnull(NULLIF(lto_enquiry_tracker.destination, ''::text) ORDER BY lto_enquiry_tracker.created_at, lto_enquiry_tracker.id) AS destination,
            lto_last_notnull(NULLIF(lto_enquiry_tracker.po_number, ''::text) ORDER BY lto_enquiry_tracker.created_at, lto_enquiry_tracker.id) AS po_number,
            lto_last_notnull(NULLIF(lto_enquiry_tracker.approved_by, ''::text) ORDER BY lto_enquiry_tracker.created_at, lto_enquiry_tracker.id) AS order_approved_by,
            lto_last_notnull(lto_enquiry_tracker.conveyed_for_registration_form ORDER BY lto_enquiry_tracker.created_at, lto_enquiry_tracker.id) AS conveyed_for_registration_form
           FROM lto_enquiry_tracker
          GROUP BY lto_enquiry_tracker.enquiry_id
        ), latest_quotation AS (
         SELECT DISTINCT ON ((upper(TRIM(BOTH FROM q_1.enquiry_reference_no)))) q_1.id,
            q_1.quotation_no,
            q_1.quotation_date,
            q_1.prepared_by,
            q_1.consignor_id,
            q_1.consignee_client_id,
            q_1.ship_to_address,
            q_1.consignee_contact_name,
            q_1.consignee_contact_no,
            q_1.validity,
            q_1.payment_terms,
            q_1.delivery,
            q_1.freight,
            q_1.insurance,
            q_1.taxes,
            q_1.notes,
            q_1.account_no,
            q_1.bank_name,
            q_1.bank_address,
            q_1.ifsc_code,
            q_1.special_offer,
            q_1.pdf_url,
            q_1.grand_total,
            q_1.created_at,
            q_1.updated_at,
            q_1.enquiry_reference_no,
            q_1.reference_name,
            q_1.reference_number
           FROM lto_make_quotations q_1
          WHERE ((q_1.enquiry_reference_no IS NOT NULL) AND (TRIM(BOTH FROM q_1.enquiry_reference_no) <> ''::text) AND q_1.quotation_type = 'normal')
          ORDER BY (upper(TRIM(BOTH FROM q_1.enquiry_reference_no))), q_1.created_at DESC, q_1.quotation_no DESC
        ), quotation_items_agg AS (
         SELECT lto_make_quotation_items.quotation_id,
            sum(lto_make_quotation_items.amount) AS quotation_items_amount_total,
            sum(lto_make_quotation_items.amount) FILTER (WHERE (NOT COALESCE(lto_make_quotation_items.is_freight, false))) AS quotation_value_excl_freight,
            string_agg(lto_make_quotation_items.item_name, '; '::text ORDER BY lto_make_quotation_items.created_at) AS quotation_item_names
           FROM lto_make_quotation_items
          GROUP BY lto_make_quotation_items.quotation_id
        )
 SELECT e.id AS enquiry_id,
    e.enquiry_no,
    e.enquiry_date,
    e.created_at AS enquiry_created_at,
    e.planned_at,
    e.lead_source,
    e.company_name,
    e.phone_number,
    e.email,
    e.location,
    e.shipping_address AS enquiry_shipping_address,
    e.gst_number,
    e.enquiry_for_state,
    e.nob,
    e.sales_type,
    e.enquiry_approach,
    e.sales_person_name,
    e.enquiry_receiver_name,
    array_to_string(e.enquiry_assign_to_person, ', '::text) AS enquiry_assign_to_person,
    e.sales_coordinator_name,
    e.approved_by AS enquiry_approved_by,
    e.enquiry_status,
    e.crm_name,
    COALESCE(i.items, '[]'::jsonb) AS items,
    COALESCE(i.items_count, (0)::bigint) AS items_count,
    COALESCE(i.items_total_qty, (0)::bigint) AS items_total_qty,
    t.first_activity_at,
    t.last_activity_at,
    t.order_received_at,
        CASE
            WHEN (t.is_order_received_status IS NOT NULL) THEN 'order-status'::text
            WHEN ((q.quotation_no IS NOT NULL) OR (t.tracker_quotation_number IS NOT NULL)) THEN 'make-quotation'::text
            ELSE 'new'::text
        END AS current_stage,
    t.current_stage_raw,
    t.tracker_enquiry_status,
    t.order_remark,
    t.send_quotation_no,
    t.quotation_shared_by,
    t.tracker_quotation_number,
    t.tracker_quotation_value_without_tax,
    t.tracker_quotation_value_with_tax,
    t.tracker_quotation_upload,
    t.quotation_remarks,
    t.quotation_validator_name,
    t.quotation_send_status,
    t.quotation_validation_remark,
    t.send_faq_video,
    t.send_product_video,
    t.send_offer_video,
    t.send_product_catalog,
    t.send_product_image,
    t.is_order_received_status,
    t.acceptance_via,
    t.payment_mode,
    t.payment_terms_days,
    t.warranty,
    t.acceptance_file_upload,
    t.order_lost_apology_video,
    t.if_no_reason_status,
    t.if_no_reason_remark,
    t.transport_mode,
    t.order_no,
    t.tracker_amount_with_tax,
    t.destination,
    t.po_number,
    t.order_approved_by,
    t.conveyed_for_registration_form,
    q.quotation_no,
    q.quotation_date,
    q.prepared_by AS quotation_prepared_by,
    q.pdf_url AS quotation_pdf_url,
    q.grand_total AS quotation_grand_total,
    q.ship_to_address,
    q.consignee_contact_name,
    q.consignee_contact_no,
    q.validity AS quotation_validity,
    q.payment_terms AS quotation_payment_terms,
    q.delivery AS quotation_delivery,
    q.freight AS quotation_freight_terms,
    q.insurance AS quotation_insurance,
    q.taxes AS quotation_taxes,
    q.special_offer,
    q.reference_name AS quotation_reference_name,
    q.reference_number AS quotation_reference_number,
    q.created_at AS quotation_created_at,
    q.updated_at AS quotation_updated_at,
    qi.quotation_items_amount_total,
    qi.quotation_value_excl_freight,
    qi.quotation_item_names,
    c.state AS consignor_state,
    c.state_code AS consignor_state_code,
    c.address AS consignor_address,
    c.gstin AS consignor_gstin,
    c.msme_num AS consignor_msme_num,
    c.pan_num AS consignor_pan_num,
    cm.company_name AS consignee_company_name,
    cm.client_code AS consignee_client_code,
    cm.billing_address AS consignee_billing_address,
    cm.gst_number AS consignee_gst_number
   FROM ((((((lto_enquiries e
     LEFT JOIN items_agg i ON ((i.enquiry_id = e.id)))
     LEFT JOIN tracker_merged t ON ((t.enquiry_id = e.id)))
     LEFT JOIN latest_quotation q ON ((upper(TRIM(BOTH FROM q.enquiry_reference_no)) = upper(TRIM(BOTH FROM e.enquiry_no)))))
     LEFT JOIN quotation_items_agg qi ON ((qi.quotation_id = q.id)))
     LEFT JOIN lto_consignor_details c ON ((c.uuid = q.consignor_id)))
     LEFT JOIN lto_client_master cm ON ((cm.uuid = q.consignee_client_id)));
