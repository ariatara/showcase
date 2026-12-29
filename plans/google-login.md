# Plan: Continue with Google

## Goal and confirmed scope

Add a Reddit-style **Continue with Google** button alongside the site's existing email/password option. Clicking it opens Google's account chooser; the site never asks for Gmail credentials or mailbox access.

- New users can sign up as **Non-members**. Google sign-up does not confer membership, volunteer, or administrator access or bypass existing approval processes. Google-only users never create or need a site password; they always use **Continue with Google**. Signup confirms their Google-provided name and account agreement only—no password fields.
- Existing users must link Google from Account Settings while signed in with their existing password. Do not silently link, merge, or duplicate accounts by matching email.
- Administrator accounts continue to use password login. Apply that restriction against current database roles on every Google link and sign-in, even if an account linked Google before receiving the Administrator role.
- No Google One Tap, Gmail API scopes, additional providers, or changes to how membership is approved.

## Current code and design choice

Password login is handled by `backend/Controllers/UserAccess.js` through `backend/Routes/UserRoutes.js`. It loads roles from MySQL, issues the site's `loginToken` cookie, and returns metadata used by `frontend/src/Components/UserAccess/AccountLogin.jsx` to populate `loginSession` and navigate. The navbar and commerce also use the existing cookie contract. Account signup creates an `accounts` row and a Non-member role. `accounts.account_password` is currently NOT NULL, and password reset has its own controller in `backend/Controllers/AccountAccess.js`. Account links belong in `frontend/src/Components/AccountAccess/AccountDashboard.jsx`, not the Administrator Dashboard.

Use Google's official [Google Identity Services button](https://developers.google.com/identity/gsi/web/guides/display-button) with its JavaScript credential callback and verify the returned ID token on Express using Google's [Node authentication library](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token). This is authentication only: no Google API access token, refresh token, client secret, or OAuth redirect URI is required for this popup/callback design. The browser POSTs the credential to the site API; it never becomes the site's session token.

Three orders considered (dependency clarity / testability / risk mitigation / size fit / pattern fit, weighted 25/25/20/15/15):
- Storage-first: 0.90 / 0.90 / 0.70 / 0.90 / 0.95 = 0.87. Good fit, but browser/provider feasibility is checked late.
- UI-first: 0.75 / 0.80 / 0.60 / 0.90 / 0.80 = 0.76. Useful for UX, but mocks defer account-collision and session risks.
- Contract and risk first: 0.95 / 0.95 / 0.95 / 0.85 / 0.90 = 0.93. Verify provider/browser integration early, then implement identity and account invariants before exposing the user flows.

## Implementation stages

### SF-001 — Configuration and provider boundary (medium risk, moderate)

Create an env-backed Google auth configuration module and provider verifier/challenge module with unit tests; add `google-auth-library` in the backend manifest and update the lockfile. Establish shared contracts and prove the popup works in a test environment, without issuing app sessions from incomplete handlers.

