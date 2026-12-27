# Android app: implementation plan

Architecture: [17](17-mobile-architecture.md). Flows and screens: [18](18-user-flows.md). One phase, one pull request; you test each before the next starts. Numbers in brackets are screens.

## Phase 0: design (done)

Style D chosen, 33 screens.

## Phase 1: look, movement, account, encrypted session

| Step | Work | Where | Check |
|---|---|---|---|
| 1.1 | Envelope: build and open JWE, header rules | `packages/shared/src/envelope.ts` | unit test against `node:crypto` |
| 1.2 | Session key exchange and sealed requests and answers | `apps/api/src/envelope.ts`, `app.ts` | API tests: refusals for replay, stale time, wrong path, unknown key |
| 1.3 | Development key pair | `scripts/keys.mjs`, `npm run keys:new`, `.env.example` | secret scan clean |
| 1.4 | Phone side of the session | `apps/mobile/src/session.ts`, `api.ts` | sign-in on a device |
| 1.5 | Style D theme, font, buttons, fields, motion with reduced-motion | `src/theme.ts`, `src/ui/` | type check, screenshots |
| 1.6 | Navigation and floating bar with spoken labels | `App.tsx`, `src/nav/` | back button, sign-out |
| 1.7 | Splash, welcome, sign up, check email, sign in, forgot, preferences [01–07] | `src/screens/auth/` | flow 1 in document 18 |
| 1.8 | Loading, error and no-signal states [30, 32, 33] | `src/ui/` | airplane mode |

Trips, places and map keep their present screens inside the new bar until their phase.

**Done when:** a new account can be made and signed in on a phone, the sign-in request is unreadable in transit logs, a replayed request is refused, and `npm run check`, `test:api` and `test:db` pass.

### Testing a phase on a phone
Phone and computer on the same Wi-Fi. Test data only: apart from passwords and emails, traffic on this test setup is not encrypted.

```powershell
npm run db:up
```
On a fresh database, load the places first, or the phone has nothing to list:
```powershell
npm run import:osm
```
```powershell
npm run dev:lan
```
```powershell
npm run apk
```

Copy `apps/mobile/android/app/build/outputs/apk/debug/trailmate-phone.apk` to the phone and install it. Tap **Allow** if it asks to find nearby devices: without that Android can block the Wi-Fi connection. Build again if the computer's address changes.

## Phase 2: discover [08–14, 31]

Google map for Android (needs your key), list with pages of 20, search suggestions, filters, place page with Google details, reviews; Reanimated for sheets and the photo that grows into the header; phone location.
Server work: cursor pages on `/discover`; prove `/places/:id/google` with a real key.
**Done when:** a place opens with hours, rating and reviews, and lists scroll at 60 fps on your phone.

**Built:** explore, search with suggestions and recent places, ranked list with further pages, filters, place page, reviews with star counts, write, edit, delete and report, add to a trip, phone location, "Take me there" in Google Maps.
**Waiting for the Google keys:** the Google map screen, and Google rating, reviews and hours (the screens show them once the server has a key).
**Changed from the plan:** movement uses React Native's own animation, so Reanimated was not added. The bottom bar shows on the four tabs only.

### Phase 2 test list
| Do | Expect |
|---|---|
| Open Explore and allow location | Tiles; lists are measured from where you are |
| Refuse location | Lists are measured from Panaji |
| Open Food, scroll to the end | More places load; no repeats |
| Filters: 2 km and Vegetarian food, then Show | The count on the button matches the list |
| Search "ba", then press the keyboard's search key | Places while typing; towns after the press |
| Open a place, then Take me there | Google Maps opens with the place as the destination |
| Save, then Add to a trip | "Saved"; the place is in the trip |
| Write, edit and delete a review; try to leave half-written | Stars and counts change; a warning before leaving |
| Airplane mode, then open a list | A message with Try again; no crash |

## Phase 3: day plan, trips, money [15–22]

Day plan, trip list with balances, invite, bills with four split modes, settle up with a UPI link. Balances and UPI ids go through the encrypted session (sealed answers to reads).
**Done when:** two phones share a trip and settle it.

**Built:** trip list with balances, new trip with dates, join by code, trip screen with bill tiles, add bill (equal, amounts, shares, percent) with live shares, saved screen, people (invite code, guests, remove, leave, UPI id), settle up (UPI payment link, request, mark as paid), day plan (times, order, days, remove, whole day in Google Maps).

**Changed from the screens:** the invite code is long, not six letters (a short one could be guessed); drive times between stops are not shown (needs a paid routing service); the fingerprint lock on settle up comes with phase 5.

| # | Phase 3 test | Expected |
|---|---|---|
| 1 | Trips, Start or join, name, pick a start day and length, Create | The trip opens, "All even" |
| 2 | People, make an invite code, Share; join with it on a second phone | Both see the trip and each other |
| 3 | People, add a guest | They appear in the list |
| 4 | Add a bill, try each of the four splits | Shares update as you type; Save stays off until they add up |
| 5 | Tap a bill, void it | Crossed out, balances go back |
| 6 | Second phone saves a UPI id; first phone opens Settle up | "Pay with a UPI app" opens the UPI app with the amount |
| 7 | Mark as paid | Listed under "Paid back", balance changes |
| 8 | Day plan, Add a place, open it, Add to a trip | It is on the day you came from |
| 9 | Tap a stop: set time, earlier, later, other day, remove | The list follows |
| 10 | Start the day | Google Maps opens with the stops in order |
| 11 | Flight mode, add a bill | "Saved on this phone"; sent when the trip is opened online or "Try to connect" is pressed |

