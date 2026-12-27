# Android app: user flows and screens

Screens are style D (Tropical Pop), in the order a person meets them. They are design mockups with sample data, not screenshots of the app. Where this document and a picture differ, this document is right.

Photos: Wikimedia Commons (Hsp wiki, CC BY-SA 4.0; iMahesh, CC BY-SA 4.0; Kondephy, CC BY-SA 4.0; Nanasur, CC BY-SA 3.0), cropped.

## The whole journey

```mermaid
flowchart LR
  A[Open] --> B[Account] --> C[Preferences] --> D[Discover] --> E[Plan] --> F[Travel with the group] --> G[Split and settle]
  D --> H[Save offline]
  H --> F
```

## 1. First open and account (phase 1)

```mermaid
flowchart LR
  Splash --> Welcome --> SignUp[Sign up] --> Check[Check email: enter code] --> Prefs[Preferences] --> Explore
  Welcome --> SignIn[Sign in] --> Prefs
  SignIn --> Check
  SignIn --> Forgot
```

<table><tr><td align="center" width="25%"><img src="screens/01-splash.jpg" width="195" alt="Splash"><br><sub>01. Splash</sub></td><td align="center" width="25%"><img src="screens/02-welcome.jpg" width="195" alt="Welcome"><br><sub>02. Welcome</sub></td><td align="center" width="25%"><img src="screens/03-signup.jpg" width="195" alt="Sign up"><br><sub>03. Sign up</sub></td><td align="center" width="25%"><img src="screens/04-checkmail.jpg" width="195" alt="Check email"><br><sub>04. Check email</sub></td></tr></table>
<table><tr><td align="center" width="25%"><img src="screens/05-signin.jpg" width="195" alt="Sign in"><br><sub>05. Sign in</sub></td><td align="center" width="25%"><img src="screens/06-forgot.jpg" width="195" alt="Forgot password"><br><sub>06. Forgot password</sub></td><td align="center" width="25%"><img src="screens/07-onboard.jpg" width="195" alt="Preferences"><br><sub>07. Preferences</sub></td></tr></table>

1. The splash shows while the app checks for a saved session.
2. Welcome offers a new account or sign in.
3. Sign up asks name, email, password and the age and terms tick. Strength is shown as a word: Weak (red), Good (amber), Strong (green).
4. The email carries a code. Pasting it with the password confirms the account and signs in. The sign-in screen has "I have a sign-up code" for someone who left this screen.
5. Sign in. The request is encrypted before it leaves the phone.
6. Forgot password sends a link; the new password is set on the reset page in the browser.
7. Four short questions, each can be skipped: who with, what you like, budget, how you move.

The fingerprint or passkey button on the mockup is left out until there is a domain.

| If | Then |
|---|---|
| Wrong email or password, or unconfirmed account | One message: "Email or password is incorrect" |
| Email already registered at sign up | Same "check your email" answer, so accounts cannot be probed |
| Weak password | Named reason under the field; button stays usable |
| Too many tries | "Too many requests", with the wait |
| No signal | "Cannot reach the server", fields kept |
| Encrypted session expired | Renewed and resent once, unseen |
| Signed in before and offline | Opens straight into the app |

## 2. Discover a place (phase 2)

```mermaid
flowchart LR
  Explore --> List --> Place
  Explore --> Search --> Place
  List --> Filters --> List
  Place --> Reviews --> Write[Write a review]
  Place --> Maps[Directions in Google Maps]
  Place --> Plan[Add to day plan]
```

<table><tr><td align="center" width="25%"><img src="screens/08-explore.jpg" width="195" alt="Explore"><br><sub>08. Explore</sub></td><td align="center" width="25%"><img src="screens/09-list.jpg" width="195" alt="List"><br><sub>09. List</sub></td><td align="center" width="25%"><img src="screens/10-search.jpg" width="195" alt="Search"><br><sub>10. Search</sub></td><td align="center" width="25%"><img src="screens/11-filters.jpg" width="195" alt="Filters"><br><sub>11. Filters</sub></td></tr></table>
<table><tr><td align="center" width="25%"><img src="screens/12-place.jpg" width="195" alt="Place"><br><sub>12. Place</sub></td><td align="center" width="25%"><img src="screens/13-reviews.jpg" width="195" alt="Reviews"><br><sub>13. Reviews</sub></td><td align="center" width="25%"><img src="screens/14-writereview.jpg" width="195" alt="Write a review"><br><sub>14. Write a review</sub></td></tr></table>

1. Explore opens on categories and nearby picks.
2. The list is ranked by our score, with distance and hours.
3. Search suggests places as you type.
4. Filters: distance, open now, rating, vegetarian, wheelchair, phone.
5. A place shows hours, distance, rating, then Google details when available, and directions.
6. Reviews from Google (live, with credit) and from travellers.
7. One review per person per place; it can be edited, deleted or reported.

| If | Then |
|---|---|
| Location refused | Search by place name instead |
| Nothing matches | Screen 31, with a wider search |
| Google has no match or the daily limit is used | Our own data only, no error |
| Hours not understood | Neither open nor closed is claimed |

