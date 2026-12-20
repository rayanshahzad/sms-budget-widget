# SMS Budget Widget

A weekly budget widget for iPhone that logs your card spending from bank text messages into your own Google Sheet. It was built with Claude and runs as a Claude widget on the Home Screen, the Lock Screen and in Control Center.

It is set up for banks in Saudi Arabia (SAR, English and Arabic texts, mada, Visa, Apple Pay, SADAD), and works with other currencies by changing one line. It reads purchases, bills, ATM withdrawals, transfers and refunds.

## How it works

```
Bank text ──► iPhone Shortcuts automation ──► Google Apps Script ──► Google Sheet ◄── Widget
```

1. Your bank texts you after a purchase.
2. A Shortcuts automation on your iPhone sends the text to a small script in your Google Sheet.
3. The script reads the amount, the store and the time, and adds a row to the **Log** tab.
4. The widget reads the sheet and shows how much of this week's budget is left, each day of the week and the month so far.

No app can read your text messages on iOS, so the Shortcuts automation is what forwards each bank text. Everything stays in your own Google account.

## What you need

* An iPhone or iPad with iOS 26.4 or later
* The newest Claude app
* A Google account

## Step 1: the sheet and the script

1. Create a new Google Sheet (go to sheets.new) and name it **Spending log**.
2. Open **Extensions > Apps Script**. Delete what is there and paste everything from [`apps-script/Code.gs`](apps-script/Code.gs).
3. If your bank doesn't use SAR, set `CURRENCY` to how your bank writes it, for example `['USD', '$']`, `['AED', 'Dhs']` or `['PKR', 'Rs']`.
4. Optional: put your name in `OWN_NAMES` as your bank writes it, in capitals, for example `['AHMED']`. Transfers to your own accounts then stay out of your budget.
5. Save, pick **setup** from the function list and press **Run**. Allow access when Google asks. This makes the Log tab.
6. Optional: run **testParse** and check the log shows two purchases.
7. Press **Deploy > New deployment**, choose **Web app**, set **Execute as: Me** and **Who has access: Anyone**, then **Deploy**.
8. Copy the **Web app URL**. It ends in `/exec`.
9. Open that URL in Safari. You should see `"status":"ok"`.

Keep this URL private. Anyone who has it can read and add rows to your log.

If you change the script later, use **Deploy > Manage deployments > Edit > Version: New version**. The URL stays the same.

## Step 2: the bank texts automation

In the **Shortcuts** app, go to **Automation > New Automation > Message**.

1. Leave **Sender** empty (many banks text from a name, not a number).
2. Set **Message Contains** to the currency word in your bank's texts, such as `SAR`, `USD` or `PKR`. If your bank writes ريال, make a second automation for that.
3. Choose **Run Immediately**.
4. Add **Get Current Location** (optional, saves a map link with each spend).
5. Add **Get Contents of URL** with your `/exec` URL. Open its options:
   * **Method:** POST
   * **Request Body:** JSON
   * Add these fields:

     | Field | Type | Value |
     |---|---|---|
     | `text` | Text | Shortcut Input, then tap it and pick **Content** |
     | `source` | Text | `Bank SMS` |
     | `lat` | Text | Current Location, then **Latitude** |
     | `lon` | Text | Current Location, then **Longitude** |

6. Optional while testing: add **Show Notification** with **Contents of URL**, so each run shows the script's reply.

To test, ask a friend to text you this, or send it to yourself:

```
POS Purchase
Visa card: **1234
Amount: 1.00 SAR
At: TEST SHOP
2026-12-20 12:00
```

The reply should be `logged 1.00 at TEST SHOP`. Delete the test row afterwards. Testing with the play button in the editor always says `skipped: no amount`, because that run has no message.

## Step 3 (optional): log a spend by hand

Make a shortcut called **Log spend**: **Ask for Input** (Number), then **Get Contents of URL** to your `/exec` URL, POST, JSON, with fields `amount` (the Provided Input), `store` (optional text) and `source` (`Manual`). Add it to your Home Screen or the Action button.

An **Apple Pay** automation in Shortcuts (Wallet, Transaction) can send `amount` and `store` the same way. If the bank text for the same purchase arrives within 15 minutes, the script counts it once.

## Step 4: the widget

The widget is in [`widget/`](widget). It works on its own too: without a sheet, its buttons and keypad keep a log on your phone.

To connect it to your sheet:

1. Open a new chat in the Claude app on your iPhone.
2. Attach [`widget/widget.js`](widget/widget.js) and [`widget/widget.json`](widget/widget.json).
3. Ask: *"Make this an iPhone widget. Set WEB to my web app URL and SHEET_URL to my sheet link."* and paste both.
4. Add Claude's **Widgets** to your Home Screen and choose **Weekly Budget**.

Claude widgets are new, so these steps may change as the app does.

The widget refreshes about every 30 minutes, when iOS allows it. Tap the arrow at the top right to refresh at once.

## What counts toward the budget

| Text | Where it goes |
|---|---|
| Card and Apple Pay purchases | Log |
| SADAD and other bills | Log |
| ATM withdrawals | Log |
| Transfers to other people | Log |
| Refunds | Log, as a negative amount |
| Salary, deposits and incoming transfers | Other tab |
| Transfers to your own accounts (`OWN_NAMES`) | Other tab |
| Texts the script can't read | Other tab, with the full text |
| OTP codes and texts that aren't from a bank | Not stored |

If a real purchase lands on the Other tab as **Unclear**, open an issue with the text (hide your card and account digits) so the parser can learn that format.

## Change it to fit you

In `widget/widget.js`:

* `START_MONTHLY`: your monthly budget (2000 by default). The weekly budget is this times 12 over 52.
* `CUR`: the currency shown on the widget, such as `"USD"`.
* `AMOUNTS`: the quick spend buttons.
* `WEEK_START`: 0 for Sunday, 1 for Monday.
* `SHEET_TZ_HOURS`: your time zone's offset from UTC (3 for Saudi Arabia).

In `apps-script/Code.gs`:

* `CURRENCY`: how your bank writes its currency.
* `TZ`: your time zone.
* `OWN_NAMES`: your name for transfers between your own accounts.

## Privacy

Your texts go only from your iPhone to your own Google Sheet. The script keeps the amount, store, time and an optional location, and only stores the full text of messages it can't read. Nothing is sent anywhere else.

## License

MIT. See [LICENSE](LICENSE).

Made by [Rayan Shahzad](https://github.com/rayanshahzad).