## Phase 4: offline [23, 24]

Encrypted offline file, outbox count, saved areas screen, emergency list.
**Done when:** the airplane-mode checks pass after a restart.

**Built:** the offline file is encrypted with a key in the phone's keystore; bills waiting to be sent are counted, with "Send now"; saved areas with size, resume and remove; emergency screen (112, then the nearest saved hospital, pharmacy, fuel and cash).

**Changed from the screens:** no police station in the emergency list (the place data has none; 112 reaches police).

| # | Phase 4 test | Expected |
|---|---|---|
| 1 | Offline map, zoom to a town, Save the area on screen | Listed with its size |
| 2 | Flight mode, close the app, open it | The area, its places, trips and Emergency still open |
| 3 | Emergency, Call 112 | The dialler opens with 112 (do not press call) |
| 4 | Flight mode, add a bill, open Offline map | "1 bill waiting to send"; flight mode off, Send now, "Sent." |

## Phase 5: profile and security [25–29]

Profile, saved places, app lock, devices, data download, deletion, credits; passkeys if the domain exists.

**Built:** profile with counts, saved places, travel preferences, fingerprint lock, change password, signed-in devices, sign out everywhere, data download to a folder you pick, delete account, photo credits.

**Changed from the screens:** passkeys are not in the app until there is a domain; travel preferences start blank; saved places are one list, not grouped by region.

| # | Phase 5 test | Expected |
|---|---|---|
| 1 | Security, turn on the fingerprint lock, close the app, open it | Locked screen asks for the fingerprint; moving between screens does not ask again; a minute away asks again |
| 2 | Sign in on a second phone, then Security | Both listed; Remove signs the other one out |
| 3 | Change password with a wrong current one, then the right one | Refused, then changed; old password no longer works |
| 4 | Download my data, pick a folder | trailmate-my-data.json is there |
| 5 | Delete account on a test account | Back to the welcome screen; sign-in fails |

**Changed after the first phone test:** the lock is asked when the app opens; the new password is typed twice; "Sign out other devices" keeps this phone signed in; the app's own dialog replaces the system alerts; Settle up shows how each balance adds up; trip dates can be added or changed later; a place already in a plan offers "Remove from" that trip; search suggests places nearby; the location question is explained first.

| # | Retest | Expected |
|---|---|---|
| 1 | Change password, typing the new one differently the second time | Save stays off; then it saves and this phone stays signed in |
| 2 | Sign in again with the new password after signing out | Accepted |
| 3 | Tap a bill, then Void this bill | The app's own dialog both times |
| 4 | Settle up, "How this adds up" | Each person's paid minus share equals what they get or owe |
| 5 | On a trip with no dates, Add dates | Dates show on the trip and in the day plan |
| 6 | Add a place to a trip, then Remove from it | The button changes each time; the plan matches |
| 7 | Day plan, Add a place | Suggestions for Sights, Food, Stays and Views before typing |

## Phase 6: release

Speed against the targets, security and accessibility review, certificate pinning, crash reporting, store listing, staged rollout.

**Done on this computer:** discover under load, 500 searches, 25 at once: median 98 ms, p95 138 ms, against a target of 300 ms (no network in the figure). Dependency audit: 4 moderate advisories in Expo tooling, accepted until the next Expo release.

**Security and accessibility pass:** the app no longer asks for shared storage access, and a release build will not ask to draw over other apps (a debug build still does). Backup is off and plain HTTP is allowed only in debug builds. Buttons and inputs have screen reader labels. To do before release: an upload signing key (builds are signed with the debug key), and the white text on orange (the "You owe" tag) is below the AA contrast target.

**Waiting:** pinning, crash reporting, store listing and rollout need the domain, hosting and Play account. Cold start on a real phone and a screen reader pass are still to do.

## Needed from you

| What | Blocks |
|---|---|
| Google billing and two keys | phase 2 |
| Domain and hosting | pinning, passkeys, real email, phase 6 |
| Google Play account | phase 6 |
| Final app name | phase 6 (the package id cannot change after release) |

## Checklist (tier 2), what this plan changes

The full list is [06](06-tier2-checklist.md). For the phone app:

| Area | Status |
|---|---|
| Ownership, requirements, flows | Done: documents 17 to 19; owner Prathap |
| API and data | Done for built routes; phase 1 adds `/session-key` |
| Authentication and authorization | Done on the server; app screens in phases 1 and 5 |
| Security and encryption | Phase 1 (envelope), 4 (offline file), 6 (pinning) |
| Rate limiting | Done in memory; Redis needs hosting |
| Reliability and observability | Needs hosting, phase 6 |
| Testing | Unit, API and database tests in place; phone checks are manual |
| Privacy | Export and deletion built; legal text waits for a lawyer |
| Penetration test | Accepted risk until before 10,000 monthly users, owner Prathap |
| Breach readiness | Runbook [13](13-runbook.md); exercise before release |
| Cost | [05](05-hosting-and-costs.md); Google capped at 220 calls a day |
| Assets and licences | Photo credits in the app; library licences checked as added |
