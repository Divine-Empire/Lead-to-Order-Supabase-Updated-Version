-- Item Master bulk "Update details": one image shared by many items. It goes to its own bucket so that
-- replacing/removing the image on a single item (which deletes files in lto-items-master) never deletes a
-- file other items still point to. The client compresses before upload; 2 MB cap enforced here as well.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('lto-items-bulk', 'lto-items-bulk', true, 2097152, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "lto_items_bulk_select" ON storage.objects;
DROP POLICY IF EXISTS "lto_items_bulk_insert" ON storage.objects;
CREATE POLICY "lto_items_bulk_select" ON storage.objects FOR SELECT TO anon, authenticated
  USING (bucket_id = 'lto-items-bulk');
CREATE POLICY "lto_items_bulk_insert" ON storage.objects FOR INSERT TO anon, authenticated
  WITH CHECK (bucket_id = 'lto-items-bulk');
