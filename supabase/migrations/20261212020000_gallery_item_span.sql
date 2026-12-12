-- Large tiles: 2 = spans two columns (masonry/grid) or gets its own row (justified).
ALTER TABLE public.gallery_items ADD COLUMN IF NOT EXISTS span smallint NOT NULL DEFAULT 1 CHECK (span IN (1, 2));
