-- Undo of 83_drop_unused_views.sql: the live definitions as they were on 2026-12-30. Run only to bring them back.
BEGIN;
CREATE VIEW public.enquiry_to_order_sheet_view AS
 WITH tracker_agg AS (
         SELECT t.enquiry_id,
            (array_agg(t.created_at ORDER BY t.created_at DESC))[1] AS latest_created_at,
            (array_agg(t.is_order_received_status ORDER BY t.created_at DESC))[1] AS last_row_order_received_status,
            (array_agg(t.current_stage ORDER BY t.created_at DESC) FILTER (WHERE (t.current_stage IS NOT NULL)))[1] AS current_stage,
            (array_agg(t.delay ORDER BY t.created_at DESC) FILTER (WHERE (t.delay IS NOT NULL)))[1] AS delay,
            (array_agg(t.enquiry_status ORDER BY t.created_at DESC) FILTER (WHERE (t.enquiry_status IS NOT NULL)))[1] AS enquiry_status,
            (array_agg(t.what_did_customer_say ORDER BY t.created_at DESC) FILTER (WHERE (t.what_did_customer_say IS NOT NULL)))[1] AS what_did_customer_say,
            (array_agg(t.send_quotation_no ORDER BY t.created_at DESC) FILTER (WHERE (t.send_quotation_no IS NOT NULL)))[1] AS send_quotation_no,
            (array_agg(t.quotation_shared_by ORDER BY t.created_at DESC) FILTER (WHERE (t.quotation_shared_by IS NOT NULL)))[1] AS quotation_shared_by,
            (array_agg(t.quotation_number ORDER BY t.created_at DESC) FILTER (WHERE (t.quotation_number IS NOT NULL)))[1] AS quotation_number,
            (array_agg(t.quotation_value_without_tax ORDER BY t.created_at DESC) FILTER (WHERE (t.quotation_value_without_tax IS NOT NULL)))[1] AS quotation_value_without_tax,
            (array_agg(t.quotation_value_with_tax ORDER BY t.created_at DESC) FILTER (WHERE (t.quotation_value_with_tax IS NOT NULL)))[1] AS quotation_value_with_tax,
            (array_agg(t.quotation_upload ORDER BY t.created_at DESC) FILTER (WHERE (t.quotation_upload IS NOT NULL)))[1] AS quotation_upload,
            (array_agg(t.quotation_remarks ORDER BY t.created_at DESC) FILTER (WHERE (t.quotation_remarks IS NOT NULL)))[1] AS quotation_remarks,
            (array_agg(t.quotation_validator_name ORDER BY t.created_at DESC) FILTER (WHERE (t.quotation_validator_name IS NOT NULL)))[1] AS quotation_validator_name,
            (array_agg(t.quotation_send_status ORDER BY t.created_at DESC) FILTER (WHERE (t.quotation_send_status IS NOT NULL)))[1] AS quotation_send_status,
            (array_agg(t.quotation_validation_remark ORDER BY t.created_at DESC) FILTER (WHERE (t.quotation_validation_remark IS NOT NULL)))[1] AS quotation_validation_remark,
                CASE
                    WHEN bool_or(t.send_faq_video) THEN 'Yes'::text
                    ELSE 'No'::text
                END AS send_faq_video,
                CASE
                    WHEN bool_or(t.send_product_video) THEN 'Yes'::text
                    ELSE 'No'::text
                END AS send_product_video,
                CASE
                    WHEN bool_or(t.send_offer_video) THEN 'Yes'::text
                    ELSE 'No'::text
                END AS send_offer_video,
                CASE
                    WHEN bool_or(t.send_product_catalog) THEN 'Yes'::text
                    ELSE 'No'::text
                END AS send_product_catalog,
                CASE
                    WHEN bool_or(t.send_product_image) THEN 'Yes'::text
                    ELSE 'No'::text
                END AS send_product_image,
                CASE
                    WHEN bool_or(t.conveyed_for_registration_form) THEN 'Yes'::text
                    ELSE 'No'::text
                END AS conveyed_for_registration_form,
            (array_agg(t.next_call_date ORDER BY t.created_at DESC) FILTER (WHERE (t.next_call_date IS NOT NULL)))[1] AS next_call_date,
            (array_agg(t.next_call_time ORDER BY t.created_at DESC) FILTER (WHERE (t.next_call_time IS NOT NULL)))[1] AS next_call_time,
            (array_agg(t.calling_days ORDER BY t.created_at DESC) FILTER (WHERE (t.calling_days IS NOT NULL)))[1] AS calling_days,
            (array_agg(t.is_order_received_status ORDER BY t.created_at DESC) FILTER (WHERE (t.is_order_received_status IS NOT NULL)))[1] AS is_order_received_status,
            (array_agg(t.acceptance_via ORDER BY t.created_at DESC) FILTER (WHERE (t.acceptance_via IS NOT NULL)))[1] AS acceptance_via,
            (array_agg(t.payment_mode ORDER BY t.created_at DESC) FILTER (WHERE (t.payment_mode IS NOT NULL)))[1] AS payment_mode,
            (array_agg(t.payment_terms_days ORDER BY t.created_at DESC) FILTER (WHERE (t.payment_terms_days IS NOT NULL)))[1] AS payment_terms_days,
            (array_agg(t.warranty ORDER BY t.created_at DESC) FILTER (WHERE (t.warranty IS NOT NULL)))[1] AS warranty,
            (array_agg(t.acceptance_file_upload ORDER BY t.created_at DESC) FILTER (WHERE (t.acceptance_file_upload IS NOT NULL)))[1] AS acceptance_file_upload,
            (array_agg(t.remark ORDER BY t.created_at DESC) FILTER (WHERE (t.remark IS NOT NULL)))[1] AS remark,
            (array_agg(t.order_lost_apology_video ORDER BY t.created_at DESC) FILTER (WHERE (t.order_lost_apology_video IS NOT NULL)))[1] AS order_lost_apology_video,
            (array_agg(t.if_no_reason_status ORDER BY t.created_at DESC) FILTER (WHERE (t.if_no_reason_status IS NOT NULL)))[1] AS if_no_reason_status,
            (array_agg(t.if_no_reason_remark ORDER BY t.created_at DESC) FILTER (WHERE (t.if_no_reason_remark IS NOT NULL)))[1] AS if_no_reason_remark,
            (array_agg(t.transport_mode ORDER BY t.created_at DESC) FILTER (WHERE (t.transport_mode IS NOT NULL)))[1] AS transport_mode,
            (array_agg(t.order_no ORDER BY t.created_at DESC) FILTER (WHERE (t.order_no IS NOT NULL)))[1] AS order_no,
            (array_agg(t.amount_with_tax ORDER BY t.created_at DESC) FILTER (WHERE (t.amount_with_tax IS NOT NULL)))[1] AS amount_with_tax,
            (array_agg(t.destination ORDER BY t.created_at DESC) FILTER (WHERE (t.destination IS NOT NULL)))[1] AS destination,
            (array_agg(t.po_number ORDER BY t.created_at DESC) FILTER (WHERE (t.po_number IS NOT NULL)))[1] AS po_number
           FROM lto_enquiry_tracker t
          GROUP BY t.enquiry_id
        ), items_ranked AS (
         SELECT ei.enquiry_id,
            ei.item_name,
            ei.quantity,
            row_number() OVER (PARTITION BY ei.enquiry_id ORDER BY ei.created_at) AS rn
           FROM lto_enquiry_items ei
        ), items_agg AS (
         SELECT items_ranked.enquiry_id,
            max(items_ranked.item_name) FILTER (WHERE (items_ranked.rn = 1)) AS item_name_1,
            max(items_ranked.quantity) FILTER (WHERE (items_ranked.rn = 1)) AS quantity_1,
            max(items_ranked.item_name) FILTER (WHERE (items_ranked.rn = 2)) AS item_name_2,
            max(items_ranked.quantity) FILTER (WHERE (items_ranked.rn = 2)) AS quantity_2,
            max(items_ranked.item_name) FILTER (WHERE (items_ranked.rn = 3)) AS item_name_3,
            max(items_ranked.quantity) FILTER (WHERE (items_ranked.rn = 3)) AS quantity_3,
            max(items_ranked.item_name) FILTER (WHERE (items_ranked.rn = 4)) AS item_name_4,
            max(items_ranked.quantity) FILTER (WHERE (items_ranked.rn = 4)) AS quantity_4,
            max(items_ranked.item_name) FILTER (WHERE (items_ranked.rn = 5)) AS item_name_5,
            max(items_ranked.quantity) FILTER (WHERE (items_ranked.rn = 5)) AS quantity_5,
            max(items_ranked.item_name) FILTER (WHERE (items_ranked.rn = 6)) AS item_name_6,
            max(items_ranked.quantity) FILTER (WHERE (items_ranked.rn = 6)) AS quantity_6,
            max(items_ranked.item_name) FILTER (WHERE (items_ranked.rn = 7)) AS item_name_7,
            max(items_ranked.quantity) FILTER (WHERE (items_ranked.rn = 7)) AS quantity_7,
            max(items_ranked.item_name) FILTER (WHERE (items_ranked.rn = 8)) AS item_name_8,
            max(items_ranked.quantity) FILTER (WHERE (items_ranked.rn = 8)) AS quantity_8,
            max(items_ranked.item_name) FILTER (WHERE (items_ranked.rn = 9)) AS item_name_9,
            max(items_ranked.quantity) FILTER (WHERE (items_ranked.rn = 9)) AS quantity_9,
            max(items_ranked.item_name) FILTER (WHERE (items_ranked.rn = 10)) AS item_name_10,
            max(items_ranked.quantity) FILTER (WHERE (items_ranked.rn = 10)) AS quantity_10,
            COALESCE(jsonb_object_agg(items_ranked.item_name, items_ranked.quantity) FILTER (WHERE (items_ranked.rn > 10)), NULL::jsonb) AS overflow_item_qty,
            sum(items_ranked.quantity) AS total_qty
           FROM items_ranked
          GROUP BY items_ranked.enquiry_id
        )
 SELECT e.created_at AS "timestamp",
    e.enquiry_no AS "Enquiry No.",
    e.lead_source AS "Lead Source",
    e.company_name AS "Company Name",
    e.phone_number AS "Phone Number",
    e.sales_person_name AS "Sales Person Name",
    e.location AS "Location",
    e.email AS "Email",
    e.shipping_address AS "Shipping Address",
    e.enquiry_receiver_name AS "Enquiry Receiver Name",
    array_to_string(e.enquiry_assign_to_person, ', '::text) AS "Enquiry Assign to Project",
    e.gst_number AS "GST Number",
    e.enquiry_date AS "Enquiry Date",
    e.enquiry_for_state AS "Enquiry For State",
    e.nob AS "Project Name",
    e.sales_type AS "Sales Type",
    e.enquiry_approach AS "Enquiry Approach",
    ia.item_name_1 AS "Item Name 1",
    ia.quantity_1 AS "Quantity 1",
    ia.item_name_2 AS "Item Name 2",
    ia.quantity_2 AS "Quantity 2",
    ia.item_name_3 AS "Item Name 3",
    ia.quantity_3 AS "Quantity 3",
    ia.item_name_4 AS "Item Name 4",
    ia.quantity_4 AS "Quantity 4",
    ia.item_name_5 AS "Item Name 5",
    ia.quantity_5 AS "Quantity 5",
    ia.item_name_6 AS "Item Name 6",
    ia.quantity_6 AS "Quantity 6",
    ia.item_name_7 AS "Item Name 7",
    ia.quantity_7 AS "Quantity 7",
    ia.item_name_8 AS "Item Name 8",
    ia.quantity_8 AS "Quantity 8",
    ia.item_name_9 AS "Item Name 9",
    ia.quantity_9 AS "Quantity 9",
    ia.item_name_10 AS "Item Name 10",
    ia.quantity_10 AS "Quantity 10",
    e.planned_at AS "Planned1",
    ta.latest_created_at AS "Actual1",
    ta.delay AS "Delay1",
    ta.enquiry_status AS "Enquiry Status",
    ta.what_did_customer_say AS "What Did Customer Say",
    ta.current_stage AS "Current Stage",
    ta.send_quotation_no AS "Send Quotation No.",
    ta.quotation_shared_by AS "Quotation Shared By",
    ta.quotation_number AS "Quotation Number",
    ta.quotation_value_without_tax AS "Quotation Value Without Tax",
    ta.quotation_value_with_tax AS "Quotation Value With Tax",
    ta.quotation_upload AS "Quotation Upload",
    ta.quotation_remarks AS "Quotation Remarks",
    ta.quotation_validator_name AS "Quotation Validator Name",
    ta.quotation_send_status AS "Quotation Send Status",
    ta.quotation_validation_remark AS "Quotation Validation Remark",
    ta.send_faq_video AS "Send FAQ Video",
    ta.send_product_video AS "Send Product Video",
    ta.send_offer_video AS "Send Offer Video",
    ta.send_product_catalog AS "Send Product Catalog",
    ta.send_product_image AS "Send Product Image",
    ta.next_call_date AS "Next Call Date",
    ta.next_call_time AS "Next Call Time",
    ta.is_order_received_status AS "Is Order Received? Status",
    ta.acceptance_via AS "Acceptance Via",
    ta.payment_mode AS "Payment Mode",
    ta.payment_terms_days AS "Payment Terms (In Days)",
    ta.warranty AS "Offer",
    ta.acceptance_file_upload AS "Acceptance File Upload",
    ta.remark AS "REMARK",
    ta.order_lost_apology_video AS "Order Lost Apology Video",
    ta.if_no_reason_status AS "If No then get relevant reason Status",
    ta.if_no_reason_remark AS "If No then get relevant reason Remark",
    NULL::text AS "CUSTOMER ORDER HOLD REASON CATEGORY",
    NULL::text AS "HOLDING DATE",
    NULL::text AS "HOLD REMARK",
    ta.transport_mode AS "Transport Mode",
    ta.conveyed_for_registration_form AS "CONVEYED FOR REGISTRATION FORM",
    e.sales_coordinator_name AS "Sales Cordinator Name",
    ta.calling_days AS "Calling Days",
    ta.order_no AS "Order No.",
    ta.amount_with_tax AS "Amount With Gst",
    (ia.overflow_item_qty)::text AS "Item/Qty",
    COALESCE(ia.total_qty, (0)::bigint) AS "Total qty",
    ta.destination AS "Destination",
    ta.po_number AS "Po Number",
    ta.latest_created_at AS "last update"
   FROM ((lto_enquiries e
     JOIN tracker_agg ta ON ((ta.enquiry_id = e.id)))
     LEFT JOIN items_agg ia ON ((ia.enquiry_id = e.id)))
  WHERE (lower(ta.last_row_order_received_status) = 'yes'::text);
