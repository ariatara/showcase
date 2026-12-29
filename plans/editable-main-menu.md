# Implementation Plan: Editable Main Menu

## Goal and scope

Make the public site's existing main menu editable from the Administrator Dashboard. Add an **Edit Main Menu** page with an ordered card for each top-level menu item and a final `+` card. Each top-level card contains editable submenu entries that can link to published CMS pages. Keep the menu hierarchy to one submenu level.

The public menu will be rendered from persisted configuration rather than hard-coded JSX. The logo, authentication controls, cart, and other navigation behavior remain unchanged.

## Codebase findings

- The public menu is hard-coded in `frontend/src/Components/UserAccess/NavigationBar.jsx`; there is no menu configuration store or API.
- Current top-level menu items, in order:
  1. Charter
  2. Membership
  3. Events
  4. Youth of Uttoron (YOU)
  5. Resources
  6. Fund Raising
  7. About Us
- Existing submenu labels are also hard-coded, and all their `href` values are `#` placeholders:
  - Membership: Membership Benefits; Become A Member; Membership Agreement; Membership FAQ.
  - Events: Event Calendar; Summer Picnic; Event FAQ.
  - Youth of Uttoron (YOU): Event Calendar; Bangla School; Submit Program Ideas; YOU FAQ.
  - Resources: New To Seattle; Publications; Cultural Program Policy; Communication FAQ.
  - Fund Raising: Sponsor Events; Donate to Uttoron.
  - About Us: Contact Us; Organization; Constitution; By-Laws; Amendments; Past Executive Committees.
  - Charter currently has no submenu items. Decorative divider lines are not menu items.
- CMS pages live in the MySQL `pages` table, have a `published` flag and unique URL, and are publicly routed at `/pages/:page_url`. Admin page data is available through `/auth/pages`; that endpoint includes unpublished records, so the editor must offer published pages only and the server must validate selected targets.
- `App.jsx` nests Admin pages under `/adminDashboard`; `AdminDashboard.jsx` renders the left menu. Backend authorization uses `AuthenticateToken` and `AuthorizeRoles(ROLES.ADMINISTRATOR)`.
- Fresh database schema is maintained in `datastore/Schema/BackendSchema.mysql.sql`; additive changes for existing databases belong in the next unused sequential `datastore/Migrations` SQL migration.
- Research binding: extend the existing `NavigationBar`, CMS page lookup, Admin routing, and MySQL migration patterns; do not create an unrelated navigation framework.

## Confirmed decisions

- Seed all seven current top-level items in their current order and preserve the existing submenu labels.
- Seed existing submenu entries without a page target because their current links are all placeholders.
- Submenu targets are published CMS pages only; no arbitrary URLs or external links.
- Top-level cards support rename, add, reorder, and delete. Use explicit up/down controls rather than introducing a drag-and-drop dependency.
- Submenu entries support add, edit label, select/replace a page target, reorder, and delete. Keep exactly one submenu level.
- The trailing `+` card is an editor-only control and always remains last; activating it inserts a new editable top-level card immediately before it.
- Unassigned submenu entries remain visible as non-link text in the public menu. If a linked page is later unpublished or deleted, retain its menu label but do not expose a broken link; the Admin editor should identify that target as unavailable for reassignment.

## Design and contracts

### Persistence

Use normalized relational storage so page references are validated and deletion/unpublication cannot leave a public dead link:

- Singleton menu state row with a monotonically increasing version.
- Top-level menu rows with title and sort order.
- Child menu-link rows with parent ID, display label, optional CMS page ID, and sort order. The schema directly models one child level rather than allowing arbitrary recursion.
- Use a nullable page foreign key with `ON DELETE SET NULL`, preserving a submenu label if its page is deleted.
- Seed the current menu only when no menu rows exist; reapplying a migration must never overwrite administrator edits.
- Save the full menu tree transactionally and use the state version for optimistic concurrency. A stale save returns `409 Conflict` without partial writes.

### API contract

- `GET /auth/mainMenu`: administrator-only; returns the ordered editable menu, page-target state, and version.
- `PUT /auth/mainMenu`: administrator-only; accepts `{ version, items }`, validates the complete tree and page targets, and atomically saves it. Returns the new version.
- `GET /user/mainMenu`: public; returns ordered menu labels and only active links to currently published CMS pages. Unassigned/unpublished targets have no public URL.
- Keep the repository's `{ Status, Result, Error }` response envelope. Reject invalid titles, invalid page IDs, duplicate/invalid ordering data, overlong fields, and malformed/deeply nested payloads explicitly.
- Resolve public links from the stored page ID to the page's current URL; do not accept raw URLs from the browser.

### UI behavior

- Add an Admin Dashboard route and left-menu item named **Edit Main Menu**.
- Load editable menu data and the published CMS page choices. Use a single explicit **Save** operation for the full menu, with visible loading/error feedback and stale-version handling.
- Each card edits its top-level title and its one-level submenu rows. Keep `+` last at all times. Provide clear controls to add/remove submenu rows, move menu cards/rows up or down, and confirm destructive top-level deletion.
- Render the public menu from `/user/mainMenu` using the existing Bootstrap navigation styling and responsive collapse behavior. A parent with children opens a dropdown; unassigned child labels are plain text. Preserve the existing brand, cart, identity, logout, and mobile-menu interactions.
- If menu configuration cannot be loaded publicly, keep unrelated navigation controls usable and show no misleading hard-coded menu fallback.

## Candidate decomposition and choice

