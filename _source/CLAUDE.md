# In My Stash — project notes for Claude Code

"Stash or spend?" A personal budgeting PWA that answers one question from
what's really in the bank. Live at **app.inmystash.com** (GitHub Pages, repo
`brandynvandal-photography/budget-receipt`). Marketing/legal site:
inmystash.com.

## Where this code came from (read first)

This project was **recovered from the live production build** (build
`2026-07-23.45`, deployed 2026-09-10) by splitting its single `index.html`
back into modules, then (build .46) converting the compiled UI back to JSX:
a codemod turned every `React.createElement` into JSX and the result was
proven AST-equivalent to the live build before any change was made. It now
lives in this repo under `_source/` (GitHub Pages skips `_`-prefixed
folders, so it is not served).

- Releases were previously built from a **separate private source repo**
  (release commits say `QA-promoted, source <sha>`; latest source sha
  `53a087830bff85b216db94633777ae5ccb2f3dc3`). That repo also holds the
  Cloudflare relay backend (`stash-relay/`, `INTEGRATION.md`), which is
  **not** in this package. If that repo is found, prefer it as the source of
  truth and use this package only as a cross-check.

## Commands

    npm install     # once: sucrase (the JSX compiler) is the only dependency
    npm run build   # src/ + vendor/ -> dist/index.html (+ public/ files)
    npm run check   # build, syntax-check every inline script, run the tests
    npm test        # money-math, receipt-parser and sync-merge suites (node)
    npm run deploy  # check, then copy dist/ to the repo root (the live site)
    npm run serve   # serve dist/ on http://localhost:5173

Node 18+.

