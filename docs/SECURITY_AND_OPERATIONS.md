# Security & Operations Runbook — ZetaAssist Admin Panel

This document outlines the security architecture, credential management procedures, and operational runbook for maintaining the ZetaAssist Admin Panel in staging and production.

---

## 1. Authentication & Password Storage

- **Separate Admin Identity Store:** Administrative credentials reside exclusively in `public.admin_users`, isolated from customer records in `public.customers`.
- **Password Verification (`lib/auth/crypto.ts`):**
  - Passwords created or updated through the Admin Panel are hashed with Node.js `crypto.scryptSync` (16-byte random salt, 64-byte derived key) and verified via `crypto.timingSafeEqual`.
  - `ADMIN_SUPER_PASSWORD_HASH` from server environment secrets supports `bcrypt` (`$2a$`/`$2b$`/`$2y$` via `bcryptjs`), native `scrypt` (`salt:derivedKeyHex`), and `SHA-256`/`SHA-512` hex digests. If an operator configures a plain server-only secret during initial setup, it is immediately converted to an in-memory salted `scrypt` hash and never persisted as plaintext.
- **Rate Limiting:** Failed login attempts are tracked per `<clientIp>:<email>` key against `settings.maxLoginAttempts` (default `5`) within `settings.rateLimitWindowMinutes` (default `15`). Exceeding the limit returns HTTP `429`.
- **Generic Login Failure Messages:** Wrong email and wrong password both return `"Invalid email address or password."` (`401`) to avoid account enumeration. Inactive accounts are rejected with `403`.

---

## 2. Session Management & CSRF Defense

- **Opaque Signed Session Tokens:** Each login generates a 32-byte random token (`crypto.randomBytes(32)`). Only the HMAC-SHA256 digest (keyed with `SESSION_SECRET`) is persisted in `public.admin_sessions`.
- **Token Transport:**
  - Browser JS holds the Bearer token in memory (`lib/api-client.ts`) and **never** writes tokens to `localStorage` or `sessionStorage`.
  - Server also sets an `HttpOnly` cookie (`zeta_admin_session`) with `Secure; SameSite=None; Partitioned` over HTTPS so embedded/preview frames and browser reloads work cleanly.
  - Cookie-authenticated mutating requests (`POST`, `PUT`, `PATCH`, `DELETE`) require either `X-Requested-With: ZetaAssist-Admin` or a same-host `Origin` header.
- **Immediate Session Revocation:** Changing an admin's password or setting an admin's status to `INACTIVE` immediately revokes all active rows in `public.admin_sessions` for that admin.

---

## 3. Rotating the Super Admin Password or Session Secret

### Rotating Initial Super Admin Credentials
1. Generate a fresh `scrypt` or `bcrypt` hash offline:
   ```bash
   node -e 'const c=require("crypto"),s=c.randomBytes(16).toString("hex");console.log(`${s}:${c.scryptSync(process.argv[1],s,64).toString("hex")}`)' 'NewStrongPassword!'
   ```
2. Update `ADMIN_SUPER_EMAIL` and `ADMIN_SUPER_PASSWORD_HASH` in your deployment secret manager.
3. Restart the Next.js server. On the next request, `syncEnvSuperAdmin()` automatically updates `adm_super` in `public.admin_users`.

### Rotating `SESSION_SECRET`
1. Generate a new 32-byte hex secret:
   ```bash
   node -e 'console.log(require("crypto").randomBytes(32).toString("hex"))'
   ```
2. Update `SESSION_SECRET` in your secret manager and restart the server.
3. All existing admin sessions are automatically invalidated; administrators will sign in fresh.

---

## 4. Audit Logging & Compliance

- Every administrative login, logout, and state-changing operation writes an append-only row to `public.admin_audit_logs` via `recordAuditLog()` (`lib/services/audit.ts`).
- **Automatic Credential Redaction:** Sensitive keys (`password`, `newPassword`, `passwordHash`, `token`, `tokenHash`, `sessionSecret`, `secret`) are recursively replaced with `"[REDACTED]"` before persistence.
- **Immutability:** The Audit Logs API (`/api/v1/admin/audit-logs`) exposes `GET` only. No update or delete endpoint exists.

---

## 5. Production Pre-Deployment Checklist

- [ ] `DATABASE_URL` points to the target PostgreSQL database with least-privilege credentials (read/write on `public.*` and `public.admin_*`; no superuser required once `admin_*` tables exist).
- [ ] `ADMIN_SUPER_EMAIL` and `ADMIN_SUPER_PASSWORD_HASH` (bcrypt or scrypt hash) are configured in server secrets.
- [ ] `SESSION_SECRET` is configured as a fixed 32+ character server secret (so sessions survive container restarts).
- [ ] `npm run build` and `npm run lint` pass with 0 errors.
- [ ] `GET /api/v1/admin/auth/status` returns `envConfigured: true` and `bootstrapRequired: false`.
- [ ] Test login with both a `SUPER_ADMIN` account and an `OPERATIONS_MANAGER` account to confirm `/api/v1/admin/users` returns `403` for Operations Manager.
- [ ] Confirm no `.env`, `.env.local`, or credential dumps are tracked by Git (`git status`).
