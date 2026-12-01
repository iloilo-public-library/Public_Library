-- Enable Row Level Security on public.fine_payments (default-deny for anon/authenticated)
ALTER TABLE IF EXISTS public.fine_payments ENABLE ROW LEVEL SECURITY;