1. In [Google Auth Platform](https://console.cloud.google.com/auth/overview), configure branding, support/contact email, homepage and privacy policy; select an **External** audience for public accounts and add test users while in Testing. Create a **Web application** OAuth client and register the exact frontend **Authorized JavaScript origins**, including actual local scheme/host/port and production HTTPS. Use separate non-production and production clients. Match frontend and API hostnames in local development so credentialed requests and cookies work. Document GIS CSP/COOP requirements if applicable.
2. Keep the feature off unless explicitly enabled and configured; expose only the public client ID to the browser. Restrict credentialed calls to configured frontend origins; do not broaden production CORS. Document configuration in `README.md`.
3. Issue a short-lived, single-use nonce, tied to the initiating browser via an HttpOnly correlation cookie and server-side expiry/consumption. Bind each challenge to its purpose (sign-in or link) and bind linking to the authenticated session and account. Require the exact allowed browser Origin on POSTs, reject oversized requests, and rate-limit challenge/credential endpoints. Use a shared challenge store if deployed across instances.
4. Verify signature, issuer, audience and expiry via the library and match the nonce before consuming it atomically. Use validated Google `sub` as the provider identity, not email; never log tokens. For signup, require a verified address Google is authoritative for (Gmail or verified Google Workspace). Other Google accounts can use existing password signup. Test missing, expired, wrong-audience, wrong-purpose, reused and wrong-browser challenges and provider errors.

### SF-002 — Identity storage and account/session operations (high risk, moderate)

Add the next datastore migration (033 if still available) and matching `datastore/Schema/BackendSchema.mysql.sql` changes. Add a dedicated identity store with focused MySQL integration tests. Extract a shared local session response helper from `backend/Controllers/UserAccess.js`; update `backend/Controllers/AccountAccess.js` for passwordless accounts.

- Store the Google subject separately from `accounts` using the stable numeric account ID FK and uniqueness constraints on both the Google subject and each account's Google link. Mirror existing email uniqueness semantics; never rewrite account email based on a later Google profile change or collapse Gmail aliases. Use parameterized queries.
- Resolve a returning linked subject to its account, reload local DB roles, enforce the admin exclusion, and issue the same local cookie/session metadata as password login. Do not use Google claims as app roles.
- For an unlinked subject, stop if the verified email matches an existing account; tell the user to sign in and link from settings. If the email is new, show a registration confirmation with first and last name prefilled from Google and editable, plus the existing account agreement. Do not show or request a site password. Use a short-lived, one-time, browser-bound signup intent; recheck conflicts on submit. Create account, Non-member role, and link together in one transaction. Duplicate races or failed inserts leave no partial account or role.
- Represent Google-only accounts with a nullable password hash, not a generated/default password. Password login handles a null hash without a bcrypt error and responds with the generic sign-in failure, optionally suggesting **Continue with Google**. Preserve password resets for password accounts; do not let the existing unauthenticated reset path enroll passwords on Google-only accounts. Do not add a set-password path for Google-only users in this feature. Deferred unlinking avoids leaving Google-only users with no sign-in method.
- Tests: fresh/migrated schema parity for touched tables, existing password login/reset, Google-only password/reset behavior, duplicate subject/email races, rollback, account ownership continuity, and no administrator Google session after a role change.

### SF-003 — Route wiring and browser flows (high risk, moderate)

Wire new handlers through `backend/Routes/UserRoutes.js` and `backend/Routes/AccountRoutes.js`. Update `frontend/src/Components/UserAccess/AccountLogin.jsx`, `frontend/src/Components/AccountAccess/AccountDashboard.jsx`, and `frontend/src/App.jsx` as needed for a linked-sign-in settings view. Add targeted handler and Playwright coverage.

- Public: POST `/user/google/challenge`, `/user/google/sign-in`, and `/user/google/sign-up`. Return existing local login response metadata on success; a confirmed signup intent is needed for account creation. Handle cancellation, blocked/unavailable provider, retryable failures, and explicit link-required outcomes without losing password login. Never put credentials or signup intents in URLs.
- Authenticated: GET `/account/google` for link status; POST `/account/google/challenge` and `/account/google/link` for linking. Require the current account's password reauthentication before issuing a link challenge. Use the account ID from the authenticated session, never URL/body email as authority. Require a verified Google email matching the local account for initial linking, and reject identities linked elsewhere. Apply session-bound CSRF checks and origin validation; repeat authorization/current-role checks when finalizing.
- Reuse the existing login success and safe `localReturn` handling for Google, including dashboard/cart/checkout continuity and cookie identity updates. Avoid changing the cookie contract in this feature: the navbar and commerce currently depend on it. Keep logout and role guards working with both login methods.
- Browser tests: Google new-user confirmation, returning user, collision directing users to settings, link-then-login with the same account, disabled/missing Google UI config, cancellation/failure, password regression, checkout return, and logout. Mock provider responses in CI; complete a real Google test-account smoke test in staging.

## Rollout and acceptance

Dependency order: SF-001 → SF-002 → SF-003. Deploy the migration and backend before enabling the button. Verify local and staging origins, real popup, signup and linking, role restrictions, cart continuity, and no credential logging. Run scoped backend unit/MySQL integration and frontend browser suites, lint, and production build. Configure Google production publishing/branding as required, then enable the feature. Keep the password flow visible for everyone who already has a password. If rollout must pause after users sign up, turn off **new Google registration** first while keeping linked Google sign-in available; a full provider shutdown strands Google-only accounts until restored. Document this difference before launch.

Key release blockers: no email-only linking, no duplicate/partially registered accounts, no administrator session via Google, no unsafe redirect or replay, and no production enablement before OAuth config and DB migration pass staging verification. No application changes have been made by this plan.
