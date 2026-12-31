-- Apply and commit separately before using the enum value in 0030.
ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'quality_analyst';