GRANT ALL ON public.enquiry_to_order_sheet_view TO anon, authenticated, service_role;

CREATE VIEW public.lead_to_order_sheet_view AS
 WITH tracker_agg AS (
         SELECT t.lead_id,
            (array_agg(t.created_at ORDER BY t.created_at DESC))[1] AS latest_created_at,
            (array_agg(t.is_order_received_status ORDER BY t.created_at DESC))[1] AS last_row_order_received_status,
            (array_agg(t.current_stage ORDER BY t.created_at DESC) FILTER (WHERE (t.current_stage IS NOT NULL)))[1] AS current_stage,
            (array_agg(t.delay ORDER BY t.created_at DESC) FILTER (WHERE (t.delay IS NOT NULL)))[1] AS delay,
            (array_agg(t.enquiry_status ORDER BY t.created_at DESC) FILTER (WHERE (t.enquiry_status IS NOT NULL)))[1] AS enquiry_status,
            (array_agg(t.what_did_customer_say ORDER BY t.created_at DESC) FILTER (WHERE (t.what_did_customer_say IS NOT NULL)))[1] AS what_did_customer_say,
            (array_agg(t.send_quotation_no ORDER BY t.created_at DESC) FILTER (WHERE (t.send_quotation_no IS NOT NULL)))[1] AS send_quotation_no,
            (array_agg(t.quotation_shared_by ORDER BY t.created_at DESC) FILTER (WHERE (t.quotation_shared_by IS NOT NULL)))[1] AS quotation_shared_by,
            (array_agg(t.quotation_number ORDER BY t.created_at DESC) FILTER (WHERE (t.quotation_number IS NOT NULL)))[1] AS quotation_number,
            (array_agg(t.quotation_value_without_tax ORDER BY t.created_at DESC) FILTER (WHERE (t.quotation_value_without_tax IS NOT NULL)))[1] AS quotation_value_without_tax,
            (array_agg(t.quotation_value_with_tax ORDER BY t.created_at DESC) FILTER (WHERE (t.quotation_value_with_tax IS NOT NULL)))[1] AS quotation_value_with_tax,
            (array_agg(t.quotation_upload ORDER BY t.created_at DESC) FILTER (WHERE (t.quotation_upload IS NOT NULL)))[1] AS quotation_upload,
            (array_agg(t.quotation_remarks ORDER BY t.created_at DESC) FILTER (WHERE (t.quotation_remarks IS NOT NULL)))[1] AS quotation_remarks,
            (array_agg(t.quotation_validator_name ORDER BY t.created_at DESC) FILTER (WHERE (t.quotation_validator_name IS NOT NULL)))[1] AS quotation_validator_name,
            (array_agg(t.quotation_send_status ORDER BY t.created_at DESC) FILTER (WHERE (t.quotation_send_status IS NOT NULL)))[1] AS quotation_send_status,
            (array_agg(t.quotation_validation_remark ORDER BY t.created_at DESC) FILTER (WHERE (t.quotation_validation_remark IS NOT NULL)))[1] AS quotation_validation_remark,
                CASE
                    WHEN bool_or(t.send_faq_video) THEN 'Yes'::text
                    ELSE 'No'::text
                END AS send_faq_video,
                CASE
                    WHEN bool_or(t.send_product_video) THEN 'Yes'::text
                    ELSE 'No'::text
                END AS send_product_video,
                CASE
                    WHEN bool_or(t.send_offer_video) THEN 'Yes'::text
                    ELSE 'No'::text
                END AS send_offer_video,
                CASE
                    WHEN bool_or(t.send_product_catalog) THEN 'Yes'::text
                    ELSE 'No'::text
                END AS send_product_catalog,
                CASE
                    WHEN bool_or(t.send_product_image) THEN 'Yes'::text
                    ELSE 'No'::text
                END AS send_product_image,
                CASE
                    WHEN bool_or(t.conveyed_for_registration_form) THEN 'Yes'::text
                    ELSE 'No'::text
                END AS conveyed_for_registration_form,
            (array_agg(t.next_call_date ORDER BY t.created_at DESC) FILTER (WHERE (t.next_call_date IS NOT NULL)))[1] AS next_call_date,
            (array_agg(t.next_call_time ORDER BY t.created_at DESC) FILTER (WHERE (t.next_call_time IS NOT NULL)))[1] AS next_call_time,
            (array_agg(t.calling_days ORDER BY t.created_at DESC) FILTER (WHERE (t.calling_days IS NOT NULL)))[1] AS calling_days,
            (array_agg(t.is_order_received_status ORDER BY t.created_at DESC) FILTER (WHERE (t.is_order_received_status IS NOT NULL)))[1] AS is_order_received_status,
            (array_agg(t.acceptance_via ORDER BY t.created_at DESC) FILTER (WHERE (t.acceptance_via IS NOT NULL)))[1] AS acceptance_via,
            (array_agg(t.payment_mode ORDER BY t.created_at DESC) FILTER (WHERE (t.payment_mode IS NOT NULL)))[1] AS payment_mode,
            (array_agg(t.payment_terms_days ORDER BY t.created_at DESC) FILTER (WHERE (t.payment_terms_days IS NOT NULL)))[1] AS payment_terms_days,
            (array_agg(t.warranty ORDER BY t.created_at DESC) FILTER (WHERE (t.warranty IS NOT NULL)))[1] AS warranty,
            (array_agg(t.acceptance_file_upload ORDER BY t.created_at DESC) FILTER (WHERE (t.acceptance_file_upload IS NOT NULL)))[1] AS acceptance_file_upload,
            (array_agg(t.remark ORDER BY t.created_at DESC) FILTER (WHERE (t.remark IS NOT NULL)))[1] AS remark,
            (array_agg(t.order_lost_apology_video ORDER BY t.created_at DESC) FILTER (WHERE (t.order_lost_apology_video IS NOT NULL)))[1] AS order_lost_apology_video,
            (array_agg(t.if_no_reason_status ORDER BY t.created_at DESC) FILTER (WHERE (t.if_no_reason_status IS NOT NULL)))[1] AS if_no_reason_status,
            (array_agg(t.if_no_reason_remark ORDER BY t.created_at DESC) FILTER (WHERE (t.if_no_reason_remark IS NOT NULL)))[1] AS if_no_reason_remark,
            (array_agg(t.transport_mode ORDER BY t.created_at DESC) FILTER (WHERE (t.transport_mode IS NOT NULL)))[1] AS transport_mode,
            (array_agg(t.order_no ORDER BY t.created_at DESC) FILTER (WHERE (t.order_no IS NOT NULL)))[1] AS order_no,
            (array_agg(t.amount_with_tax ORDER BY t.created_at DESC) FILTER (WHERE (t.amount_with_tax IS NOT NULL)))[1] AS amount_with_tax,
            (array_agg(t.destination ORDER BY t.created_at DESC) FILTER (WHERE (t.destination IS NOT NULL)))[1] AS destination,
            (array_agg(t.po_number ORDER BY t.created_at DESC) FILTER (WHERE (t.po_number IS NOT NULL)))[1] AS po_number
           FROM lto_enquiry_tracker_for_leads t
          GROUP BY t.lead_id
        ), items_ranked AS (
         SELECT li.lead_id,
            li.item_name,
            li.quantity,
            row_number() OVER (PARTITION BY li.lead_id ORDER BY li.created_at) AS rn
           FROM lto_lead_items li
        ), items_agg AS (
         SELECT ir.lead_id,
            max(ir.item_name) FILTER (WHERE (ir.rn = 1)) AS item_name_1,
            max(ir.quantity) FILTER (WHERE (ir.rn = 1)) AS quantity_1,
            max(ir.item_name) FILTER (WHERE (ir.rn = 2)) AS item_name_2,
            max(ir.quantity) FILTER (WHERE (ir.rn = 2)) AS quantity_2,
            max(ir.item_name) FILTER (WHERE (ir.rn = 3)) AS item_name_3,
            max(ir.quantity) FILTER (WHERE (ir.rn = 3)) AS quantity_3,
            max(ir.item_name) FILTER (WHERE (ir.rn = 4)) AS item_name_4,
            max(ir.quantity) FILTER (WHERE (ir.rn = 4)) AS quantity_4,
            max(ir.item_name) FILTER (WHERE (ir.rn = 5)) AS item_name_5,
            max(ir.quantity) FILTER (WHERE (ir.rn = 5)) AS quantity_5,
            max(ir.item_name) FILTER (WHERE (ir.rn = 6)) AS item_name_6,
            max(ir.quantity) FILTER (WHERE (ir.rn = 6)) AS quantity_6,
            max(ir.item_name) FILTER (WHERE (ir.rn = 7)) AS item_name_7,
            max(ir.quantity) FILTER (WHERE (ir.rn = 7)) AS quantity_7,
            max(ir.item_name) FILTER (WHERE (ir.rn = 8)) AS item_name_8,
            max(ir.quantity) FILTER (WHERE (ir.rn = 8)) AS quantity_8,
            max(ir.item_name) FILTER (WHERE (ir.rn = 9)) AS item_name_9,
            max(ir.quantity) FILTER (WHERE (ir.rn = 9)) AS quantity_9,
            max(ir.item_name) FILTER (WHERE (ir.rn = 10)) AS item_name_10,
            max(ir.quantity) FILTER (WHERE (ir.rn = 10)) AS quantity_10,
            COALESCE(jsonb_object_agg(ir.item_name, ir.quantity) FILTER (WHERE (ir.rn > 10)), NULL::jsonb) AS overflow_item_qty,
            sum(ir.quantity) AS total_qty
           FROM items_ranked ir
          GROUP BY ir.lead_id
        ), calls_agg AS (
         SELECT c.lead_id,
            (array_agg(c.enquiry_received_date ORDER BY c.created_at DESC) FILTER (WHERE (c.enquiry_received_date IS NOT NULL)))[1] AS enquiry_received_date,
            (array_agg(c.enquiry_for_state ORDER BY c.created_at DESC) FILTER (WHERE (c.enquiry_for_state IS NOT NULL)))[1] AS enquiry_for_state,
            (array_agg(c.enquiry_approach ORDER BY c.created_at DESC) FILTER (WHERE (c.enquiry_approach IS NOT NULL)))[1] AS enquiry_approach,
            (array_agg(array_to_string(c.enquiry_assign_to_person, ', '::text) ORDER BY c.created_at DESC) FILTER (WHERE (cardinality(c.enquiry_assign_to_person) > 0)))[1] AS enquiry_assign_to_person
           FROM lto_call_tracker_for_leads c
          GROUP BY c.lead_id
        )
 SELECT l.created_at AS "timestamp",
    l.lead_no AS "Lead No.",
    l.lead_source AS "Lead Source",
    l.company_name AS "Company Name",
    l.phone_number AS "Phone Number",
    l.person_name AS "Sales Person Name",
    l.location AS "Location",
    l.email_address AS "Email",
    l.address AS "Shipping Address",
    l.lead_receiver_name AS "Enquiry Receiver Name",
    ca.enquiry_assign_to_person AS "Enquiry Assign to Project",
    l.gst_number AS "GST Number",
    (ca.enquiry_received_date)::timestamp without time zone AS "Enquiry Date",
    COALESCE(ca.enquiry_for_state, l.state) AS "Enquiry For State",
    l.nob AS "Project Name",
    l.sales_type AS "Sales Type",
    ca.enquiry_approach AS "Enquiry Approach",
    ia.item_name_1 AS "Item Name 1",
    ia.quantity_1 AS "Quantity 1",
    ia.item_name_2 AS "Item Name 2",
    ia.quantity_2 AS "Quantity 2",
    ia.item_name_3 AS "Item Name 3",
    ia.quantity_3 AS "Quantity 3",
    ia.item_name_4 AS "Item Name 4",
    ia.quantity_4 AS "Quantity 4",
    ia.item_name_5 AS "Item Name 5",
    ia.quantity_5 AS "Quantity 5",
    ia.item_name_6 AS "Item Name 6",
    ia.quantity_6 AS "Quantity 6",
    ia.item_name_7 AS "Item Name 7",
    ia.quantity_7 AS "Quantity 7",
    ia.item_name_8 AS "Item Name 8",
    ia.quantity_8 AS "Quantity 8",
    ia.item_name_9 AS "Item Name 9",
    ia.quantity_9 AS "Quantity 9",
    ia.item_name_10 AS "Item Name 10",
    ia.quantity_10 AS "Quantity 10",
    l.planned_at AS "Planned1",
    ta.latest_created_at AS "Actual1",
    ta.delay AS "Delay1",
    ta.enquiry_status AS "Enquiry Status",
    ta.what_did_customer_say AS "What Did Customer Say",
    ta.current_stage AS "Current Stage",
    ta.send_quotation_no AS "Send Quotation No.",
    ta.quotation_shared_by AS "Quotation Shared By",
    ta.quotation_number AS "Quotation Number",
    ta.quotation_value_without_tax AS "Quotation Value Without Tax",
    ta.quotation_value_with_tax AS "Quotation Value With Tax",
    ta.quotation_upload AS "Quotation Upload",
    ta.quotation_remarks AS "Quotation Remarks",
    ta.quotation_validator_name AS "Quotation Validator Name",
    ta.quotation_send_status AS "Quotation Send Status",
    ta.quotation_validation_remark AS "Quotation Validation Remark",
    ta.send_faq_video AS "Send FAQ Video",
    ta.send_product_video AS "Send Product Video",
    ta.send_offer_video AS "Send Offer Video",
    ta.send_product_catalog AS "Send Product Catalog",
    ta.send_product_image AS "Send Product Image",
    ta.next_call_date AS "Next Call Date",
    ta.next_call_time AS "Next Call Time",
    ta.is_order_received_status AS "Is Order Received? Status",
    ta.acceptance_via AS "Acceptance Via",
    ta.payment_mode AS "Payment Mode",
    ta.payment_terms_days AS "Payment Terms (In Days)",
    ta.warranty AS "Offer",
    ta.acceptance_file_upload AS "Acceptance File Upload",
    ta.remark AS "REMARK",
    ta.order_lost_apology_video AS "Order Lost Apology Video",
    ta.if_no_reason_status AS "If No then get relevant reason Status",
    ta.if_no_reason_remark AS "If No then get relevant reason Remark",
    NULL::text AS "CUSTOMER ORDER HOLD REASON CATEGORY",
    NULL::text AS "HOLDING DATE",
    NULL::text AS "HOLD REMARK",
    ta.transport_mode AS "Transport Mode",
    ta.conveyed_for_registration_form AS "CONVEYED FOR REGISTRATION FORM",
    l.sc_name AS "Sales Cordinator Name",
    ta.calling_days AS "Calling Days",
    ta.order_no AS "Order No.",
    ta.amount_with_tax AS "Amount With Gst",
    (ia.overflow_item_qty)::text AS "Item/Qty",
    COALESCE(ia.total_qty, (0)::bigint) AS "Total qty",
    ta.destination AS "Destination",
    ta.po_number AS "Po Number",
    ta.latest_created_at AS "last update"
   FROM (((lto_leads l
     JOIN tracker_agg ta ON ((ta.lead_id = l.id)))
     LEFT JOIN items_agg ia ON ((ia.lead_id = l.id)))
     LEFT JOIN calls_agg ca ON ((ca.lead_id = l.id)))
  WHERE (lower(ta.last_row_order_received_status) = 'yes'::text);
