// ==========================================
// 0. CONFIG
// ==========================================
var DEFAULT_CC_EMAILS = "admin@shianirish.com, sync@shianirish.com";
var DEFAULT_SHEET_NAME = "Sheet1";
var TIME_ZONE = "Asia/Manila";

// Power Automate sync (email 2). New codes only, no CC.
var SYNC_EMAIL_TO = "sync@shianirish.com";
var SYNC_EMAIL_SUBJECT_PREFIX = "[SHIANIRISH-SYNC] New Barcode Registration - ";
var SYNC_ATTACHMENT_NAME = "new_barcodes.json";

// Column positions in the target sheet (1 = A)
var COL_TIMESTAMP = 1;
var COL_EMAIL = 2;
var COL_PURPOSE = 3;
var COL_CATEGORY = 4;
var COL_DESCRIPTION = 5;
var COL_PRODUCT_CODE = 6;
var COL_PRODUCT_BARCODE = 7;
var COL_CASE_BARCODE = 8;
var COL_OLD_CODE = 9;
var COL_REQUEST_ID = 10;

// Optional Script Properties (Project Settings > Script properties). All are optional:
//   CC_EMAILS  - comma-separated CC list (overrides DEFAULT_CC_EMAILS)
//   SHEET_ID   - spreadsheet ID (only needed if this script is NOT bound to the sheet)
//   SHEET_NAME - tab name to write to (defaults to DEFAULT_SHEET_NAME)

// ==========================================
// 1. SERVE THE WEB APP & GET USER INFO
// ==========================================
function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('ShianIrish Corp Barcode Generator')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function getActiveUserEmail() {
  return Session.getActiveUser().getEmail();
}

