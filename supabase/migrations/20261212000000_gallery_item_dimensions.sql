-- Store each image's pixel size so the gallery can lay out justified rows
-- before images load (no layout jumping). Optional: the app works without it,
-- and the admin page backfills existing rows automatically once it exists.
ALTER TABLE public.gallery_items ADD COLUMN IF NOT EXISTS width integer;
ALTER TABLE public.gallery_items ADD COLUMN IF NOT EXISTS height integer;