REVOKE ALL ON public.lead_to_order_sheet_view FROM anon, authenticated;
GRANT SELECT ON public.lead_to_order_sheet_view TO anon, authenticated;
GRANT ALL ON public.lead_to_order_sheet_view TO service_role;

CREATE VIEW public.lto_orders_received_view AS
 SELECT 'enquiry'::text AS source_type,
    latest.enquiry_id AS record_id,
    latest.created_at
   FROM ( SELECT DISTINCT ON (t.enquiry_id) t.enquiry_id,
            t.created_at
           FROM lto_enquiry_tracker t
          WHERE (t.is_order_received_status = 'yes'::text)
          ORDER BY t.enquiry_id, t.created_at DESC) latest
UNION ALL
 SELECT 'lead'::text AS source_type,
    latest.lead_id AS record_id,
    latest.created_at
   FROM ( SELECT DISTINCT ON (t.lead_id) t.lead_id,
            t.created_at
           FROM lto_enquiry_tracker_for_leads t
          WHERE (t.is_order_received_status = 'yes'::text)
          ORDER BY t.lead_id, t.created_at DESC) latest;
GRANT ALL ON public.lto_orders_received_view TO anon, authenticated, service_role;

CREATE VIEW public.lto_quotations_sent_view AS
 SELECT 'enquiry'::text AS source_type,
    latest.enquiry_id AS record_id,
    latest.created_at
   FROM ( SELECT DISTINCT ON (t.enquiry_id) t.enquiry_id,
            t.created_at
           FROM lto_enquiry_tracker t
          WHERE ((t.quotation_number IS NOT NULL) AND (t.quotation_number <> ''::text))
          ORDER BY t.enquiry_id, t.created_at DESC) latest