| Candidate | Approach | Dependency clarity | Testability | Risk mitigation | Context fit | Pattern alignment | Weighted score |
|---|---|---:|---:|---:|---:|---:|---:|
| A — Bottom-up | Storage/seed → API → Admin editor and public renderer | 0.90 | 0.85 | 0.80 | 0.85 | 0.90 | **0.85** |
| B — Top-down | Build editor/nav against mocks, then API and schema | 0.70 | 0.80 | 0.65 | 0.80 | 0.65 | 0.72 |
| C — Risk-first | Prototype global navbar data loading, then persistence and editor | 0.75 | 0.70 | 0.90 | 0.75 | 0.70 | 0.76 |

Choose **A, bottom-up**: the menu needs durable hierarchy, page references, ordering, and safe transactional saves; stabilizing that contract first lets the editor and public renderer integrate independently. Candidate B risks UI/data contract drift; C surfaces the global-navbar risk, but the existing public page and Admin API patterns are sufficiently clear to handle it with focused integration tests.

## Implementation sequence

### SF-001 — Menu schema, seed, and store

**Files**
- Modify `datastore/Schema/BackendSchema.mysql.sql`.
- Create `datastore/Migrations/<next>_editable_main_menu.mysql.sql`.
- Create `backend/Utilities/MainMenuStore.js` and focused validation/store tests.

**Acceptance criteria**
- Fresh installs and existing installations have the same menu schema.
- Migration is idempotent and seeds the seven current parents and all current child labels once, retaining their current order and leaving page targets unset.
- Store returns a deterministic ordered tree and saves it atomically.
- A stale version returns a conflict; injected failures roll back all changes.
- Store rejects malformed hierarchy, empty/overlong labels, invalid page references, and unbounded request payloads.

### SF-002 — Administrator and public menu APIs

**Files**
- Create `backend/Controllers/MainMenuAccess.js`.
- Modify `backend/Routes/AdminRoutes.js` and `backend/Routes/UserRoutes.js`.
- Add focused route/controller tests and an integration test covering migration-backed persistence and authorization.

**Acceptance criteria**
- Admin GET/PUT require an authenticated Administrator; non-admin and anonymous callers are rejected.
- Public GET returns the stored menu in stable order without exposing unpublished page links.
- PUT accepts only published CMS page targets, preserves unassigned labels, and returns a conflict for a stale version.
- Failed/invalid saves do not partially change the menu.

### SF-003 — Admin Main Menu editor

**Files**
- Create `frontend/src/Components/AdminAccess/EditMainMenu.jsx`.
- Modify `frontend/src/App.jsx` and `frontend/src/Components/AdminAccess/AdminDashboard.jsx`.
- Add `frontend/Tests/EditMainMenu.spec.js`.

**Acceptance criteria**
- Admin left menu and route expose **Edit Main Menu**.
- Existing seeded top-level and submenu labels load for editing.
- The `+` card always renders last; clicking it adds a top-level card immediately before it.
- Administrators can rename, reorder, and delete top-level cards; add, edit, reorder, and remove child entries; and select only published CMS pages.
- Save persists the complete ordered menu. Invalid entries, failed saves, and stale versions are shown explicitly; unsaved changes are not silently reported as saved.
- The UI prevents creating deeper nesting.

### SF-004 — Dynamic public main menu

**Files**
- Modify `frontend/src/Components/UserAccess/NavigationBar.jsx`.
- Add or extend `frontend/Tests/NavigationBarMenu.spec.js` (or the existing navigation browser-test file).

**Acceptance criteria**
- Current menu structure renders from the public menu API in persisted order.
- Assigned published pages navigate to their current `/pages/:page_url`; unassigned or no-longer-published targets render without a broken link.
- Existing navbar styling, responsive dropdown behavior, brand, cart, identity, logout, and collapse-on-navigation remain intact.
- API failure does not hide or break the unrelated navigation controls and does not silently revert to a success-shaped hard-coded menu.

### Dependency graph

```text
SF-001 → SF-002 → ┬→ SF-003
                  └→ SF-004
```

SF-003 and SF-004 can proceed in parallel after the API contract is stable. Their UI ownership is separate (`App.jsx`/`AdminDashboard.jsx` versus `NavigationBar.jsx`).

## Risks and mitigations

1. **Rerunning the migration overwrites live edits.** Seed only when the configuration is empty; migration reruns must be harmless.
2. **Concurrent admins overwrite each other's changes.** Version the menu and reject stale saves with `409`; save within one database transaction.
3. **Deleted or unpublished pages leave dead menu links.** Use a nullable FK with `ON DELETE SET NULL`, validate published targets on save, and resolve public links only through currently published pages.
4. **Invalid input introduces unsafe links or unexpected nesting.** Do not store arbitrary URLs; derive links from page IDs and validated slugs. Model only one parent/child relation and render labels as escaped text.
5. **The global navbar is unavailable if the new API fails.** Keep cart/auth/brand controls independent of menu fetching; add public-renderer failure tests and never silently present stale hard-coded content as saved configuration.

## Validation strategy

- Backend unit tests for tree validation, bounds, order, optimistic version conflicts, and transaction rollback.
- Backend integration tests for migration seeding/idempotency, persistence across reads, authorization, CMS-page target validation, and published-only public link resolution.
- Frontend browser tests for the seeded editor, plus-card insertion and last-position invariant, submenu target selection, reorder/delete/save flows, and concurrent-save errors.
- Public navigation browser tests for order, dropdown structure, page URLs, unassigned/unpublished targets, mobile collapse, and preserving cart/identity/logout.
- Run the focused backend and browser suites, frontend lint/build, and `git diff --check`.

## Unconfirmed implementation detail

- The next migration filename/number must be selected by checking the repository's current migration sequence at implementation time.
- Exact maximum field and payload sizes should be aligned with the final SQL column definitions and existing Express JSON limits; enforce the same limits in the Admin UI and API.
