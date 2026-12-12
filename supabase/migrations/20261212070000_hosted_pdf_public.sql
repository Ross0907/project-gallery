-- Hosted PDFs can be listed on the public gallery, but only the ones the owner marks public.
ALTER TABLE public.hosted_pdfs ADD COLUMN IF NOT EXISTS is_public boolean NOT NULL DEFAULT false;

-- Visitors only see public rows; the owner sees all of theirs. (Share links keep working:
-- they point at the storage file, not at this table.)
DROP POLICY IF EXISTS "Anyone can view hosted pdfs" ON public.hosted_pdfs;
DROP POLICY IF EXISTS "Public can view public hosted pdfs" ON public.hosted_pdfs;
DROP POLICY IF EXISTS "Users can view own hosted pdfs" ON public.hosted_pdfs;
DROP POLICY IF EXISTS "Users can update own hosted pdfs" ON public.hosted_pdfs;

CREATE POLICY "Public can view public hosted pdfs"
  ON public.hosted_pdfs FOR SELECT
  USING (is_public);

CREATE POLICY "Users can view own hosted pdfs"
  ON public.hosted_pdfs FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

-- Owner can rename a PDF and switch it public/private
CREATE POLICY "Users can update own hosted pdfs"
  ON public.hosted_pdfs FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
