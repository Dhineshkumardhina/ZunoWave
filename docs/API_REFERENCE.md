# ZunoWave Backend API Reference (Phase 2E)

Base URL: `/api/v1` (Better Auth mounted at `/api/auth/*`, health check at `/api/health`).

## Conventions
- **Authentication:** Better Auth `HttpOnly`, `SameSite=Lax` cookie (`credentials: 'include'`). Unauthenticated calls return `401`.
- **Workspace Authorization:** Every `/api/v1/workspaces/:workspaceId/*` route verifies `ACTIVE` PostgreSQL membership and centralized RBAC permissions, then runs queries inside `withTenantDb` (PostgreSQL RLS under `zunowave_app`).
- **Request IDs:** Every response includes `X-Request-Id`.
- **Error Format:** `{ "error": "Human-readable message", "code": "ERROR_CODE", "requestId": "..." }`.
- **Pagination:** List endpoints accept `?limit=25&offset=0` (max `100`) and return `pagination: { total, limit, offset, hasMore }`.
- **Rate Limiting:** Auth endpoints (`20 req / 15m`), General `/api/v1/*` (`300 req / 1m`), Workspace AI endpoints (`30 req / 1m` + daily workspace quota).

## Modular Endpoints

### 1. Health & Authentication
- `GET /api/health` — Database connectivity (`SELECT 1`) + AI provider configuration flag.
- `ALL /api/auth/*` — Better Auth (`sign-up/email`, `sign-in/email`, `sign-out`, `get-session`, `verify-email`, `request-password-reset`, `reset-password`).
- `GET /api/v1/auth/me` — Current authenticated user & session metadata.
- `GET /api/v1/auth/sessions` — Active sessions for current user.
- `POST /api/v1/auth/sessions/:sessionId/revoke` — Revoke specific session.
- `POST /api/v1/auth/sessions/revoke-others` — Revoke all other sessions.

### 2. Workspaces & Memberships
- `GET /api/v1/workspaces` — List workspaces for authenticated user.
- `POST /api/v1/workspaces` — Create `PERSONAL`, `BUSINESS`, or `AGENCY` workspace.
- `POST /api/v1/workspaces/:workspaceId/switch` — Switch active workspace on session.
- `GET /api/v1/workspaces/:workspaceId/members` — (`members:read`) List workspace members.
- `POST /api/v1/workspaces/:workspaceId/invitations` — (`members:invite`) Issue workspace invitation.
- `POST /api/v1/workspaces/invitations/accept` — Accept invitation token (email & expiry verified).
- `PATCH /api/v1/workspaces/:workspaceId/members/:memberId/role` — (`members:update_role`) Update role.
- `DELETE /api/v1/workspaces/:workspaceId/members/:memberId` — (`members:remove`) Remove member immediately.
- `POST /api/v1/workspaces/:workspaceId/transfer-ownership` — (`workspace:transfer_ownership`) Owner-only transfer with slug confirmation.
- `GET /api/v1/workspaces/:workspaceId/audit-logs` — (`audit:read`) Read-only immutable audit log.

### 3. Projects
- `GET /api/v1/workspaces/:workspaceId/projects?status=&search=&limit=&offset=` — (`projects:read`) Paginated, filterable, client-RLS-scoped.
- `POST /api/v1/workspaces/:workspaceId/projects` — (`projects:create`) Create project + audit log.
- `GET /api/v1/workspaces/:workspaceId/projects/:projectId` — (`projects:read`) Get project (404 on cross-tenant/other-client ID).
- `PATCH /api/v1/workspaces/:workspaceId/projects/:projectId` — (`projects:update`) Update project + audit log.
- `DELETE /api/v1/workspaces/:workspaceId/projects/:projectId` — (`projects:delete`) Soft-delete project + audit log.

### 4. Research, Strategy, Scripts, Assets & Approvals
- `GET/POST /api/v1/workspaces/:workspaceId/research/findings` & `PATCH /:findingId` & `POST /:findingId/convert-to-strategy`
- `GET/POST /api/v1/workspaces/:workspaceId/strategy/slots` & `PATCH/DELETE /:slotId`
- `GET/POST /api/v1/workspaces/:workspaceId/projects/:projectId/scripts/scenes` & `PATCH/DELETE /:sceneId`
- `GET/POST /api/v1/workspaces/:workspaceId/assets?category=&limit=&offset=` & `DELETE /:assetId` (metadata foundation; S3 binary uploads in Phase 5)
- `GET /api/v1/workspaces/:workspaceId/projects/:projectId/approvals`, `POST /comments` (`review:comment`), `POST /decision` (`approvals:signoff` + audit log)

### 5. AI Provider Foundation
- `GET /api/v1/workspaces/:workspaceId/ai/usage` — (`workspace:read`) Workspace daily AI usage & quota.
- `POST /api/v1/workspaces/:workspaceId/ai/research` — (`ai:run`) Validated Gemini research (`discover` | `chat`) with timeout & usage metering.
- `POST /api/v1/workspaces/:workspaceId/ai/script` — (`ai:run`) Validated Gemini script revision with timeout & usage metering.