// ==========================================
// 2. HELPERS
// ==========================================
function escapeHtml_(value) {
  return String(value === null || value === undefined ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getTargetSheet_() {
  var props = PropertiesService.getScriptProperties();
  var sheetId = props.getProperty("SHEET_ID");
  var sheetName = props.getProperty("SHEET_NAME") || DEFAULT_SHEET_NAME;

  var spreadsheet = sheetId ? SpreadsheetApp.openById(sheetId) : SpreadsheetApp.getActiveSpreadsheet();
  if (!spreadsheet) {
    throw new Error("No target spreadsheet found. Bind this script to the sheet, or set the SHEET_ID script property.");
  }
  var sheet = spreadsheet.getSheetByName(sheetName);
  if (!sheet) {
    throw new Error("Sheet tab \"" + sheetName + "\" was not found in the target spreadsheet.");
  }
  return sheet;
}

// Trimmed text of a cell value, so codes compare as strings.
// A numeric cell (for example 123 instead of "000123") is padded back to 6 digits.
function normalizeCode_(value) {
  var text = String(value === null || value === undefined ? "" : value).trim();
  if (/^\d{1,6}$/.test(text)) {
    text = ("000000" + text).slice(-6);
  }
  return text;
}

// Map of every Product Code already stored in the sheet, keyed by trimmed text.
// The header row is harmless: "Product Code" is not a 6-digit code.
function getExistingProductCodes_(sheet) {
  var existing = {};
  var lastRow = sheet.getLastRow();
  if (lastRow < 1) { return existing; }

  var values = sheet.getRange(1, COL_PRODUCT_CODE, lastRow, 1).getValues();
  for (var i = 0; i < values.length; i++) {
    var code = normalizeCode_(values[i][0]);
    if (code) { existing[code] = true; }
  }
  return existing;
}

// EAN-13 (12-digit base: weights 1,3,1,3...)
function buildProductBarcode_(code) {
  var base = "480374" + code;
  var odd = 0, even = 0;
  for (var i = 0; i < 12; i++) {
    var n = parseInt(base.charAt(i), 10);
    if ((i + 1) % 2 !== 0) { odd += n; } else { even += n; }
  }
  var check = (10 - ((odd + (3 * even)) % 10)) % 10;
  return base + check;
}

// ITF-14 / GTIN-14 (13-digit base: weights 3,1,3,1...)
function buildCaseBarcode_(code) {
  var base = "1480374" + code;
  var odd = 0, even = 0;
  for (var i = 0; i < 13; i++) {
    var n = parseInt(base.charAt(i), 10);
    if ((i + 1) % 2 !== 0) { odd += n; } else { even += n; }
  }
  var check = (10 - (((3 * odd) + even) % 10)) % 10;
  return base + check;
}

// ==========================================
// 3. PROCESS BARCODE REQUEST FROM WEB APP
// ==========================================
function processBarcodeRequest(formData) {
  var ccSource = PropertiesService.getScriptProperties().getProperty("CC_EMAILS") || DEFAULT_CC_EMAILS;

  var requestorEmail = Session.getActiveUser().getEmail();
  if (!requestorEmail) {
    throw new Error("Unable to detect your @shianirish.com email. Please make sure you are logged into your company Google account.");
  }

  // Exclude requestor from CC list (case-insensitive)
  var ccEmails = ccSource.split(",")
    .map(function(email) { return email.trim(); })
    .filter(function(email) {
      return email !== "" && email.toLowerCase() !== requestorEmail.toLowerCase();
    })
    .join(", ");

  var purpose = String(formData.purpose || "").trim();
  var category = String(formData.category || "").trim();
  // Each row has its own replacement switch, so one request can mix both kinds of item.
  // Older clients sent one isReplacement flag for the whole request; keep that as a fallback.
  var legacyIsReplacement = formData.isReplacement === true;
  var items = formData.items || [];

  if (!purpose || !category) {
    throw new Error("Please fill in both Purpose and Product Category.");
  }

  if (items.length === 0) {
    throw new Error("Please add at least one product item.");
  }

  // Validate items & check for duplicates
  var digitsOnlyRegex = /^\d+$/;
  var uniqueDescriptions = [];
  var uniqueProductCodes = [];

  for (var i = 0; i < items.length; i++) {
    var desc = String(items[i].description || "").trim();
    var code = String(items[i].code || "").trim();
    var rowIsReplacement = items[i].replacement === undefined
      ? legacyIsReplacement
      : (items[i].replacement === true);
    var oldCode = rowIsReplacement ? String(items[i].oldCode || "").trim() : "";

    if (!desc || !code) {
      throw new Error("Item " + (i + 1) + ": Both Product Description and Product Code are required.");
    }
    if (!digitsOnlyRegex.test(code) || code.length !== 6) {
      throw new Error("Item " + (i + 1) + ": Product Code \"" + code + "\" must be exactly 6 digits.");
    }
    if (rowIsReplacement) {
      if (!oldCode || !digitsOnlyRegex.test(oldCode) || oldCode.length !== 6) {
        throw new Error("Item " + (i + 1) + ": Old Product Code must be exactly 6 digits.");
      }
      if (oldCode === code) {
        throw new Error("Item " + (i + 1) + ": New Product Code and Old Product Code cannot be the same (" + code + ").");
      }
    }
    if (uniqueDescriptions.indexOf(desc.toLowerCase()) > -1) {
      throw new Error("Duplicate Product Description found: \"" + desc + "\".");
    }
    if (uniqueProductCodes.indexOf(code) > -1) {
      throw new Error("Duplicate Product Code found: \"" + code + "\".");
    }

    uniqueDescriptions.push(desc.toLowerCase());
    uniqueProductCodes.push(code);
  }

  // Generate Timestamp & Request ID (e.g., REQ-20261203-222615)
  var timestamp = new Date();
  var requestId = "REQ-" + Utilities.formatDate(timestamp, TIME_ZONE, "yyyyMMdd-HHmmss");
  var timestampText = Utilities.formatDate(timestamp, TIME_ZONE, "yyyy-MM-dd HH:mm:ss");

  // Build every item once: barcode numbers and the values used by the sheet, the email and the JSON.
  var prepared = [];
  for (var n = 0; n < items.length; n++) {
    var currentDesc = String(items[n].description).trim();
    var rawCode = normalizeCode_(items[n].code);
    var preparedIsReplacement = items[n].replacement === undefined
      ? legacyIsReplacement
      : (items[n].replacement === true);
    var rawOldCode = preparedIsReplacement ? normalizeCode_(items[n].oldCode) : "N/A";

    prepared.push({
      description: currentDesc,
      code: rawCode,
      oldCode: rawOldCode,
      isReplacement: preparedIsReplacement,
      prodBarcode: buildProductBarcode_(rawCode),
      caseBarcode: buildCaseBarcode_(rawCode),
      isNew: false
    });
  }

  // Duplicate check and sheet write happen under one lock, so two requests cannot
  // both treat the same code as new.
  var rowsToInsert = [];
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sheet = getTargetSheet_();
    var existingCodes = getExistingProductCodes_(sheet);

    for (var p = 0; p < prepared.length; p++) {
      prepared[p].isNew = !existingCodes.hasOwnProperty(prepared[p].code);
    }

    // Append ONLY the new codes, with the full 10-column schema.
    for (var q = 0; q < prepared.length; q++) {
      if (!prepared[q].isNew) { continue; }
      rowsToInsert.push([
        timestamp,
        requestorEmail,
        purpose,
        category,
        prepared[q].description,
        prepared[q].code,
        prepared[q].prodBarcode,
        prepared[q].caseBarcode,
        prepared[q].oldCode,
        requestId
      ]);
    }

    if (rowsToInsert.length > 0) {
      var startRow = sheet.getLastRow() + 1;
      // Plain-text format keeps leading zeros and stops values such as "=1+1" from being treated as formulas
      sheet.getRange(startRow, COL_EMAIL, rowsToInsert.length, 9).setNumberFormat("@");
      sheet.getRange(startRow, COL_TIMESTAMP, rowsToInsert.length, 10).setValues(rowsToInsert);
      SpreadsheetApp.flush();
    }
  } finally {
    lock.releaseLock();
  }

  var newItems = [];
  var existingItems = [];
  var results = [];
  for (var r = 0; r < prepared.length; r++) {
    if (prepared[r].isNew) { newItems.push(prepared[r]); } else { existingItems.push(prepared[r]); }
    results.push({
      description: prepared[r].description,
      code: prepared[r].code,
      oldCode: prepared[r].oldCode,
      prodBarcode: prepared[r].prodBarcode,
      caseBarcode: prepared[r].caseBarcode,
      isNew: prepared[r].isNew
    });
  }

  // ==== EMAIL 1: reference email, all submitted items, requestor + existing CC list ====
  // The duplicate check still runs, but this email does not show the new/existing status.
  var cell = "padding: 8px;";
  var cellMono = "padding: 8px; font-family: monospace; font-weight: bold;";

  // Show the Old Code column only when at least one row is a replacement.
  var showOldCodeColumn = false;
  for (var o = 0; o < prepared.length; o++) {
    if (prepared[o].isReplacement) { showOldCodeColumn = true; break; }
  }

  var emailItemsHtml = "";

  for (var e = 0; e < prepared.length; e++) {
    var item = prepared[e];
    emailItemsHtml += "<tr style='border-bottom: 1px solid #ddd;'>" +
                        "<td style='" + cell + "'>" + escapeHtml_(item.description) + "</td>" +
                        "<td style='" + cell + "'>" + escapeHtml_(item.code) + "</td>" +
                        (showOldCodeColumn ? "<td style='" + cell + "'>" + escapeHtml_(item.isReplacement ? item.oldCode : "—") + "</td>" : "") +
                        "<td style='" + cellMono + "'>" + escapeHtml_(item.prodBarcode) + "</td>" +
                        "<td style='" + cellMono + "'>" + escapeHtml_(item.caseBarcode) + "</td>" +
                      "</tr>";
  }

  var tableHeaderHtml = "<th style='padding: 8px;'>Description</th>" +
                        "<th style='padding: 8px;'>Product Code</th>" +
                        (showOldCodeColumn ? "<th style='padding: 8px;'>Old Code</th>" : "") +
                        "<th style='padding: 8px;'>Product Barcode</th>" +
                        "<th style='padding: 8px;'>Case Barcode</th>";

  // The rows are already saved at this point, so an email failure must not look like a failed request.
  var emailSent = true;
  var emailError = "";
  try {
    var htmlBody = "<h3>Your barcodes have been generated.</h3>" +
                   "<p><strong>Purpose:</strong> " + escapeHtml_(purpose) + "<br/><strong>Category:</strong> " + escapeHtml_(category) + "</p>" +
                   "<table style='width:100%; border-collapse: collapse; text-align: left;'>" +
                     "<thead><tr style='background-color: #f2f2f2;'>" + tableHeaderHtml + "</tr></thead>" +
                     "<tbody>" + emailItemsHtml + "</tbody>" +
                   "</table><br/>";

    var mailOptions = {
      to: requestorEmail,
      subject: "[BARCODE GENERATOR] - Successful!",
      htmlBody: htmlBody,
      name: "ShianIrish Corp Barcode Generator",
      noReply: true
    };
    if (ccEmails) { mailOptions.cc = ccEmails; }
    MailApp.sendEmail(mailOptions);
  } catch (mailErr) {
    emailSent = false;
    emailError = String(mailErr && mailErr.message ? mailErr.message : mailErr);
    console.error("Reference email failed for " + requestId + ": " + emailError);
  }

  // ==== EMAIL 2: Power Automate sync, new codes only, no CC ====
  // ProductBarcode and CaseBarcode are left out on purpose: the Excel sheet keeps its own formulas.
  var syncEmailSent = false;
  var syncEmailError = "";
  if (newItems.length > 0) {
    try {
      var syncRecords = [];
      for (var s = 0; s < newItems.length; s++) {
        syncRecords.push({
          Timestamp: timestampText,
          EmailAddress: requestorEmail,
          Purpose: purpose,
          ProductCategory: category,
          ProductDescription: newItems[s].description,
          ProductCode: newItems[s].code,
          OldProductCode: newItems[s].oldCode,
          RequestID: requestId
        });
      }

      var jsonBlob = Utilities.newBlob(JSON.stringify(syncRecords, null, 2), "application/json", SYNC_ATTACHMENT_NAME);
      MailApp.sendEmail({
        to: SYNC_EMAIL_TO,
        subject: SYNC_EMAIL_SUBJECT_PREFIX + requestId,
        body: "New barcode registration for " + requestId + ". " + syncRecords.length + " new code(s). The JSON file is attached.",
        name: "ShianIrish Corp Barcode Generator",
        attachments: [jsonBlob]
      });
      syncEmailSent = true;
    } catch (syncErr) {
      syncEmailSent = false;
      syncEmailError = String(syncErr && syncErr.message ? syncErr.message : syncErr);
      console.error("Sync email failed for " + requestId + ": " + syncEmailError);
    }
  }

  return {
    requestId: requestId,
    emailSent: emailSent,
    emailError: emailError,
    syncEmailSent: syncEmailSent,
    syncEmailError: syncEmailError,
    newCount: newItems.length,
    existingCount: existingItems.length,
    results: results
  };
}

// ==========================================
// 4. PRODUCT CATALOG FOR BARCODE FINDER (TAB 2)
// ==========================================
// The Barcode Finder loads the whole catalog once and filters it in the
// browser, so typing never calls the server. Each row returns the fields
// shown on the product result card. Read only: no sheet write, no email.
function getProductCatalogForFinder() {
  var sheet = getTargetSheet_();
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) { return { products: [] }; }

  var firstCol = COL_CATEGORY;
  var width = COL_CASE_BARCODE - COL_CATEGORY + 1;
  var values = sheet.getRange(2, firstCol, lastRow - 1, width).getValues();
  var products = [];

  for (var i = 0; i < values.length; i++) {
    var row = values[i];
    var productCode = normalizeCode_(row[COL_PRODUCT_CODE - firstCol]);
    var productDescription = String(row[COL_DESCRIPTION - firstCol] || "").trim();
    var category = String(row[COL_CATEGORY - firstCol] || "").trim();
    var productBarcode = String(row[COL_PRODUCT_BARCODE - firstCol] || "").trim();
    var caseBarcode = String(row[COL_CASE_BARCODE - firstCol] || "").trim();

    if (!productCode && !productDescription && !productBarcode && !caseBarcode) {
      continue;
    }

    products.push({
      productCode: productCode,
      productDescription: productDescription,
      category: category,
      productBarcode: productBarcode,
      caseBarcode: caseBarcode
    });
  }

  return { products: products };
}
