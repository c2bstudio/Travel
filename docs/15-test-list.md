# Test list

Note what you did, what you expected and what happened. A screenshot helps.

## Start

In the project folder, with Docker Desktop open:

```powershell
npm run db:up
```
```powershell
npm run dev
```

Open http://localhost:8787. Confirmation links for new accounts appear in the `npm run dev` window; no email is sent yet. A confirmed test account is in `test-login.local.txt` in the project folder (this computer only, never committed). Places are loaded for Goa and Varkala on this computer. On a fresh copy of the project, run `npm ci` first and `npm run import:osm` after `db:up`. That loads Goa only; for Varkala (test 4) also run `npm run import:osm -- 8.69,76.67,8.81,76.77`.

## Web

| # | Do | Should happen |
|---|---|---|
| 1 | Create an account without ticking the terms box, then tick it | Asked to tick it, then told to check your email |
| 2 | Open the link from the console, sign in | Onboarding questions, then Home |
| 3 | Profile: add a passkey, sign out, "Sign in with a passkey" | Signed in without typing a password |
| 4 | Explore: type "Varkala", pick it from the list | Map moves there, place cards along the bottom |
| 5 | Try the filters and each sort order | List changes to match; "Has a website" may show nothing |
| 6 | Open a place, write a review, reload | Review and rating shown |
| 7 | Press + on two places, give them times, reorder | Day plan updates; "Start the day" opens Google Maps |
| 8 | Trips: invite a second account (private window) | It joins with the code; the code works once |
| 9 | Add bills with each split mode, one in another currency | Balances add up; "who pays whom" is sensible |
| 10 | Void a bill | Crossed out, balances recalculate |
| 11 | With a second account, report a review | "Reported". Three different accounts hide it |
| 12 | Profile: download my data | A file with your own records |
| 13 | Narrow the window to phone width | Nothing cut off or scrolling sideways |
| 14 | Profile: delete the second account | Gone; shared bills show "Former member" |

## Android phone

`trailmate-phone.apk` is already built on this computer. To build it again, follow "The real app, with offline maps" in the README, add `-PreactNativeArchitectures=arm64-v8a` to the `gradlew` command, then install `app-debug.apk` from the same folder in place of `trailmate-phone.apk` below.

Connect the phone with USB debugging on, keep `npm run dev` running, then:

```powershell
adb install -r apps/mobile/android/app/build/outputs/apk/debug/trailmate-phone.apk
```
```powershell
adb reverse tcp:8787 tcp:8787
```

If Android asks to let Trailmate find nearby devices, either answer is fine when the app is installed this way.

| # | Do | Should happen |
|---|---|---|
| 1 | Sign in with your web account | Your trips are listed |
| 2 | Open a trip, then turn on airplane mode, close and reopen the app | The trip still shows, marked as the last copy |
| 3 | Add a bill while offline | Listed under "Waiting to be sent" |
| 4 | Turn airplane mode off, press "Try to connect" | Bill appears once, here and on the web |
| 5 | Map tab: zoom to a town, "Save this area for offline" | Progress, then "Saved" |
| 6 | Airplane mode again, open Map | Map draws; search and Emergency list work |
| 7 | Press "Call" on an Emergency entry that has a number | Dialler opens with the number |
| 8 | Remove the saved area | Area and its place list disappear |

Airplane mode does not cut the USB connection the app uses to reach your computer. To go fully offline also run `adb reverse --remove-all`, or unplug the cable. Before step 4, plug in again and run `adb reverse tcp:8787 tcp:8787`.

## Not there yet

Google ratings and sign-in, real email, a hosted test and live copy, iPhone, passkeys on the phone, a screen to check hidden reviews.
