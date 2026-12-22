-- AlterTable
ALTER TABLE "workspace_invitations" ADD COLUMN     "scoped_client_label" VARCHAR(160);

-- AlterTable
ALTER TABLE "workspace_memberships" ADD COLUMN     "scoped_client_label" VARCHAR(160);

-- Upgrade projects RLS policy to also enforce Agency Client brand isolation when app.scoped_client_label is set
DROP POLICY IF EXISTS "projects_workspace_isolation" ON "projects";
CREATE POLICY "projects_workspace_isolation" ON "projects"
  AS PERMISSIVE FOR ALL TO zunowave_app
  USING (
    "workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid
    AND (
      NULLIF(current_setting('app.scoped_client_label', true), '') IS NULL
      OR "client_label" = NULLIF(current_setting('app.scoped_client_label', true), '')
    )
  )
  WITH CHECK (
    "workspace_id" = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid
    AND (
      NULLIF(current_setting('app.scoped_client_label', true), '') IS NULL
      OR "client_label" = NULLIF(current_setting('app.scoped_client_label', true), '')
    )
  );

-- Enforce AuditLog immutability for application runtime role: append-only (INSERT + SELECT only)
REVOKE UPDATE, DELETE ON TABLE "audit_logs" FROM zunowave_app;
GRANT SELECT, INSERT ON TABLE "audit_logs" TO zunowave_app;