## Layout

    src/index.template.html   page shell, CSP, boot splash; build markers @@INCLUDE:path@@,
                              @@JSX:dir@@, @@B64:path@@ (fonts) and @@DARK@@ (dark.css)
    src/styles/boot-critical.css, app.css (light + layout), dark.css (dark tokens only)
    vendor/                   React 18 + ReactDOM UMD and two OFL fonts (inlined so the app works offline)
    src/core.js               BudgetCore — integer-cents money math, verdicts, projections
    src/places.js             BudgetPlaces — transfers to savings and investment places
    src/later.js              StashLater — 401(k), IRA and pension money, pay stub reading, job match
    src/insights.js           BudgetInsights — pure functions behind Home, the ask sheet and the Map:
                              pay cycles, now(), map, days, above-usual, series, repeating, tips, covers, caps
    src/storage-web.js        BudgetStorage — localStorage "budget:v2:data" (+ .bak, PIN encryption)
    src/seed-hosted.js        empty boot data + synthetic test fixtures (NO real data)
    src/sync.js               BudgetSync — mergeData (union by id, tombstones, per-record _m,
                              settingsTs plan clock) + legacy GitHub transport
    src/bank-provider-relay.js BankProviderRelay — client for the Cloudflare relay
    src/receipt.js            on-device OCR parsing (Tesseract.js loaded from jsdelivr)
    src/ui/*.jsx              all UI, one file per area, concatenated IN FILENAME ORDER into
                              one script and compiled by sucrase (they share one top-level
                              scope, like the old app.js — no imports/exports):
                                01-setup      constants, MIGRATIONS, strings, formatters, helpers
                                02-primitives MoneyInput, SwipeRow, DragSheetShell, AddCash, PocketMark,
                                              LogoMark, Icon, catIcon, Wave, BigMoney, Split
                                03-app        App: load/save, PIN gate, device-sync snapshot effect
                                04-lock 05-banks 06-onboarding (+ CommitmentsSetup)
                                07-main       Main: derived money state, mutations, tab routing, toasts
                                08-home       SimpleHome, AskSheet (the "Stash or spend?" answer), Kpi
                                09-flow       Flow: the money map as a neuron (data from BudgetInsights.leaves)
                                09-map        MapTab, MoneyMap: Blocks, DayGrid, NetChart
                                09-repeats    Repeats screen, TipCard, what the person chose about them
                                10-activity   Activity      11-add-sheet  AddSheet (+ OCR)
                                12-settings   the Stash tab: stash front page + Settings pages
                                13-boot       mount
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
- **Schema changes need a migration** in `MIGRATIONS` (01-setup.jsx; currently
  `SCHEMA_VERSION = 13`). Bump `BUILD_ID` for every release.
- **Entries carry `_c` (created) and `_m` (modified).** Bank/savings anchors
  count entries *created* after the anchor (`createdAt()`); `_m` is only the
  sync clock. Comparing `_m` made edited old entries re-count (fixed in .46).
- **One money basis:** free to spend = bank − floor − bills due before payday −
  usual basics until payday (or the month's in − out − bills − basics without a bank). It comes from
  `BudgetInsights.now(src)`; Home, the ask sheet and the Map all read it and must
  never compute their own. Whole dollars: amounts you have are floored,
  shortfalls rounded up.
- **Replay** (`BudgetInsights.replay` inside `now()`): with 8 weeks of history the
  forecast is every past stretch as long as the one ahead, from the last 12 weeks.
  `now().odds` is the share this money would have covered. Silences of 10 days or
  more are a bank that was not syncing and are left out. With less history
  `now().replay` is null and the old daily pace and `C.simpleVerdict` are used.
- **Basics** are everyday NEED categories plus anything named like medicine. The
  usual is the middle four-week block, so one repair doesn't count. They are never
  shown as a debt: money short of basics reads as $0 free (`basicsShort`).
- **Stash or spend** with history is `BudgetInsights.decide`: a want needs 8 in 10
  for a yes and 5 in 10 for a maybe. A need is never refused for the odds. The bank
  floor never bends. `slow` is what uneven pay should keep back for a lean month.
- **Suggestions** (`BudgetInsights.plan`, `ui/09-plan.jsx`): a floor (normal vs rough
  pay cycle) and an amount per payday (half of what the leanest month spares). Never
  change a setting without a tap. `settings.savePlan` is only a payday reminder; money
  counts as stashed when the person taps Stash.
- **Safety net steps** (`plan().steps/met/goal`): a month of basics, a month of
  everything, then `targetRunway` months. With no typed `savingsGoal` the next step is
  the goal, so it moves up by itself. `settings.netStep` is the last step celebrated.
- **Payday** (`payday.js`, `ui/09-pay.jsx`): finds steady deposits from one employer and
  asks once. After a yes (`settings.payAuto.on`) the paycheck is derived from deposits on
  every render and laid over `data.settings`; it is never written back, so devices can't
  fight over it. Read `settings` for the live one and `data.settings` for the saved one.
  Freelance is never asked or switched. Always step paydays with `C.payNext(pay, day)`,
  not `nextPayday`: it knows exact days, nth weekdays and second jobs (`pay.more`).
- **Heads up cards** (`watch.js`, `ui/09-watch.jsx`): low balance (walks 32 days ahead
  past payday, 10 without one), payday split, late bill, high bill, refunds
  (`settings.refunds`, set from the entry sheet) and the weekly recap (Mon to Wed).
  Home shows one card at a time in the order `card()` lists them. "Got it" writes
  `settings.tipsOff[id]` with a date. A check landing up to four days early starts the
  next cycle (`earlyPay`, from `pay.paid`).
- **Bills coming up** (`held`) = bills typed in by hand plus subscriptions and bills
  that recent months say are still to come. Every one is a named row in `now().due`.
  With a payday only bills due before it are held, plus one `later` row: the part of
  the next 30 days of bills that the coming checks will not cover (`setAside`). It only
  takes what is left over, so it never causes "Short by". Don't go back to holding the
  whole month (it jumped on the 1st) or to dropping later bills (people ran out).
- **The horizon** is the next payday, or month end when there is no payday. On
  payday itself it is the *following* payday. Daily pace counts everyday spending
  only, so rent and utilities don't inflate it.
- **Caps** live in `settings.caps[categoryId | "_all"] = {cents, until}` and lapse
  at the end of the pay cycle.
- **Subscriptions** are found, never stored (`BudgetInsights.series`). A run needs the
  same place, about the same amount and the same day of the month (±4). Ones in
  need/want categories are held in `now()` like a bill and leave the daily pace;
  bill categories are covered by `expected` below. Prefer missing one to
  inventing one: a false hit takes money out of free to spend.
- **Tips** (`BudgetInsights.tips`) use only the person's own charges, name a dollar
  amount and give one action. Never tell anyone to spend less on needs, food
  shopping or health (`canTrim`). Home shows one at a time.
- **"Stash $X" only records.** The app cannot move money, and the toast says so.
- **Copy style:** one short sentence, no commas, no dashes, no filler.
- **Design tokens** live at the top of `app.css` as RGB channels, used as
  `rgb(var(--c)/a)`. Each hue has one meaning: sage = free or stashed, terracotta =
  wants, river blue = needs, umber = bills, sand = floor. Light and dark follow the
  phone unless Settings > Appearance says otherwise (`settings.theme`, mirrored to
  localStorage `stash.theme` so it applies before first paint). Add a colour to both
  app.css and dark.css.
- **Tab ids are historical:** `trends` is the Map tab and `settings` is the Stash tab.
- **Narrow screens:** text size is `zoom` on #root, which media queries can't see.
  Main sets `data-fit` (`s`, `s xs`) from the width that is left; style with that.
- **Native shell:** the iOS app's status bar must use dark text in light mode. The
  old shell forced light text.
- **The public repo must never contain personal data.** `seed-hosted.js`
  stays synthetic. Scan before deploying.
- Verify UI changes in a real headless browser (Playwright) before shipping,
  and run `npm test`.

## Backends

- **Cloudflare relay** `https://stash-relay.inmystash.workers.dev` (source not
  here). Endpoints used by the client: `POST /link/start`,
  `POST /plaid/link-token`, `GET|POST /connections`,
  `POST|DELETE /connections/:id`, `GET|PUT /snapshot`, `DELETE /account`, `POST /entitlement`.
  Auth is `Bearer <userSecret>`; a per-device `vaultKey` encrypts everything
  client-side, so the relay only stores ciphertext.
- **Bank data:** Plaid (Link via relay) and SimpleFIN (redirect flow). Bank
  rows surface for review; Plaid wins when the same account comes through both.
- **Legacy GitHub sync** (`budget.enc.json` + `simplefin-inbox.json` in the
  user's private sync repo): its Settings UI was removed, but the code still
  runs on boot if an old config exists in localStorage (`budget:sync:v1`).

## Device sync

Rides the relay snapshot. `BudgetSync.cloudCycle` (sync.js) is the only path:
**read the cloud copy → merge with the live store → save**, passing the version
it merged from (`ifTs`). The relay answers 409 `conflict` if the copy moved on
and the cycle restarts. `App.cloudSync` (03-app.jsx) runs it at launch, 15 s
after a change, on foreground / online, every 3 min while visible, and at once
when the app is hidden with a change pending.

- A failed or unreadable read rejects before any write. Never treat it as empty.
- Compare stores with `sameContent` (ignores order and `updatedAt`); comparing
  JSON strings makes two devices re-save to each other forever.
- Incoming data waits while an input has focus or a sheet is open.
- KV has no atomic compare-and-set, so two saves in the same instant can race.
  The next read notices anything missing and re-saves it. That also heals
  overwrites by builds before .49, which send no `ifTs`.
- Records merge one by one. `settings` is taken whole from the side with the
  newer `settingsTs`, and other maps (roles, overrides) from the newer store.
- Tests: `src/tests/cloud-tests.js` (node only) simulates several devices.
- `settings.lock` (the PIN) belongs to one device. `BudgetLink.withLock` hides it from the merge and `setSetting("lock")`
  doesn't bump `settingsTs`. It is still uploaded because builds before .58 read it from the synced copy.

### Linking a device (`src/link.js`, `ui/09-link.jsx`)
Two installs share a copy only when they share `settings.relayKeys`. "Show a code" locks those keys with a one-time code
and leaves the package in the snapshot slot of a throwaway relay account. The code never leaves the screen: address and
AES key are both derived from it. "Enter a code" opens it and `BudgetLink.join` builds the new store.
- The first device's data wins. Only hand-typed entries come along: the same bank linked twice gives every row a new id.
- Order in `EnterCode.join`: erase this device's old account (skipped when it was already linked, others may use it),
  `STORE.replace`, install keys, reload. `STORE.replace` ignores later saves and reloads other tabs.
- `settings.linked` is sticky in `mergeData`.
- Tests: `src/tests/link-tests.js` (node only).
- The relay lists zero banks -> the app purges bank rows. Never point it at an
  empty relay.

## Erasing

`eraseDevice()` (01-setup.jsx) is the only way to wipe a device. It drops the relay
keys too, or the next launch would sync the erased data back. "Erase everything"
first calls `BankProviderRelay.eraseAccount()` (`DELETE /account`), which removes the
sync copy, every bank connection and the pass record, and erases nothing if that
fails. "This device only" leaves the relay alone for people with a second device. The
relay expires a sync copy after 180 days without a save. Privacy wording in
`public/privacy.html` and `_website/pages/` describes this. Keep them in step.

## Known problem: devices can't be paired (fix next)

1. **Device identity can't transfer.** Each device mints its own
   `userSecret`/`vaultKey`. They used to travel via the GitHub sync (now
   removed), so a new or reset device becomes a separate account. Workaround:
   Export backup on the good device, Import on the other (the export carries
   `settings.relayKeys` in plaintext — treat that file as a secret). Real fix:
   a pairing flow (e.g. QR / one-time code that hands over the keys).

## Deploying

`npm run deploy` builds, checks, and copies `dist/` to the root of this repo
(`brandynvandal-photography/budget-receipt`, GitHub Pages from `main`; custom
domain via `CNAME` → app.inmystash.com). Commit the root files with the
source change. The service worker serves HTML network-first,
so a deploy shows up on next launch.

## Store names
### Bills nobody typed in (`BudgetInsights.expected`)
A bill that landed around the same day in at least two of the last three months is expected again. It joins `now().due`
with `guess: true`, so it has a name and a date and a wrong one can be dismissed. There is no average "usual bills" amount
any more: one large one-off bill used to hold money for three months.
- `settings.notDue = { "<id>@<date>": 1 }` hides one charge on one date (Home > Coming up > Not due). The next one returns.
- "Not recurring" in Repeats hides a bill for good.
- A charge paid early or late, or under a new name, settles the expected one. A typed bill is never held twice.

### Money for later (`src/later.js`, `ui/09-later.jsx`)

- Retirement accounts are found by name (`isLater`) and can be moved by hand on the page
  (`settings.later.accts`). They never count in Set aside, Stash covers, goals or Free to spend.
- The stored `savingsAnchor.cents/inv` still include them, plus `later/laterInv/names/only`, so
  older copies of the app don't fight over the number. Main splits them off on every render
  into `settings.savingsAnchor` and `settings.laterAnchor` (neither is written back).
- 401(k) money leaves before pay reaches the bank, so no feed can show it. One pay stub
  fills in `settings.later`. A photo is read with Tesseract and a PDF with pdf.js, both on the
  device and both pinned and hash-checked from jsDelivr. The file is then dropped. A raise found by `payday.js` scales the amounts, so a new stub is rarely needed.
- The match tip only shows on Home when the extra fits in what is safe to spend.
- Tax figures in `later.js` are federal 2026 brackets and the 2027 Saver's Match. Check yearly.
- **iPhone:** the photo picker offers the camera, so Info.plist needs
  `NSCameraUsageDescription` and `NSPhotoLibraryUsageDescription` or iOS closes the app.

### Set aside is what is there now (`PL.saved`, `ui/09-stash.jsx`)

- Best source first: the connected savings balance (`savingsAnchor`), then the amount the person
  gave (`settings.savedNow`) moved by newer entries, then a count of every entry. The last one is
  always labeled as counted.
- "Transfer from Savings" deposits lower the stash (`BACK` in `places.js`). An answer of
  `savePlaces.savings = no` turns that off.
- A place can be `later` (an IRA). Its transfers leave Set aside and add to For later.
- `later.accts` is 0 for savings and 2 for retirement. A 1 came from an unclear question, so
  `SL.doubt` asks again when the name doesn't look like retirement money.

### Stashed money is kept, not spent

`I.kept(src, month)` is what came in minus what was spent, with stashed money counted as kept.
Use it for anything that judges a month. Stash entries show with a green plus everywhere.

### Savings places (`src/places.js`, `ui/09-places.jsx`)
Money sent to Fidelity, Vanguard and similar counts as stashed once the person says so.
- The answer lives in `settings.savePlaces` and is applied when reading (`BudgetPlaces.view`). Stored entries never
  change, so an answer covers past and future transfers and undo is one settings write.
- `txns` and `income` in `07-main.jsx` are the VIEW. Money coming back is shown there as a negative savings entry with
  `back: 1` and its real row is in `income`. Anything that writes entries must start from `txnsRaw` / `incomeRaw`.
- A known place with no answer is neither spending nor income. Home asks once (`BudgetPlaces.ask`).
- `Investments` (`inv`) is added by `withInvest` and not saved in `data.categories`. It must stay after `emg` because
  several places use the first SAVING category as "the" savings category.
- `savedTotal` includes investments. `savedReady` does not and feeds Stash covers and the safety net.
- A place that is also connected as a savings account is counted by its balance only.
- Fidelity said in December 2025 that it does not use Plaid, so its transfers are how most people will see it.

`BudgetInsights.cleanName` tidies bank text such as `Sqsp* Worksp` for display only. Never save its result into a
transaction or use it for matching: `placeKey`, category guesses and the saved Repeats choices all depend on the bank's own text.

### Credit cards, advances and duplicate banks (`src/credit.js`, `ui/09-credit.jsx`)
- A purchase on a connected card counts the day it is made. The payment from checking
  becomes a transfer (`cardPay`), so nothing counts twice. A payment to a card that is
  not connected still counts as spending.
- Card rows are stored as `{card: name, isTransfer: 1}` with **no `account`**. Builds
  before .63 delete rows whose account is a card and skip transfers, so an older device
  on the same sync keeps these rows and doesn't count them. `CR.view` makes them count.
- Secured cards (Chime, Credit Builder, Varo, Step) keep the old rule: moving money to
  the card is the spending and the swipe is ignored. Loans are not cards.
- `now().onCards` is what was bought since payday and not paid yet. It comes out of free
  to spend. The next payment (`CR.payments`) is held as a bill once two recent months had
  one. Together they never pass what is owed.
- `settings.cardOwed` is what the bank says is owed. It needs `owed` from the relay or a
  negative balance. A plain positive balance may be unused credit and is never a debt.
- `now().advance` is an open MyPay, Dave or EarnIn advance. `payAmount` is already net.
- Removing a bank keeps the entries of every account another connection still covers
  (`CR.only`). Builds before .63 erased them. `CR.lost` finds those rows and the bank
  sync brings them back with one 365 day read per connection (`stash.deep.<id>`).
- **"I'm not using credit"** (`settings.noCredit = {on, seen}`, page `credit`). `CR.quit` works
  out the day count, new purchases and the change in debt from the card rows. No streak is
  stored. The count stops at the last bank sync, and payments, refunds, interest, fees and
  secured cards don't reset it. `CR.canPay` suggests one payment per pay cycle: what is
  already held back plus half of `now().safe`, never more than is owed. The switch never
  changes Free to spend.
