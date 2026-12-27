# Phase 3, group expenses: scenarios and what is left

The screens and the "browser" checks below belong to the web app, which has since been removed. The server rules still apply.

## Scenarios

| Scenario | Result | Checked by |
|---|---|---|
| Split equally, by shares, by percent or by exact amounts | Shares are computed on the server and add up to the bill to the paisa | Unit and API tests |
| Bill in USD, EUR, GBP, AED, SGD, THB or LKR | You type the rate; balances are in rupees; the bill shows both amounts and the rate | API test, browser |
| Foreign bill without a rate, or a rupee bill with one | Refused with the reason | API test, browser |
| The same bill sent twice (double tap, retry) | Saved once | API test |
| Same id with different content | "A different bill was already saved with this id" | API test |
| Wrong bill | Void it: it stays crossed out and leaves the balances | API test, browser |
| Who owes whom | Each person pays whoever paid for their share; only bills between the same two people are set off | Unit and API tests |
| Each payment shows its bills | The bills, and money already paid, add up to the amount | Unit and API tests |
| Mark as paid | Listed under "Payments made" with the date | API test, browser |
| Five people, 30 mixed bills, one voided, then settle | Every balance is exactly zero | API test |
| Pay by UPI | A link appears when the person being paid saved a UPI id | **Not tested** (needs a phone with a UPI app) |

## Rules

- Money is whole paise. Conversion uses integer arithmetic and rounds to the nearest paisa; each person's rupee share is divided so the shares add up exactly.
- Bills and payments are never edited or deleted.

## Route change

`POST /v1/trips/:id/expenses` also takes `currency` (default INR) and `rate` (rupees for one unit, required unless INR). The trip view adds `payments`, and each expense adds `currency`, `originalAmount`, `rate` and `shares`.

## Left open for this phase

| Item | Needs |
|---|---|
| Exchange rates filled in automatically | A rates service |
| Reason recorded when a bill is voided | A database change and a migration step, which the project does not have yet |
| Currencies without two decimals (JPY, KWD) | Not offered |
| Older than the latest 100 bills or payments | Paging; balances already include all of them |
| Phone app: currencies and payment history | Phase 4 |
