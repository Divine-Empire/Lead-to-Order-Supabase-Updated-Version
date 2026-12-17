-- 74: next quotation number computed in the DB (one tiny request) instead of the
-- browser paging through every number of the year. Same rule as the old JS:
-- highest serial (4th "-" part) among "<prefix>-%" numbers, plus one, 3-digit padded.
CREATE OR REPLACE FUNCTION public.lto_next_quotation_no(p_year_prefix text)
RETURNS text
LANGUAGE sql STABLE
SET search_path TO 'public'
AS $$
  SELECT p_year_prefix || '-' || lpad((coalesce(max(
           nullif(substring(split_part(quotation_no, '-', 4) from '^\d+'), '')::int
         ), 0) + 1)::text, 3, '0')
    FROM public.lto_make_quotations
   WHERE quotation_no LIKE p_year_prefix || '-%';
$$;
GRANT EXECUTE ON FUNCTION public.lto_next_quotation_no(text) TO anon, authenticated;
