-- Wave 5: Record explicit RA 10173 Data Privacy Act consent timestamp on user signup.
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS consent_granted_at TIMESTAMPTZ;
