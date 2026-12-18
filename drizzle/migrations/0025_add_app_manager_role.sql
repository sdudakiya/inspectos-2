-- Add platform-wide application manager role in its own autocommit transaction
-- so subsequent migrations can reference the new enum value safely.
ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'app_manager';
