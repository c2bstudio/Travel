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

No email is sent yet: the code for a new account and the password reset link appear in the `npm run dev` window. A confirmed test account is in `test-login.local.txt` in the project folder (this computer only, never committed). Places are loaded for Goa and Varkala on this computer. On a fresh copy of the project, run `npm ci` first and `npm run import:osm` after `db:up`. That loads Goa only; for Varkala also run `npm run import:osm -- 8.69,76.67,8.81,76.77`.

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
| 0a | Create an account, then paste the code from the `npm run dev` window with your password | Signed in |
| 0b | Press "Read the terms" and "Read the privacy notice" on the sign-up screen | Each opens in the browser |
| 0c | Press "Forgot password?", open the printed link, set a new password | The page says it changed; the old password no longer signs in |
| 1 | Sign in | Your trips are listed |
| 2 | Open a trip, then turn on airplane mode, close and reopen the app | The trip still shows, marked as the last copy |
| 3 | Add a bill while offline | Listed under "Waiting to be sent" |
| 4 | Turn airplane mode off, press "Try to connect" | Bill appears once |
| 5 | Map tab: zoom to a town, "Save this area for offline" | Progress, then "Saved" |
| 6 | Airplane mode again, open Map | Map draws; search and Emergency list work |
| 7 | Press "Call" on an Emergency entry that has a number | Dialler opens with the number |
| 8 | Remove the saved area | Area and its place list disappear |

Airplane mode does not cut the USB connection the app uses to reach your computer. To go fully offline also run `adb reverse --remove-all`, or unplug the cable. Before step 4, plug in again and run `adb reverse tcp:8787 tcp:8787`.

## Not there yet

Google ratings and sign-in, real email, a hosted test and live copy, iPhone, passkeys on the phone, a screen to check hidden reviews.
