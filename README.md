# ShianIrish Corp Barcode Generator

A Google Apps Script web app for generating product and case barcodes.
Staff open the web app, enter a purpose, a product category and one or more
6-digit product codes. The app builds a 13-digit EAN-13 product barcode and a
14-digit ITF-14 case barcode for each code, saves the new items to Google
Sheets, and emails the result.

## Key features

- **GS1 EAN-13 product barcode** — built from the prefix `480374` plus the
  6-digit product code and a check digit (13 digits).
- **ITF-14 case barcode** — built from the prefix `1480374` plus the
  6-digit product code and a check digit (14 digits).
- **6-digit padding** — keyboard input is limited to digits, and cells such as
  `456` are normalized to `000456`, so numeric sheet cells still match text
  codes.
- **Duplicate protection** — the script reads the existing product codes from
  the sheet and appends only new codes. The check and the write share one
  script lock, so two requests cannot both treat a code as new. Plain-text
  cell format keeps leading zeros and blocks formula injection.
- **Replacement barcode workflow** — every item row has its own
  `Replacement?` checkbox. A checked row unlocks and requires an Old Code
  (6 digits). One request can mix new items and replacements.
- **Automated JSON sync payload** — when at least one code is new, a second
  email is sent to the sync address with a UTF-8 attachment
  `new_barcodes.json` (fields: `Timestamp`, `EmailAddress`, `Purpose`,
  `ProductCategory`, `ProductDescription`, `ProductCode`, `OldProductCode`,
  `RequestID`). The subject tag is `[SHIANIRISH-SYNC]`.
- **Instant in-memory Barcode Finder** — the second tab loads the product
  catalog once, then filters it in the browser by product code (and its
  6-digit padded form), product barcode, case barcode or description. Typing
  makes no server call. The tab is read-only.
- **Reference email** — every submitted item is listed in an HTML table to
  the requestor and the CC list. An email failure never fails a saved request.
- **Three themes** — Nordic (light, default), Obsidian (dark blue) and
  Crimson (red), plus an opt-in spotlight tutorial.

## Architecture

| File | Role |
|------|------|
| `Code.js` | Server code: config, `doGet`, validation, check-digit builders, duplicate check, sheet write, both emails, and the read-only catalog endpoint for Barcode Finder. |
| `Index.html` | The whole UI: inline CSS (three themes), form markup, all client-side JavaScript (validation, tabs, Barcode Finder, tutorial). |
| `appsscript.json` | Apps Script manifest: V8 runtime, timezone `Asia/Manila`, web app access `DOMAIN`. |

Runtime: Google Apps Script (V8) with an attached Google Sheet.
Plain ES5-style JavaScript, no build step, no npm packages, no external CDN
scripts. Google services only: `HtmlService`, `SpreadsheetApp`, `MailApp`,
`PropertiesService`, `Session`, `Utilities`, `LockService`.

### Sheet columns

The script appends one row per new item, 10 columns from A to J:

| Col | Value |
|-----|-------|
| 1 | timestamp |
| 2 | requestor email |
| 3 | purpose |
| 4 | category |
| 5 | product description |
| 6 | new product code (6 digits) |
| 7 | product barcode (EAN-13) |
| 8 | case barcode (ITF-14) |
| 9 | old product code, or `N/A` for a plain item |
| 10 | request ID (`REQ-yyyyMMdd-HHmmss`, Asia/Manila) |

Add a header row in row 1 (for example `Timestamp`, `Email`, `Purpose`,
`Category`, `Product Description`, `Product Code`, `Product Barcode`,
`Case Barcode`, `Old Code`, `Request ID`). Data starts at row 2.

## Setup

1. **Create a Google Sheet.**
   Make a new spreadsheet and add a tab named `Sheet1` (or any name you set
   in `SHEET_NAME`). Add the header row from the table above.
2. **Get the spreadsheet ID.**
   It is the long string between `/d/` and `/edit` in the sheet URL:
   `https://docs.google.com/spreadsheets/d/YOUR_GOOGLE_SHEET_ID/edit`.
3. **Create the Apps Script project.**
   In the sheet, open **Extensions > Apps Script**. Or create a standalone
   project and copy `Code.js`, `Index.html` and `appsscript.json` into it.
4. **Set the script properties.**
   In the Apps Script editor, open **Project Settings > Script properties**
   and add:
   - `SHEET_ID` = `YOUR_GOOGLE_SHEET_ID` (skip this if the script is bound to
     the sheet)
   - `SHEET_NAME` = `Sheet1` (optional, default `Sheet1`)
   - `CC_EMAILS` = comma-separated CC list (optional, default is the
     `DEFAULT_CC_EMAILS` constant in `Code.js`)

   In `Code.js`, set `DEFAULT_CC_EMAILS` and `SYNC_EMAIL_TO` to your own
   addresses. The placeholder `YOUR_DRIVE_FOLDER_ID` is only used if you add
   Drive storage to your own copy.
5. **Check the email settings.**
   Email 1 goes to the requestor plus the CC list. Email 2 goes to
   `SYNC_EMAIL_TO` with the JSON attachment. Both use the sender name
   `ShianIrish Corp Barcode Generator`.
6. **Deploy as a Web App.**
   Click **Deploy > New deployment > Select type: Web app**. Set
   **Execute as: Me** and **Who has access: Anyone within your organization**
   (or `Anyone` for a public demo). Authorize the requested scopes, then copy
   the web app URL.
7. **Optional: push with clasp.**
   Install `clasp`, log in, and link the project with your own
   `.clasp.json` (not included in this repository). Then run
   `clasp push` and `clasp deploy`.

The manifest uses `webapp.access: DOMAIN`, so only accounts in your Google
Workspace domain can open the app and the logged-in email is detected. Change
it to `ANYONE` only if you also change the identity logic.

## Privacy

All company names, emails, employee names, spreadsheet IDs and local paths
were replaced with placeholder values. No credentials or clasp config are
included. Review `Code.js` before you deploy and set your own addresses and
sheet settings.