UNION ALL
 SELECT 'lead'::text AS source_type,
    latest.lead_id AS record_id,
    latest.created_at
   FROM ( SELECT DISTINCT ON (t.lead_id) t.lead_id,
            t.created_at
           FROM lto_enquiry_tracker_for_leads t
          WHERE ((t.quotation_number IS NOT NULL) AND (t.quotation_number <> ''::text))
          ORDER BY t.lead_id, t.created_at DESC) latest;
GRANT ALL ON public.lto_quotations_sent_view TO anon, authenticated, service_role;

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
    FROM lto_quotations_sent_view WHERE (p_sc IS NULL OR record_id IN (SELECT id FROM lto_enquiries WHERE sales_coordinator_name = ANY (p_sc)
                                            UNION ALL SELECT id FROM lto_leads WHERE sc_name = ANY (p_sc)));

  SELECT count(*) FILTER (WHERE (p_cur_start  IS NULL OR created_at >= p_cur_start)  AND (p_cur_end  IS NULL OR created_at < p_cur_end  + 1)),
         count(*) FILTER (WHERE (p_prev_start IS NULL OR created_at >= p_prev_start) AND (p_prev_end IS NULL OR created_at < p_prev_end + 1))
    INTO v_ord_cur, v_ord_prev
    FROM lto_orders_received_view WHERE (p_sc IS NULL OR record_id IN (SELECT id FROM lto_enquiries WHERE sales_coordinator_name = ANY (p_sc)
                                            UNION ALL SELECT id FROM lto_leads WHERE sc_name = ANY (p_sc)));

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
    'quotations', (SELECT count(*) FROM lto_quotations_sent_view WHERE (p_sc IS NULL OR record_id IN (SELECT id FROM lto_enquiries WHERE sales_coordinator_name = ANY (p_sc)
                                            UNION ALL SELECT id FROM lto_leads WHERE sc_name = ANY (p_sc))) AND (p_chart_start IS NULL OR created_at >= p_chart_start)
                      AND (p_chart_end   IS NULL OR created_at <  p_chart_end + 1)),
    'orders', (SELECT count(*) FROM lto_orders_received_view WHERE (p_sc IS NULL OR record_id IN (SELECT id FROM lto_enquiries WHERE sales_coordinator_name = ANY (p_sc)
                                            UNION ALL SELECT id FROM lto_leads WHERE sc_name = ANY (p_sc))) AND (p_chart_start IS NULL OR created_at >= p_chart_start)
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
         AND (p_sc IS NULL OR enquiry_id IN (SELECT id FROM lto_enquiries WHERE sales_coordinator_name = ANY (p_sc)))
    ) o;

  -- ---- pending tasks (3 each) ---------------------------------------
  SELECT jsonb_build_object(
    'followUps', COALESCE((
      SELECT jsonb_agg(to_jsonb(f)) FROM (
        SELECT record_id, display_no, company_name, next_call_date
          FROM call_tracker_pending_view
         WHERE p_sc IS NULL OR assigned_to = ANY (p_sc)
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
             AND (p_sc IS NULL OR e.sales_coordinator_name = ANY (p_sc))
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
             AND (p_sc IS NULL OR e.sales_coordinator_name = ANY (p_sc))
           ORDER BY t.created_at DESC
           LIMIT 3
        ) q), '[]'::jsonb)
  ) INTO v_pending;

  -- ---- recent activities (8 newest per source; the page merges them) -
  SELECT jsonb_build_object(
    'leads', COALESCE((
      SELECT jsonb_agg(to_jsonb(r)) FROM (
        SELECT id, lead_no, company_name, sc_name, created_at FROM lto_leads WHERE p_sc IS NULL OR sc_name = ANY (p_sc) ORDER BY created_at DESC LIMIT 8
      ) r), '[]'::jsonb),
    'followUps', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', r.id, 'lead_id', r.lead_id, 'sc_name', r.sc_name, 'created_at', r.created_at,
                                          'lead', jsonb_build_object('lead_no', r.lead_no, 'company_name', r.company_name)))
        FROM (
          SELECT c.id, c.lead_id, c.sc_name, c.created_at, l.lead_no, l.company_name
            FROM lto_call_tracker_for_leads c
            LEFT JOIN lto_leads l ON l.id = c.lead_id
           WHERE p_sc IS NULL OR c.sc_name = ANY (p_sc)
           ORDER BY c.created_at DESC LIMIT 8
        ) r), '[]'::jsonb),
    'quotations', COALESCE((
      SELECT jsonb_agg(to_jsonb(r)) FROM (
        SELECT id, quotation_no, enquiry_reference_no, prepared_by, created_at FROM lto_make_quotations WHERE quotation_type = 'normal'
           AND (p_sc IS NULL OR enquiry_reference_no IN (SELECT enquiry_no FROM lto_enquiries WHERE sales_coordinator_name = ANY (p_sc)
                                                         UNION ALL SELECT lead_no FROM lto_leads WHERE sc_name = ANY (p_sc)))
         ORDER BY created_at DESC LIMIT 8
      ) r), '[]'::jsonb),
    'orders', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', r.id, 'enquiry_id', r.enquiry_id, 'approved_by', r.approved_by, 'created_at', r.created_at,
                                          'enquiry', jsonb_build_object('enquiry_no', r.enquiry_no, 'company_name', r.company_name)))
        FROM (
          SELECT t.id, t.enquiry_id, t.approved_by, t.created_at, e.enquiry_no, e.company_name
            FROM lto_enquiry_tracker t
            LEFT JOIN lto_enquiries e ON e.id = t.enquiry_id
           WHERE t.is_order_received_status = 'yes'
             AND (p_sc IS NULL OR e.sales_coordinator_name = ANY (p_sc))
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
GRANT EXECUTE ON FUNCTION lto_dashboard_overview(text[],date,date,date,date,date,date,date,date) TO PUBLIC;
GRANT EXECUTE ON FUNCTION lto_dashboard_overview(text[],date,date,date,date,date,date,date,date) TO postgres;
GRANT EXECUTE ON FUNCTION lto_dashboard_overview(text[],date,date,date,date,date,date,date,date) TO anon;
GRANT EXECUTE ON FUNCTION lto_dashboard_overview(text[],date,date,date,date,date,date,date,date) TO authenticated;
GRANT EXECUTE ON FUNCTION lto_dashboard_overview(text[],date,date,date,date,date,date,date,date) TO service_role;
COMMIT;
