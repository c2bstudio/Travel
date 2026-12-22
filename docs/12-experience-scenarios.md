# The redesigned web app: screens, scenarios and what is left

## The path through the app

1. First visit: welcome, then four questions, one per screen (who travels, what you enjoy, budget, transport). Each can be skipped.
2. Create an account, or look around the map as a guest.
3. Home: counts, what you owe or are owed, shortcuts picked from your answers, your trips.
4. Explore: map with a search panel; selecting a result, a pin or a name on the map opens its details.
5. Trips: Plan, People, Expenses, Balances and Settings tabs.
6. Saved places and Profile.

Wide screens have a side menu; phones have a bottom bar.

## Scenarios

| Scenario | Result | Checked by |
|---|---|---|
| Answer the questions, then sign up | Answers wait in the browser and are saved to the account at first sign-in | Browser |
| An account that already has answers | The account's answers are kept | Code review |
| Guest opens Home, Trips, Saved or Profile | Sent to sign in | Code review |
| Place with no reviews, hours or phone | Says so, and leaves out the missing actions | Browser |
| Search a name or a town | Listings by name, plus towns and addresses from OpenStreetMap; choosing a town moves the map there | API test, browser |
| Type two or more letters | Matching listings appear without pressing Search; towns and addresses need Search | API test, browser |
| Some places have reviews | Well reviewed places come first and poorly reviewed last, with their stars in the list | API test |
| Location service busy or down | Listings still appear, with a note to try again | API test |
| Save, unsave, review, change and delete a review | Private to you; reviews show your first name only | API test, browser |
| Add a place to a trip and day from its details | Appears in that trip's plan | Browser |
| Select a name on the map with no listing | Name, kind and directions | Browser |
| Detailed map cannot load | Falls back to the plain map | **Not tested** |
| Reduced motion turned on | No animation | Code review |

## Map, day plan and photos

| Scenario | Expected | Checked by |
|---|---|---|
| Filter by opening, details or rating; sort | Only matching places, in the chosen order | API test |
| Press plus on a place card | Added to the chosen trip and day in the plan beside the map | Browser |
| Give a stop a time, reorder, remove | Saved for everyone on the trip | API test, browser |
| Place with a linked picture | That picture, with author and licence | Browser |
| Place without one | A photo taken within 500 m, marked "Nearby", or "No photo yet" | API test, browser |

## Accounts, privacy and the phone app

| Scenario | Expected | Checked by |
|---|---|---|
| Create an account without ticking the terms box | Asked to tick it; the server also refuses | API test, browser |
| Add a passkey, sign out, sign in with it | Signed in with no password | API test, browser with a virtual device |
| Use a passkey answer twice, or after removing the passkey | Refused | API test |
| Download my data | One file with your own records, no password data | API test, browser |
| Three people report a review | It is hidden and no longer counted | API test |
| Phone: close and reopen with no connection | Saved trips are shown | Android emulator |
| Phone: add a bill with no connection | Listed as waiting, sent once when online | Android emulator |
| Phone: save a map area, then go offline | Map and Emergency list still work after restarting | Android emulator |
| Phone: search saved places, call button, remove an area | Matches listed; dialler opens; area and places removed | **Not tested** |

## Design

daisyUI on Tailwind with a small-corner theme, Lucide icons, no emoji. The stylesheet is built from `apps/api/web/app.css` when the server starts (`npm run build:css -w @trailmate/api`).

## Left open

| Item | Needs |
|---|---|
| Google ratings, reviews and photos | A billed Google Maps key; Trailmate shows its own reviews instead |
| Photos | From Wikimedia Commons, which has few pictures of individual businesses. The browser loads them from Wikimedia. Store lookups in the database before real traffic |
| Listings outside Goa | Import that region (`npm run import:osm -- south,west,north,east`) |
| Moderating reviews | Three reports hide a review. No screen yet to check or restore a hidden one |
| Location search | Uses the free Nominatim service: the search words are sent to OpenStreetMap, at most one request a second. Replace it before real traffic |
| Detailed map | Served by OpenFreeMap, a free public service without a guarantee |
| Phone app | Earlier layout in the new colours, plus a Map tab |
