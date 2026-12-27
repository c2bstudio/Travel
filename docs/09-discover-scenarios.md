# Phase 1, Discover: scenarios, measurements and what is left

The screens and the "browser" checks below belong to the web app, which has since been removed. The server rules still apply.

## Scenarios

| Scenario | What the person sees | Checked by |
|---|---|---|
| Pick a category chip | Results for that category around the map centre | Browser |
| Change distance or a filter | The search runs again | Browser |
| Open now | Only places whose listed hours say they are open (India time) | API and unit tests |
| Open 24 hours | Only places listed as 24/7 | API test |
| Vegetarian (restaurants only) | Places marked vegetarian; the filter clears when you leave Restaurants | API test, browser |
| More than 20 results | "Showing 20 of N" and **Show more** | API test, browser |
| Nothing found | Advice, and **Search within 30 km** if not already at 30 km | Browser |
| Server unreachable | "Cannot reach the server" and **Try again** | Browser |
| Slow older search finishes late | Ignored; the newest search stays on screen | Code review |
| Use my location | Map moves there and searches | **Not tested** |
| Location refused or unavailable | "Move the map to where you are and search" | **Not tested** |
| Directions | Opens OpenStreetMap directions in a new tab | **Not tested** |
| Phone number listed | Tap to call; text that is not a phone number is dropped | API test |
| Hours in a form we do not read | Shown as written, never marked open or closed | Unit test |
| Add to trip without an open trip | "Open a trip under Trips first" | Code review |
| Too many searches (60 a minute) | "Too many requests, try again shortly" | Code review |
| Phone-sized screen | Map first, then search and results, no sideways scroll | Browser |

## What the data can and cannot do (Goa import, 22 December 2026)

About 5% of places list opening hours, about 200 restaurants are marked vegetarian, one place records parking and four chargers exist. So there is no parking filter, and **Open now** hides places that may well be open but list no hours. Public holidays are ignored.

## Speed on the local machine (60 runs each)

Slowest case: restaurants within 30 km, p95 36 ms (target 300 ms cached, 1.5 s uncached). No cache was added. Measure again on UAT hardware.

## Route

`GET /v1/discover?lat&lng&category&radius&q&limit&offset&open_now=1&open_24h=1&veg=1` returns `{places, total, nextOffset, attribution}`. `total` stops at 500.

## Left open for this phase

| Item | Needs |
|---|---|
| Google ratings, review counts, price level | API key with billing, spend limits |
| Staging speed and cost per search | UAT hosting |
| Weekly data refresh | A scheduler on the host; today `npm run import:osm` by hand |
| Keyboard and screen-reader pass by a person | Owner or tester |

Changed from the plan: paging uses an offset over the ranked list; no Redis cache.
