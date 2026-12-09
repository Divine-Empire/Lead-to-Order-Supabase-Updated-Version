-- Item Master list: search by item name / code AND category name.
-- lto_items.search_text (name + code) is shared with the quotation item search, so it is left alone;
-- this view adds the common item's category (the source of truth) to a separate list_search_text.
CREATE OR REPLACE VIEW public.lto_items_list
WITH (security_invoker = true) AS
SELECT i.uuid, i.item_name, i.item_code, i.type, i.rate, i.reseller_rate,
       c.item_category, c.gst_percent,
       upper(i.item_name || ' ' || coalesce(i.item_code, '') || ' ' || coalesce(c.item_category, '')) AS list_search_text
  FROM public.lto_items i
  LEFT JOIN public.lto_item_commons c ON c.uuid = i.common_uuid;

GRANT SELECT ON public.lto_items_list TO anon, authenticated;
