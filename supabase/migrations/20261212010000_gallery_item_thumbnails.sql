-- Small WebP thumbnail per image (stored under gallery-images/thumbs/).
-- Tiles load the thumbnail; the viewer loads the original.
ALTER TABLE public.gallery_items ADD COLUMN IF NOT EXISTS thumb_url text;
