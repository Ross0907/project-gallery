-- Tile sizes up to 5 columns in half steps.
ALTER TABLE public.gallery_items DROP CONSTRAINT IF EXISTS gallery_items_span_check;
ALTER TABLE public.gallery_items ADD CONSTRAINT gallery_items_span_check CHECK (span >= 1 AND span <= 5 AND span * 2 = round(span * 2));