## 3. Plan and travel as a group (phase 3)

```mermaid
flowchart LR
  Trips --> New[New or join] --> Invite
  Trips --> Trip[Trip money] --> Bill[Add a bill] --> Saved --> Trip
  Trip --> Settle[Settle up] --> UPI[UPI app]
  Trip --> Plan[Day plan]
```

<table><tr><td align="center" width="25%"><img src="screens/15-plan.jpg" width="195" alt="Day plan"><br><sub>15. Day plan</sub></td><td align="center" width="25%"><img src="screens/16-trips.jpg" width="195" alt="Trips"><br><sub>16. Trips</sub></td><td align="center" width="25%"><img src="screens/17-newtrip.jpg" width="195" alt="New or join"><br><sub>17. New or join</sub></td><td align="center" width="25%"><img src="screens/18-members.jpg" width="195" alt="Invite"><br><sub>18. Invite</sub></td></tr></table>
<table><tr><td align="center" width="25%"><img src="screens/19-trip.jpg" width="195" alt="Trip money"><br><sub>19. Trip money</sub></td><td align="center" width="25%"><img src="screens/20-addbill.jpg" width="195" alt="Add a bill"><br><sub>20. Add a bill</sub></td><td align="center" width="25%"><img src="screens/21-saved_ok.jpg" width="195" alt="Bill saved"><br><sub>21. Bill saved</sub></td><td align="center" width="25%"><img src="screens/22-settle.jpg" width="195" alt="Settle up"><br><sub>22. Settle up</sub></td></tr></table>

1. The day plan orders places by day, with visit times.
2. Trips lists each trip with what you owe or get.
3. Start a trip or join with an invite code.
4. The invite works once and expires. Guests without the app can be added.
5. Trip money shows your position and the bills.
6. A bill is split equally, by shares, by percent or by exact amounts.
7. Saved.
8. Settle up shows each direct payment with its bills and opens the UPI app; the person marks it paid.

| If | Then |
|---|---|
| Offline when adding a bill | Kept on the phone and sent later, once |
| The server refuses a queued bill | Named, so it can be entered again |
| Removing someone with bills | Refused |
| Wrong bill | Voided and entered again; the record stays |

## 4. Offline and emergency (phase 4)

```mermaid
flowchart LR
  Offline[Offline map] --> Save[Save this area]
  Offline --> Emergency
```

<table><tr><td align="center" width="25%"><img src="screens/23-offline.jpg" width="195" alt="Offline map"><br><sub>23. Offline map</sub></td><td align="center" width="25%"><img src="screens/24-emergency.jpg" width="195" alt="Emergency"><br><sub>24. Emergency</sub></td></tr></table>

1. Save the area on screen; its map and places stay on the phone.
2. Emergency lists the nearest hospital, police, fuel and cash machine, with a button to call.

| If | Then |
|---|---|
| Download interrupted | Shown as unfinished, can be retried |
| No saved area and no signal | Says so and still offers the 112 call |

## 5. Profile and account (phase 5)

```mermaid
flowchart LR
  Me[Profile] --> Saved
  Me --> Security --> Delete[Delete account]
  Me --> Credits
```

<table><tr><td align="center" width="25%"><img src="screens/25-profile.jpg" width="195" alt="Profile"><br><sub>25. Profile</sub></td><td align="center" width="25%"><img src="screens/26-saved.jpg" width="195" alt="Saved places"><br><sub>26. Saved places</sub></td><td align="center" width="25%"><img src="screens/27-security.jpg" width="195" alt="Security"><br><sub>27. Security</sub></td><td align="center" width="25%"><img src="screens/28-remove.jpg" width="195" alt="Delete account"><br><sub>28. Delete account</sub></td></tr></table>
<table><tr><td align="center" width="25%"><img src="screens/29-credits.jpg" width="195" alt="Photo credits"><br><sub>29. Photo credits</sub></td></tr></table>

1. Profile: saved places, preferences, security, data download, sign out.
2. Saved places by region.
3. Security: app lock, passkeys, password, signed-in devices.
4. Deletion asks for the password and says what stays.
5. Photo credits.

| If | Then |
|---|---|
| Signing out with unsent bills | Warns first |
| Wrong current password | Stays signed in, says it is wrong |

## 6. States used everywhere (from phase 1)

<table><tr><td align="center" width="25%"><img src="screens/30-loading.jpg" width="195" alt="Loading"><br><sub>30. Loading</sub></td><td align="center" width="25%"><img src="screens/31-nothing.jpg" width="195" alt="Nothing found"><br><sub>31. Nothing found</sub></td><td align="center" width="25%"><img src="screens/32-nosignal.jpg" width="195" alt="No signal"><br><sub>32. No signal</sub></td><td align="center" width="25%"><img src="screens/33-error.jpg" width="195" alt="Error"><br><sub>33. Error</sub></td></tr></table>

Loading shows the shape of the content. Empty screens offer the next action. Errors say what happened and keep what was typed.
