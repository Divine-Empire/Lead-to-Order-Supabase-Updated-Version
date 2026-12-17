-- 74: next quotation number computed in the DB (one tiny request) instead of the
-- browser paging through every number of the year. Same rule as the old JS:
-- highest serial (4th "-" part) among "<prefix>-%" numbers, plus one, padded to
-- at least 3 digits (lpad() alone would cut a 4-digit serial to 3).
CREATE OR REPLACE FUNCTION public.lto_next_quotation_no(p_year_prefix text)
RETURNS text
LANGUAGE sql STABLE
SET search_path TO 'public'
AS $$
  SELECT p_year_prefix || '-' || CASE WHEN n < 100 THEN lpad(n::text, 3, '0') ELSE n::text END
    FROM (SELECT coalesce(max(nullif(substring(split_part(quotation_no, '-', 4) from '^\d+'), '')::int), 0) + 1 AS n
            FROM public.lto_make_quotations
           WHERE quotation_no LIKE p_year_prefix || '-%') t;
$$;
GRANT EXECUTE ON FUNCTION public.lto_next_quotation_no(text) TO anon, authenticated;
