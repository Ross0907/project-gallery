-- Half-column tile sizes: 1, 1.5, 2, 2.5, 3.
ALTER TABLE public.gallery_items DROP CONSTRAINT IF EXISTS gallery_items_span_check;
ALTER TABLE public.gallery_items ALTER COLUMN span TYPE numeric(2,1) USING span::numeric(2,1);
ALTER TABLE public.gallery_items ADD CONSTRAINT gallery_items_span_check CHECK (span IN (1, 1.5, 2, 2.5, 3));
