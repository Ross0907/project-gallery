-- Allow extra-large tiles (span 3).
ALTER TABLE public.gallery_items DROP CONSTRAINT IF EXISTS gallery_items_span_check;
ALTER TABLE public.gallery_items ADD CONSTRAINT gallery_items_span_check CHECK (span IN (1, 2, 3));
