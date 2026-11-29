# In My Stash — project notes for Claude Code

"Stash or spend?" A personal budgeting PWA that answers one question from
what's really in the bank. Live at **app.inmystash.com** (GitHub Pages, repo
`brandynvandal-photography/budget-receipt`). Marketing/legal site:
inmystash.com.

## Where this code came from (read first)

This project was **recovered from the live production build** (build
`2026-07-23.45`, deployed 2026-09-10) by splitting its single `index.html`
back into modules. `npm run check` proves the rebuild is byte-identical to
`reference-live-index.html`.

What that means:
- `src/app.js` is the UI **as compiled from JSX** (plain JS with
  `React.createElement`, comments preserved). It's fully editable. Converting
  it back to JSX is optional — if you do, add esbuild and a compile step, and
  keep `npm run check` meaningful by regenerating the reference afterward.
- Releases were previously built from a **separate private source repo**
  (release commits say `QA-promoted, source <sha>`; latest source sha
  `53a087830bff85b216db94633777ae5ccb2f3dc3`). That repo also holds the
  Cloudflare relay backend (`stash-relay/`, `INTEGRATION.md`), which is
  **not** in this package. If that repo is found, prefer it as the source of
  truth and use this package only as a cross-check.

## Commands

    npm run build   # src/ + vendor/ -> dist/index.html (+ public/ files)
    npm run check   # build, then verify byte-identical to the live build
    npm test        # money-math, receipt-parser and sync-merge suites (node)
    npm run serve   # serve dist/ on http://localhost:5173

No dependencies to install. Node 18+.

## Layout

    src/index.template.html   page shell; @@INCLUDE:path@@ markers, CSP, boot splash
    src/styles/boot-critical.css, src/styles/app.css
    vendor/                   React 18 + ReactDOM UMD (inlined so the app works offline)
    src/core.js               BudgetCore — integer-cents money math, verdicts, projections
    src/storage-web.js        BudgetStorage — localStorage "budget:v2:data" (+ .bak, PIN encryption)
    src/seed-hosted.js        empty boot data + synthetic test fixtures (NO real data)
    src/sync.js               BudgetSync — mergeData (union by id, tombstones, per-record _m,
                              settingsTs plan clock) + legacy GitHub transport
    src/bank-provider-relay.js BankProviderRelay — client for the Cloudflare relay
    src/receipt.js            on-device OCR parsing (Tesseract.js loaded from jsdelivr)
    src/app.js                all UI (App, Main, SimpleHome, Activity, AddSheet, Settings,
                              BankConnect, Onboarding, LockGate, …)
    src/sw-register.js        service-worker registration
    src/tests/*.js            shared suites, also run by the in-app "Run self-check"
    public/                   sw.js, manifest, icons, privacy.html, terms.html, CNAME
    test.js, build.js

Every module attaches itself to `globalThis` (BudgetCore, BudgetSync, …) and
the page loads them in template order. Keep that order.

## Core rules (don't break these)

- **Money is integer cents** everywhere. Parse input only through
  `BudgetCore.parseDollars` (returns null on garbage).
- **Derive, don't store.** Totals are computed from transactions; the current
  month's plan deposit is rendered live from the plan setting.
- **Deletes leave tombstones** so sync can't resurrect them. Auto-entries
  (`recinc-`, `recbill-`, `recsave-` + YYYY-MM) use timestamped tombstones
  (`id@ms`); plain tombstones on current-month auto entries are ignored as
  stale. Changing the plan revives a deleted current-month deposit.
- **The Monthly plan syncs by its own clock** (`settingsTs`), not the blob's
  `updatedAt` (auto-writes bump that).
- **Schema changes need a migration** in `MIGRATIONS` (app.js; currently
  `SCHEMA_VERSION = 12`). Bump `BUILD_ID` for every release.
- **The public repo must never contain personal data.** `seed-hosted.js`
  stays synthetic. Scan before deploying.
- Verify UI changes in a real headless browser (Playwright) before shipping,
  and run `npm test`.

## Backends

- **Cloudflare relay** `https://stash-relay.inmystash.workers.dev` (source not
  here). Endpoints used by the client: `POST /link/start`,
  `POST /plaid/link-token`, `GET|POST /connections`,
  `POST|DELETE /connections/:id`, `GET|PUT /snapshot`, `POST /entitlement`.
  Auth is `Bearer <userSecret>`; a per-device `vaultKey` encrypts everything
  client-side, so the relay only stores ciphertext.
- **Bank data:** Plaid (Link via relay) and SimpleFIN (redirect flow). Bank
  rows surface for review; Plaid wins when the same account comes through both.
- **Legacy GitHub sync** (`budget.enc.json` + `simplefin-inbox.json` in the
  user's private sync repo): its Settings UI was removed, but the code still
  runs on boot if an old config exists in localStorage (`budget:sync:v1`).

## Known problem: device sync is unreliable (fix next)

Device sync now rides the relay snapshot (`snapPull` / `snapPush`, the
snapshot effect in `App` in app.js). Defects found in build .45:

1. **Pull happens once per launch** (`snapRef.current.pulled`) — plus a full
   reload on the first foreground of a new day. An open/resumed app never sees
   other devices' changes. Fix: pull + merge on `visibilitychange` → visible
   and on a timer (e.g. every 2–5 min while visible).
2. **Push overwrites blindly.** `snapPush` replaces the cloud copy 15 s after
   any change without pulling first, so a stale device clobbers newer changes.
   Fix: pull → merge → push, with a version/etag check on `PUT /snapshot`
   (needs relay support; retry on conflict).
3. **Errors are swallowed.** `snapPull` returns null on any failure and the
   push `.catch(() => {})`s. Worse: a failed pull leaves `remoteHadData`
   false, so the empty-store guard doesn't protect the cloud copy. Fix: treat a
   failed pull as "unknown" and never push until a pull succeeds; surface
   "Last synced …" / the error under Settings → Sync across devices and in the
   diagnostic report.
4. **Device identity can't transfer.** Each device mints its own
   `userSecret`/`vaultKey`. They used to travel via the GitHub sync (now
   removed), so a new or reset device becomes a separate account. Workaround:
   Export backup on the good device, Import on the other (the export carries
   `settings.relayKeys` in plaintext — treat that file as a secret). Real fix:
   a pairing flow (e.g. QR / one-time code that hands over the keys).

## Deploying

Run `npm run build`, then publish the contents of `dist/` to the root of
`brandynvandal-photography/budget-receipt` (GitHub Pages; custom domain via
`CNAME` → app.inmystash.com). The service worker serves HTML network-first,
so a deploy shows up on next launch.
