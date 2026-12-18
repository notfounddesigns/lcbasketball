# Basketball Playbook

A coaching tool: diagram plays on a half/full court, manage them (CRUD), attach
video examples, track live game stats, and export box scores to CSV.

**Stack** — Vite · Vue 3 (`<script setup>` + TS) · Tailwind CSS · Supabase
(Postgres + Storage). All free / open source.

## Features

- **Accounts** — email + password sign-in via Supabase Auth. Every screen is
  behind the login; the session persists, so it's a one-time step per device.
- **Play diagrams** — freehand pen, arrows (pass / cut / dribble / screen),
  player markers (home / defense / ball), color + width, undo / clear, and a
  half ↔ full court toggle. Stored as normalized JSON so plays stay editable and
  render crisply at any size.
- **Plays CRUD** — create, edit, delete; grid view with live diagram thumbnails.
- **Practice plans** — a tab on the playbook: build a session out of timed
  blocks, attach a drill from the playbook to any block, add session notes and
  clips, then view, edit or print the plan. Newest practice first.
- **Video clips** — upload examples per play to Supabase Storage, play inline.
- **Stat tracking** — roster + games, tap-to-record stat events (append-only
  audit trail), a box score that aggregates live.
- **Export** — one-click CSV of the current game's box score.
- **Import** — load box scores from a CSV (see [CSV import](#csv-import)).
- **iPhone and iPad app** — the same app from TestFlight / the App Store (see
  [iOS app](#ios-app)).

## Setup

### 1. Install

```bash
npm install
```

### 2. Create a Supabase project

At https://supabase.com → New project. Then **SQL Editor → New query**, paste
the contents of [`supabase/schema.sql`](supabase/schema.sql), and **Run**. That
creates the tables, the `play-videos` storage bucket, and RLS policies.

Read top to bottom, that file is a running log: the original schema plus each
migration since. Running the whole thing on a fresh project is correct — the
last section swaps the permissive `dev_*` policies for authenticated-only ones.

### 3. Turn on email auth

In the Supabase dashboard:

1. **Authentication → Sign In / Providers → Email** — enable it.
2. Create each coach's account in **Authentication → Users → Add user →
   Create new user** (with a password). The app has no sign-up screen.
3. **Disable new signups** (Authentication → Sign In / Providers → "Allow new
   users to sign up").
4. Run the **staff allow-list** migration in `schema.sql`. It seeds the
   `staff` table from the existing accounts — review it, delete anyone who
   isn't coaching staff, and add new coaches with
   `insert into public.staff (email) values ('coach@example.com');`.
   Only allow-listed emails can read or change data or clips.

> Ran only the top of `schema.sql` and left the `dev_*` policies in place? The
> login screen works, but the `anon` key still has full access — anyone can read
> the data straight from the API without signing in. Run the **Supabase Auth**
> migration at the bottom of the file to actually close it.

### 4. Configure env

```bash
cp .env.example .env.local
```

Fill in from **Supabase → Project Settings → API**:

```
VITE_SUPABASE_URL=https://<your-ref>.supabase.co
VITE_SUPABASE_ANON_KEY=<anon public key>
```

### 5. Run

```bash
npm run dev      # http://localhost:5173
npm run build    # typecheck + production build to dist/
npm run preview  # serve the built bundle
npm test         # unit tests for the pure helpers in src/lib (Vitest)
```

If the env vars are missing, the app loads but shows a "Supabase not configured"
badge and read calls no-op — check `.env.local`.

## Project layout

```
src/
  components/
    CourtCanvas.vue         SVG court + drawing engine (the core piece)
    PlayEditorModal.vue     create/edit a play
    PracticePlanModal.vue   create/edit a practice plan (date, time blocks, clips)
    PracticePlanViewer.vue  read-only plan overlay
    VideoUploader.vue       Storage upload + inline playback
    AppNav.vue
  views/
    LoginView.vue              sign in (the only ungated route)
    AccountView.vue            who you're signed in as + sign out
    PlaysView.vue              playbook / scouting / practice-plan tabs + CRUD
    StatsView.vue              roster, games, live tracker, box score, CSV
    PrintPracticePlanView.vue  printable plan (timeline + a page per drill)
  composables/
    useAuth.ts           session state + sign in / up / out
    usePlays.ts          plays + video data layer
    usePracticePlan.ts   practice plans, their time blocks + clips
    useStats.ts          players/games/events + box-score aggregation + CSV
  lib/supabase.ts        client singleton
  lib/practice-utils.ts  plan/date/duration formatting shared by the plan views
  types.ts               shared types (diagram model, stats, practice plans)
supabase/schema.sql      run this once in the SQL editor
```

The Supabase calls are isolated in the two composables, so swapping in a
Node/TS API later (your "if needed" layer) means reimplementing those two files
against your own endpoints — the components don't touch Supabase directly.

## Stat model

Events are stored individually (e.g. `fg_made`, `rebound_def`, `assist`) rather
than as running totals, so the box score is always a pure function of the log
and nothing is destructively overwritten. "Undo" deletes the player's most
recent event. Points are derived (FT=1, FG=2, 3PT=3); a made three also counts
toward FG made/attempted, matching standard box-score convention.

## CSV import

**Stats → Import** (coaches and admins) takes the same columns the box-score
export writes. The sheet's **Download template** button gives a blank copy
pre-filled with the current team's roster:

```
Date,Opponent,GP,No,Player,PTS,FGM,FGA,3PM,3PA,FTM,FTA,OREB,DREB,REB,AST,STL,BLK,TOV,PF
```

- **Game rows:** one row per player per game. Rows sharing a Date + Opponent
  form one game. GP is left blank (or `1`). An optional `Period` column
  (`1`–`4`, `OT`, `OT2`…) splits a game into periods. A single-period export
  includes it.
- **Season-totals rows:** leave Date and Opponent blank and fill in `GP`. The
  row holds that player's totals over several games. These are stored in
  `season_totals`, one row per player per team, and added only to the season
  stats (counts and GP), never to a game, so they have no box score, period
  or shot chart. Use them only for games that aren't tracked in the app, or
  they're counted twice. Re-importing a player's totals replaces the earlier
  ones, and **Clear** in the import sheet removes them all. The team's GP in
  the season footer is tracked games plus the highest GP among the imported
  totals. A file can mix both kinds of row, and a file of totals only needs
  `GP` and `Player` (or `No`). Needs the *imported season totals* migration in
  `supabase/schema.sql`.
- `Date`: `YYYY-MM-DD` or `M/D/YYYY`. FGM/FGA include threes. Blank cells
  count as 0, and rows with no stats are skipped.
- PTS and REB are derived, so they're only used as a check. If REB is given
  without OREB/DREB, the rebounds are recorded as defensive (with a warning).
- Everything goes to the current team. Players are matched against its roster
  by name (ignoring case), or by number when the name cell is blank. Unknown
  names are added to the roster. Scouted players and scouting reports are
  never matched.
- Totals are expanded into individual stat events (`src/lib/stats-import.ts`),
  so imported games behave like tracked ones, without shot-chart locations.
- The whole file is validated first. Any error blocks the import, and the
  errors are listed by line. A game that already exists *and has stats* is
  skipped, so re-importing a file never double-counts. Delete the game to
  re-import it.

## Auth model

Sign-in is email + password. `initAuth()` restores the persisted session before
the first navigation resolves, and a `router.beforeEach` guard sends anyone
without one to `/login` (carrying a `redirect` query param so they land where
they were headed). The guard is UX only — the real enforcement is the
`authenticated` RLS policies, so a faked client-side session still reads
nothing.

### Roles and teams

Every account has a profile with a role, and data belongs to teams (e.g. Boys
Varsity, Boys JV, Girls Varsity):

| Role   | Sees                                   | Can change                                              |
|--------|----------------------------------------|---------------------------------------------------------|
| Admin  | every team                             | everything; invites coaches, admins and players; roles  |
| Coach  | teams they coach or created            | those teams' plays, games, stats, plans, rosters; creates teams and players; adds co-coaches; invites player logins |
| Player | teams they're on (no scouting reports) | nothing — read-only                                     |

A team can have several coaches and a player can be on several teams. Plays,
games and practice plans carry a `team_id`; stats, shots, clips and plan
blocks follow their parent. All of this is enforced by RLS
(`can_view_team` / `can_edit_team` in `supabase/schema.sql`); the UI only hides
what a role can't use. The Account tab switches the current team and manages
teams, rosters and people.

**Setting it up** (once):

1. Run the "roles (admin / coach / player) and teams" migration at the end of
   `supabase/schema.sql` in the SQL Editor. Existing data moves to a team
   named "Boys Varsity" (rename it in Account) with every current coach on it.
2. Make yourself an admin:
   `update public.profiles set role = 'admin' where email = 'you@example.com';`
3. Deploy the invite function (needs the [Supabase CLI](https://supabase.com/docs/guides/cli)):
   `supabase functions deploy invite-user --project-ref <your-project-ref>`
   If invites fail with "Invalid JWT" (projects on the newer JWT signing
   keys), redeploy with `--no-verify-jwt`; the function checks the caller's
   sign-in itself. Invite failures are logged under **Edge Functions →
   invite-user → Logs** in the dashboard.
4. In **Authentication → URL Configuration**, add the site's URL (e.g.
   `https://www.lcbasketball.com/`) to **Redirect URLs** so invite and reset
   links can return to the app. Keep public sign-ups off.
5. Send invite and reset emails through [Resend](https://resend.com):
   1. In Resend, verify the sending domain and create one template, used for
      both invites and password resets. It gets these variables:
      `ACTION_URL` (the sign-in link; use it as the button's href),
      `SUBJECT`, `HEADING`, `MESSAGE` and `BUTTON_TEXT` (worded for an invite
      or a reset), and `EMAIL`, `DISPLAY_NAME` and `ROLE` (display name may be
      blank). Use `{{{SUBJECT}}}` as the subject, set the sender, and publish it.
   2. Deploy the hook: `supabase functions deploy send-email --no-verify-jwt --project-ref <your-project-ref>`
      (it checks the hook's signature itself).
   3. In **Authentication → Hooks**, add a **Send Email** hook of type HTTPS
      pointing at `https://<your-project-ref>.supabase.co/functions/v1/send-email`
      and generate its secret.
   4. Set the function's secrets:
      ```sh
      supabase secrets set --project-ref <your-project-ref> \
        SEND_EMAIL_HOOK_SECRET='v1,whsec_…' \
        RESEND_API_KEY=re_… \
        RESEND_TEMPLATE=<template id or alias>
      ```
      Add `RESEND_FROM='LC Basketball <noreply@your-domain>'` if the
      template doesn't set a sender.

   Once the hook is on, Supabase sends no auth email itself: invites from
   Account → People, a coach's player invites, "Forgot password?" and invites
   from the Supabase dashboard all go through Resend. Someone invited from the
   dashboard (Authentication → Users) becomes a coach; run the "accounts
   created in the Supabase dashboard are coaches" migration for that. Failures are
   logged under **Edge Functions → send-email → Logs**, and the reason shows
   in the invite dialog.

**Invites and passwords.** Admins invite people from Account → People; coaches
invite a roster player's login from the envelope icon. The `invite-user` Edge
Function checks the caller's role, then has Supabase send the invite, which the
`send-email` hook delivers through Resend. The
link signs the person in and opens **Choose your password**. "Forgot
password?" on the login screen sends a reset link (also via Resend) that lands
on the same page.

## iOS app

The iPhone and iPad app is this same app in a native shell
([Capacitor](https://capacitorjs.com)): the Xcode project in `ios/` loads the
built bundle from inside the app, so every screen and feature is shared with
the website and a change to `src/` reaches both. It is built and uploaded by
GitHub Actions on a Mac runner — no Mac needed.

What differs inside the app (all in `src/lib/native.ts`):

- **Exports** (box score / season CSV, play PNG, whiteboard picture) open the
  iOS share sheet: Save to Files, Save Image, AirDrop, Mail.
- **Print** goes to AirPrint through a small native plugin
  (`ios/App/App/CapacitorView.swift`).
- **Invite and reset emails** link to the website, where the person chooses a
  password; they then sign in to the app with it.
- No service worker; the layout keeps clear of the status bar and notch
  (`html.native` in `src/style.css`).

### One-time setup

1. **Bundle ID.** At [developer.apple.com → Identifiers](https://developer.apple.com/account/resources/identifiers/list)
   register an App ID with the bundle ID `com.lcbasketball.app`. To use a
   different one, change it in `capacitor.config.ts` and in both
   `PRODUCT_BUNDLE_IDENTIFIER` lines of `ios/App/App.xcodeproj/project.pbxproj`.
2. **App record.** In [App Store Connect](https://appstoreconnect.apple.com) →
   Apps → **+** → New App: platform iOS, that bundle ID, any name and SKU.
3. **API key.** App Store Connect → Users and Access → Integrations → App
   Store Connect API → generate a team key with the **Admin** role (Apple only
   lets Admin keys use cloud-managed signing). Download the `.p8` file — it can
   be downloaded once — and note the Key ID and the Issuer ID.
4. **Repository secrets** (GitHub → Settings → Secrets and variables →
   Actions):

   | Secret | Value |
   |--------|-------|
   | `APPLE_TEAM_ID` | Team ID from developer.apple.com → Membership details |
   | `APPSTORE_API_KEY_ID` | the key's Key ID |
   | `APPSTORE_ISSUER_ID` | the Issuer ID |
   | `APPSTORE_API_PRIVATE_KEY` | the whole contents of the `.p8` file |

   `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are the ones the website
   deploy already uses.

### Releasing a build

GitHub → Actions → **iOS app** → **Run workflow**, with the version number.
It builds, signs and uploads to App Store Connect; after Apple finishes
processing (10–30 minutes) the build is under the app's **TestFlight** tab.
Add yourself as an internal tester and install it with the TestFlight app on
the iPhone or iPad. To publish, attach the build to a version on the App Store
tab, fill in the listing (screenshots, description, privacy answers, a sign-in
for the reviewer) and submit for review.

Pull requests that touch the app get a simulator build as a compile check.

### Working on it

```bash
npm run build:ios   # typecheck, build the bundle, copy it into ios/ (needs Node 24)
```

`ios/App/App/public` and the generated Capacitor config are not committed;
`build:ios` recreates them. Icon and launch image are in
`ios/App/App/Assets.xcassets`.

## Remaining gaps

1. **Teams aren't seasons.** A new season is a new team (e.g. "Boys Varsity
   2027"); there's no archive or carry-over of rosters yet.
