-- Staff can read the global defaults for their effective role in the active workspace.
-- Only access managers may read the complete role matrix.
DROP POLICY IF EXISTS app_role_permissions_read ON public.app_role_permissions;

CREATE POLICY app_role_permissions_read ON public.app_role_permissions
  FOR SELECT TO authenticated
  USING (
    role = (SELECT public.workspace_role())
    OR (SELECT public.has_permission('roles.manage'))
  );
