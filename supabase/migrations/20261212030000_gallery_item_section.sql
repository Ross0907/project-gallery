-- Project section heading; consecutive items with the same section are laid out as one titled block.
ALTER TABLE public.gallery_items ADD COLUMN IF NOT EXISTS section text;
