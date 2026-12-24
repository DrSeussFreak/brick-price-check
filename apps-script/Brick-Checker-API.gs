/*
 * Brick Checker pricing engine
 * One source of truth for how DrSeussFreak's Brick Checker prices a LEGO set.
 * Used by the Brick Checker page and the Consignment Tracker (Google Apps Script).
 *
 *   BrickPricing.priceSet(input) -> result
 *
 * input (all prices in dollars; any field may be left out):
 *   new:   { brickset, bricklink6, brickeconomy, brickowl, bricklink3 }   new/sealed figures
 *   used:  { brickset, bricklink6, brickeconomy, brickowl }               used figures
 *   usedOther: [numbers]          used figures from other sites (used only if `used` is empty)
 *   rrp, cost                     retail (Brickset RRP) and initial cost each
 *   lr                            LR Suggested Price override (typed in; otherwise the Brick Checker formula)
 *   stillAtRetail                 true if LEGO still sells the set (LR = retail)
 *   discount                      condition discount: 15, 0.15, "15%", or a key of RULES.conditionDiscounts
 *   consignmentRate               Store share: 35 or 0.35 (default RULES.consignmentRate)
 */
(function (root) {
  "use strict";

  var RULES = {
    version: "1.4.1",
    consignmentRate: 0.35,          // the store keeps this share; consignor gets the rest
    memberDiscount: 0.05,           // member / employee discount, split on the discounted price
    shelfRounding: 5,               // LR Suggested Price is rounded to the nearest $5
    averageSources: ["brickset", "bricklink6", "brickeconomy", "brickowl"],
    formulaSources: ["bricklink3", "bricklink6", "brickeconomy"],  // Brick Checker price: highest of BL3, BL6 and BE
    conditionDiscounts: {
      minor_dents: 5,
      major_crease: 10,
      crushed_box: 15,
      opened_sealed_bags: 15
    },
    rules: [
      "Avg market value = average of Brickset, BrickLink 6-month sold, BrickEconomy and Brick Owl (new), using the sources that have a figure.",
      "Price floor = retail (Brickset RRP) or initial cost, whichever is higher.",
      "Recommended price = Brick Checker price (highest of BrickLink 3-month, BrickLink 6-month and BrickEconomy), never below the floor, in whole dollars. The four-site average is used only when none of the three has a figure.",
      "Normal shelf price = LR Suggested Price rounded to the nearest $5, never below the floor. With no LR price, the recommended price.",
      "LR Suggested Price = your override when entered; otherwise the Brick Checker price: the highest of BrickLink 3-month sold, BrickLink 6-month sold and BrickEconomy (new). Retail when LEGO still sells the set or none of the three has a figure.",
      "BrickLink sold averages: every unit sold in the last 3 or 6 calendar months, with sales more than 2 standard deviations from the average left out.",
      "A set is never priced below retail unless a condition discount is applied.",
      "Condition discount comes off the normal shelf price and may take a damaged set below retail.",
      "Used price = average of the used figures, rounded to $1. Used is a condition discount, so it is not held to retail.",
      "Consignment split: the store keeps 35%, consignor gets 65%. Member/employee 5% is split on the discounted price."
    ]
  };

  function num(v) {
    if (v === null || v === undefined || v === "") return null;
    var n = typeof v === "number" ? v : parseFloat(String(v).replace(/[$,%\s]/g, ""));
    return isFinite(n) && n > 0 ? n : null;
  }
  function mean(a) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i]; return s / a.length; }
  function round2(v) { return Math.round(v * 100) / 100; }
  function pick(obj, keys) {
    var out = [];
    obj = obj || {};
    for (var i = 0; i < keys.length; i++) { var v = num(obj[keys[i]]); if (v !== null) out.push(v); }
    return out;
  }
  function pctOf(v) {           // 15, "15%", 0.15 -> 15
    if (v === null || v === undefined || v === "") return 0;
    if (typeof v === "string" && RULES.conditionDiscounts.hasOwnProperty(v)) return RULES.conditionDiscounts[v];
    var n = num(v);
    if (n === null) return 0;
    if (n < 1) n = n * 100;
    return Math.min(95, n);
  }
  function rateOf(v) {          // 35 or 0.35 -> 0.35
    var n = num(v);
    if (n === null) return RULES.consignmentRate;
    return n > 1 ? n / 100 : n;
  }
  function split(price, rate) {
    if (price === null) return { price: null, consignor: null, store: null };
    return { price: price, consignor: round2(price * (1 - rate)), store: round2(price * rate) };
  }

  function priceSet(input) {
    input = input || {};
    var nw = input["new"] || {};
    // Parts are priced in cents; sets and minifigs in whole dollars
    var cents = input.itemType === "part" || input.itemType === "element";
    var whole = cents ? round2 : Math.round;
    var rrp = num(input.rrp), cost = num(input.cost);

    // 1. Avg market value
    var core = pick(nw, RULES.averageSources);
    var avg = core.length ? round2(mean(core)) : null;

    // 2. Floor
    var floor = Math.max(rrp || 0, cost || 0) || null;
    var floorUp = floor ? (cents ? round2(floor) : Math.ceil(floor)) : 0;   // whole-dollar prices never round under retail; parts keep cents

    // 3. Recommended = Brick Checker price (highest of BL3, BL6, BE); the four-site average only when none of those has a figure
    var dbParts = pick(nw, RULES.formulaSources);
    var formula = dbParts.length ? round2(Math.max.apply(null, dbParts)) : null;
    var basis = formula !== null ? formula : avg;
    var recommended = (basis === null && floor === null) ? null
      : Math.max(whole(Math.max(basis || 0, floor || 0)), floorUp);

    // LR Suggested Price
    // The LR price and $5 rounding are set rules; minifigs and parts use the recommended price
    var isSet = !input.itemType || input.itemType === "set";
    var lr = isSet ? num(input.lr) : null, lrSource = lr !== null ? "override" : null;
    // Without an override, use the Brick Checker price: the highest of BL3, BL6 and BE
    var lrParts = {};
    RULES.formulaSources.forEach(function (k) { lrParts[k] = num(nw[k]); });
    if (lr === null && isSet) {
      if (input.stillAtRetail && rrp) { lr = rrp; lrSource = "retail"; }   // you ticked "LEGO still sells this set"
      else if (formula !== null) { lr = formula; lrSource = "formula"; }
      else if (rrp) { lr = rrp; lrSource = "retail"; }
    }

    // 4. Normal shelf price
    var normal = null, normalSource = null;
    if (lr !== null) {
      var r = Math.round(lr / RULES.shelfRounding) * RULES.shelfRounding;
      normal = Math.max(r, floorUp);
      normalSource = (floor && r < floor) ? "floor" : "lr";
    } else if (recommended !== null) { normal = recommended; normalSource = "recommended"; }

    // Condition discount
    var discountPct = pctOf(input.discount);
    var setPrice = normal === null ? null
      : (discountPct > 0 ? whole(normal * (1 - discountPct / 100)) : Math.max(normal, floorUp));

    // Used price
    var usedCore = pick(input.used, RULES.averageSources);
    var usedList = usedCore.length ? usedCore : (input.usedOther || []).map(num).filter(function (v) { return v !== null; });
    var usedAvg = usedList.length ? round2(mean(usedList)) : null;
    var usedPrice = usedAvg === null ? null : whole(usedAvg);

    var rate = rateOf(input.consignmentRate);
    var spread = core.length > 1 ? Math.max.apply(null, core) / Math.min.apply(null, core) : 1;

    return {
      avgMarketValue: avg,
      sourcesInAverage: core.length,
      sourceRange: core.length ? [Math.min.apply(null, core), Math.max.apply(null, core)] : null,
      wideSpread: spread >= 1.35,
      priceFloor: floor,
      brickCheckerPrice: formula,
      recommendedPrice: recommended,
      lrSuggestedPrice: lr,
      lrSource: lrSource,                 // "override" | "formula" | "retail" | null
      lrParts: lrParts,                   // the BL3, BL6 and BE figures the price is the highest of
      normalShelfPrice: normal,
      normalSource: normalSource,         // "lr" | "floor" | "recommended" | null
      discountPct: discountPct,
      setPrice: setPrice,
      belowRetail: !!(floor && setPrice !== null && setPrice < floor),
      usedAvgMarketValue: usedAvg,
      usedSources: usedList.length,
      usedFrom: usedCore.length ? "core" : (usedList.length ? "other" : null),
      usedPrice: usedPrice,
      consignmentRate: rate,
      split: split(setPrice, rate),
      memberSplit: split(setPrice === null ? null : round2(setPrice * (1 - RULES.memberDiscount)), rate),
      usedSplit: split(usedPrice, rate),
      rulesVersion: RULES.version
    };
  }

  var api = { RULES: RULES, priceSet: priceSet };
  root.BrickPricing = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);

/*
 * Brick Checker API for the Consignment Tracker (Google Apps Script)
 * Paste this whole file into Extensions > Apps Script in the tracker. It includes the
 * same pricing engine as the Brick Checker page, so the sheet and the app always agree.
 *
 * Sheet formulas (work as soon as the script is saved):
 *   =BRICK_RECOMMENDED(N2, O2, Q2, R2, J2, I2)          Brickset, BL6, BE, Brick Owl, RRP, cost
 *   =BRICK_SET_PRICE(E2, N2, O2, Q2, R2, J2, I2, L2)    LR, the four sites, RRP, cost, discount
 *   =BRICK_USED_PRICE(X2:AA2)                            any used figures
 *   =BRICK_SPLIT(D2, "consignor")   or  "store"             optional 3rd argument: rate
 *
 * Web API (Deploy > New deployment > Web app), then call the /exec URL:
 *   ?set=42127              price one set from the Pricing tab
 *   ?all=1                  price every set on the Pricing tab
 *   ?rules=1                the pricing rules
 *   ?lookup=75192           live data from BrickLink, Brickset, BrickEconomy, Rebrickable (see lookup section)
 *   ?lr=140&bs=107&bl6=113.04&be=140&bo=133.02&rrp=99.99&discount=15
 *                           price from values you pass (used_bs, used_bl6, used_be, used_bo,
 *                           bl3, cost, retail=1, rate also accepted)
 */

var PRICING_SHEET = "Pricing";
var COLS = {
  set: "Set #", name: "Set name", sheetSetPrice: "Set price", lr: "LR Suggested Price",
  cost: "Initial cost (each)", rrp: "Brickset RRP", discount: "Condition discount", reason: "Discount reason",
  brickset: "Brickset value - new", bricklink6: "BrickLink 6-mo sold avg - new",
  brickeconomy: "BrickEconomy value", brickowl: "Brick Owl sold avg - new",
  // Optional columns: add them to the Pricing tab to price used copies
  used_brickset: "Brickset value - used", used_bricklink6: "BrickLink 6-mo sold avg - used",
  used_brickeconomy: "BrickEconomy value - used", used_brickowl: "Brick Owl sold avg - used"
};

/* ---------- Sheet formulas ---------- */

/** Recommended price: average of the four sites, never below retail or cost. @customfunction */
function BRICK_RECOMMENDED(brickset, bricklink6, brickeconomy, brickowl, rrp, cost) {
  return BrickPricing.priceSet({ "new": { brickset: brickset, bricklink6: bricklink6, brickeconomy: brickeconomy, brickowl: brickowl }, rrp: rrp, cost: cost }).recommendedPrice || "";
}

/** Set price: LR price rounded to $5, never below retail unless discounted, minus condition discount. @customfunction */
function BRICK_SET_PRICE(lr, brickset, bricklink6, brickeconomy, brickowl, rrp, cost, discount) {
  return BrickPricing.priceSet({ lr: lr, "new": { brickset: brickset, bricklink6: bricklink6, brickeconomy: brickeconomy, brickowl: brickowl }, rrp: rrp, cost: cost, discount: discount }).setPrice || "";
}

/** Used price: average of the used figures given, rounded to $1. @customfunction */
function BRICK_USED_PRICE() {
  var vals = [];
  for (var i = 0; i < arguments.length; i++) {
    var a = arguments[i];
    if (Array.isArray(a)) a.forEach(function (r) { (Array.isArray(r) ? r : [r]).forEach(function (v) { vals.push(v); }); });
    else vals.push(a);
  }
  return BrickPricing.priceSet({ usedOther: vals }).usedPrice || "";
}

/** Consignment split of a price: who = "consignor" or "store"; rate defaults to 35%. @customfunction */
function BRICK_SPLIT(price, who, rate) {
  var p = parseFloat(price); if (!(p > 0)) return "";
  var r = rate === undefined || rate === "" ? BrickPricing.RULES.consignmentRate : (rate > 1 ? rate / 100 : rate);
  var store = Math.round(p * r * 100) / 100;
  return String(who).toLowerCase() === "store" ? store : Math.round((p - store) * 100) / 100;
}

/* ---------- Web API ---------- */

function doGet(e) {
  var q = (e && e.parameter) || {};
  var out;
  try {
    if (q.config) return json_({ signIn: !!prop_("GOOGLE_CLIENT_ID"), googleClientId: prop_("GOOGLE_CLIENT_ID") || null });
    if (q.session === "start") return json_(startSession_(q.id_token));
    if (!q.rules) authorize_({ session: q.session, idToken: q.id_token, token: q.token });
    var live = q.rules ? null : (lookupRoute_(q) || syncRoute_(q));
    if (live) out = live;
    else if (q.rules) out = BrickPricing.RULES;
    else if (q.set) out = priceFromSheet_(String(q.set).trim());
    else if (q.all) out = { sets: readPricingRows_().map(priceRow_) };
    else out = priceFromParams_(q);
  } catch (err) {
    out = { error: String(err && err.message || err) };
  }
  return json_(out);
}
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o, null, 2)).setMimeType(ContentService.MimeType.JSON); }

/* ---------- Who may use the web app ----------
 * With GOOGLE_CLIENT_ID set: only "Sign in with Google" from an address in ALLOWED_EMAILS works.
 *   Your Google account's passkey, 2-Step Verification and password protect it; the token is ignored.
 * Without it: API_TOKEN, as before.
 * ?config=1 and ?rules=1 need no sign-in; they hold nothing private.
 *
 * Staying signed in: after a Google sign-in, ?session=start&id_token=... returns a session
 * signed with SESSION_SECRET (made automatically) that lasts SESSION_DAYS (default 30).
 * To sign out every device at once, delete SESSION_SECRET in Script properties.
 * Removing an address from ALLOWED_EMAILS also ends its sessions.
 */
function authorize_(cred) {
  if (prop_("GOOGLE_CLIENT_ID")) return cred.session ? checkSession_(cred.session) : checkGoogle_(cred.idToken);
  var need = prop_("API_TOKEN");
  if (!need) throw new Error("Set GOOGLE_CLIENT_ID (or API_TOKEN) in Script properties first; the web app refuses requests until then");
  if (cred.token !== need) throw new Error("Wrong or missing token");
  return "token";
}
/* Script property EXTRA_CLIENT_IDS (comma-separated) lists extra Google sign-in clients allowed in addition to GOOGLE_CLIENT_ID.
 * Set 2026-11-24 for BrickVault: its web client (also used by Android) and its Mac client. */
// Google sign-in clients that may use this tracker: GOOGLE_CLIENT_ID, plus EXTRA_CLIENT_IDS (for example BrickVault for Mac and web).
function clientIds_() { return [prop_("GOOGLE_CLIENT_ID")].concat(String(prop_("EXTRA_CLIENT_IDS")).split(/[\s,;]+/)).filter(String); }
function allowed_() { return String(prop_("ALLOWED_EMAILS")).toLowerCase().split(/[\s,;]+/).filter(String); }
function sessionSecret_() {
  var p = PropertiesService.getScriptProperties(), s = p.getProperty("SESSION_SECRET");
  if (!s) { s = Utilities.getUuid() + Utilities.getUuid(); p.setProperty("SESSION_SECRET", s); }
  return s;
}
function sign_(payload) { return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(payload, sessionSecret_())).replace(/=+$/, ""); }
function startSession_(idToken) {
  if (!prop_("GOOGLE_CLIENT_ID")) throw new Error("Google sign-in is not set up on this web app");
  var email = checkGoogle_(idToken);
  var days = Math.min(365, Math.max(1, parseInt(prop_("SESSION_DAYS"), 10) || 30));
  var exp = Math.floor(Date.now() / 1000) + days * 86400;
  var payload = Utilities.base64EncodeWebSafe(JSON.stringify({ e: email, x: exp })).replace(/=+$/, "");
  return { session: payload + "." + sign_(payload), email: email, exp: exp };
}
function checkSession_(session) {
  var parts = String(session).split(".");
  if (parts.length !== 2) throw new Error("Signed out; sign in again");
  var good = sign_(parts[0]), diff = good.length ^ parts[1].length;
  for (var i = 0; i < good.length; i++) diff |= good.charCodeAt(i) ^ (parts[1].charCodeAt(i) || 0);
  if (diff) throw new Error("Signed out; sign in again");
  var c; try { c = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0] + "==".slice(0, (4 - parts[0].length % 4) % 4))).getDataAsString()); } catch (e) { throw new Error("Signed out; sign in again"); }
  if (!(c.x > Date.now() / 1000)) throw new Error("Session ended; sign in again");
  if (allowed_().indexOf(String(c.e).toLowerCase()) < 0) throw new Error("Signed out; sign in again");
  return c.e;
}
function checkGoogle_(idToken) {
  if (!idToken) throw new Error("Sign in with Google first");
  var allowed = allowed_();
  if (!allowed.length) throw new Error("Set ALLOWED_EMAILS in Script properties (your Google address)");
  var cache = CacheService.getScriptCache();
  var key = "gid_" + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, idToken)).slice(0, 43);
  var known = cache.get(key);
  if (known && allowed.indexOf(known) >= 0) return known;
  // Google checks the signature and expiry; we check it was made for this app and for you
  var r = UrlFetchApp.fetch("https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(idToken), { muteHttpExceptions: true });
  var c; try { c = JSON.parse(r.getContentText()); } catch (e) { c = {}; }
  if (r.getResponseCode() !== 200 || !c.email) throw new Error("Google sign-in expired; sign in again");
  if (clientIds_().indexOf(c.aud) < 0) throw new Error("That Google sign-in was made for a different app");
  if (c.iss !== "accounts.google.com" && c.iss !== "https://accounts.google.com") throw new Error("That sign-in did not come from Google");
  if (String(c.email_verified) !== "true") throw new Error("Google has not verified that email address");
  var email = String(c.email).toLowerCase();
  if (allowed.indexOf(email) < 0) throw new Error(email + " is not allowed to use this web app");
  var left = Math.min(21600, Number(c.exp) - Math.floor(Date.now() / 1000));
  if (!(left > 0)) throw new Error("Google sign-in expired; sign in again");
  cache.put(key, email, Math.max(1, left - 30));
  return email;
}

function priceFromParams_(q) {
  return BrickPricing.priceSet({
    "new": { brickset: q.bs, bricklink6: q.bl6, brickeconomy: q.be, brickowl: q.bo, bricklink3: q.bl3 },
    used: { brickset: q.used_bs, bricklink6: q.used_bl6, brickeconomy: q.used_be, brickowl: q.used_bo },
    rrp: q.rrp, cost: q.cost, lr: q.lr, stillAtRetail: q.retail === "1" || q.retail === "true",
    discount: q.discount, consignmentRate: q.rate
  });
}

function readPricingRows_() {
  var sh = SpreadsheetApp.getActive().getSheetByName(PRICING_SHEET);
  if (!sh) throw new Error("No tab named " + PRICING_SHEET);
  var data = sh.getDataRange().getValues();
  var head = data[0].map(function (h) { return String(h).trim(); });
  var idx = {};
  Object.keys(COLS).forEach(function (k) { idx[k] = head.indexOf(COLS[k]); });
  if (idx.set < 0) throw new Error("Pricing tab has no '" + COLS.set + "' column");
  return data.slice(1).filter(function (r) { return String(r[idx.set]).trim() !== ""; }).map(function (r) {
    var o = {};
    Object.keys(idx).forEach(function (k) { o[k] = idx[k] >= 0 ? r[idx[k]] : ""; });
    return o;
  });
}

function priceRow_(r) {
  var res = BrickPricing.priceSet({
    "new": { brickset: r.brickset, bricklink6: r.bricklink6, brickeconomy: r.brickeconomy, brickowl: r.brickowl },
    used: { brickset: r.used_brickset, bricklink6: r.used_bricklink6, brickeconomy: r.used_brickeconomy, brickowl: r.used_brickowl },
    rrp: r.rrp, cost: r.cost, lr: r.lr, discount: r.discount
  });
  res.set = String(r.set);
  res.name = r.name;
  res.discountReason = r.reason || "";
  res.sheetSetPrice = r.sheetSetPrice === "" ? null : r.sheetSetPrice;   // what the tracker shows now, incl. manual holds
  return res;
}

function priceFromSheet_(setNum) {
  var rows = readPricingRows_().filter(function (r) { return String(r.set).trim() === setNum; });
  if (!rows.length) return { error: "Set " + setNum + " is not on the Pricing tab" };
  return priceRow_(rows[0]);
}

/* ---------- One-time look: run applyBrickCheckerTheme once from the Apps Script editor ---------- */
function applyBrickCheckerTheme() {
  var ss = SpreadsheetApp.getActive(), green = "#7cc46a", ink = "#0f2a0a", pink = "#ef8db3";
  ss.getSheets().forEach(function (sh) {
    sh.setTabColor(green);
    var name = sh.getName();
    if (name === "Summary" || name === "Read Me") return;
    var row = Math.max(sh.getFrozenRows(), 1);
    sh.getRange(row, 1, 1, sh.getLastColumn()).setBackground(green).setFontColor(ink).setFontWeight("bold");
  });
  var sum = ss.getSheetByName("Summary");
  if (sum) {
    sum.getRange("A1").setValue("DrSeussFreak's Consignment Tracker").setFontColor(ink);
    sum.getRange("A1:C1").setBackground(green);
    sum.setTabColor(pink);
    if (!sum.getImages().length) {
      var blob = UrlFetchApp.fetch("https://drseussfreak.github.io/brick-price-check/logo.jpg").getBlob();
      sum.insertImage(blob, 4, 1).setWidth(84).setHeight(84);
    }
  }
}

/*
 * ---------- Live lookup: BrickLink, Brickset, BrickEconomy, Rebrickable ----------
 *
 * Keys live in Project Settings > Script properties (never in this file):
 *   REBRICKABLE_API_KEY        free: rebrickable.com > Profile > Settings > API
 *   BRICKSET_API_KEY           free: brickset.com/tools/webservices/requestkey
 *   BRICKLINK_CONSUMER_KEY, BRICKLINK_CONSUMER_SECRET, BRICKLINK_TOKEN, BRICKLINK_TOKEN_SECRET
 *                              bricklink.com > My BrickLink > API (needs a BrickLink account; register IP 0.0.0.0
 *                              for the token so Google's servers can use it)
 *   BRICKECONOMY_API_KEY       BrickEconomy Premium > API
 *   EBAY_CLIENT_ID, EBAY_CLIENT_SECRET   free eBay developer Production keyset (active listings)
 *   BESTBUY_API_KEY            free: developer.bestbuy.com (Best Buy's current price)
 *   GOOGLE_CLIENT_ID, ALLOWED_EMAILS   Sign in with Google (see README); or API_TOKEN before that
 * Any source without a key is skipped and reported as "no key".
 *
 * Requests (need a Google sign-in, &id_token=..., or &token=... before that is set up):
 *   ?lookup=75192                 auto-detects set, minifig, part or LEGO element
 *   ?lookup=sw0001&type=minifig   type = set | minifig | part | element
 *   ?lookup=3001&type=part&color=5    part in a BrickLink color id
 *   ?colors=1                     BrickLink color list
 *   ?status=1                     which sources have keys
 */

var CACHE_SECONDS = 6 * 60 * 60;
var UA = "Brick-Checker/1.3 (Apps Script)";

function prop_(k) { return PropertiesService.getScriptProperties().getProperty(k) || ""; }
function hasBrickLink_() { return !!(prop_("BRICKLINK_CONSUMER_KEY") && prop_("BRICKLINK_CONSUMER_SECRET") && prop_("BRICKLINK_TOKEN") && prop_("BRICKLINK_TOKEN_SECRET")); }
function sourceStatus_() {
  return {
    rebrickable: prop_("REBRICKABLE_API_KEY") ? "ready" : "no key",
    brickset: prop_("BRICKSET_API_KEY") ? "ready" : "no key",
    bricklink: hasBrickLink_() ? "ready" : "no key",
    brickeconomy: prop_("BRICKECONOMY_API_KEY") ? "ready" : "no key",
    brickowl: prop_("BRICKOWL_API_KEY") ? "ready" : "no key",
    ebay: hasEbay_() ? "ready" : "no key",
    bestbuy: prop_("BESTBUY_API_KEY") ? "ready" : "no key",
    signIn: prop_("GOOGLE_CLIENT_ID") ? "google" : "token"
  };
}

function cached_(key, fn, keep) {
  var c = CacheService.getScriptCache(), hit = c.get(key);
  if (hit) return JSON.parse(hit);
  var v = fn();
  if (keep && !keep(v)) return v;       // a failed source is tried again next time
  try { c.put(key, JSON.stringify(v), CACHE_SECONDS); } catch (e) { /* value too large to cache */ }
  return v;
}
function noSourceErrors_(r) {
  var p = (r && r.prices) || {};
  return !Object.keys(p).some(function (k) { return p[k] && (p[k].saved || /^(error|rate limited)/.test(String(p[k].status))); });
}

function fetchJson_(url, opts) {
  opts = opts || {};
  opts.muteHttpExceptions = true;
  opts.headers = opts.headers || {};
  opts.headers["User-Agent"] = UA;
  var r = UrlFetchApp.fetch(url, opts);
  var code = r.getResponseCode(), body = r.getContentText();
  var json = null;
  try { json = JSON.parse(body); } catch (e) { /* not JSON */ }
  return { code: code, json: json, text: body };
}

function num_(v) { var n = parseFloat(v); return isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null; }

/* ---------- Rebrickable ---------- */
function rb_(path) {
  var key = prop_("REBRICKABLE_API_KEY");
  if (!key) return { status: "no key" };
  var r = fetchJson_("https://rebrickable.com/api/v3/lego/" + path, { headers: { Authorization: "key " + key } });
  if (r.code === 404) return { status: "not found" };
  if (r.code !== 200 || !r.json) return { status: "error " + r.code };
  return { status: "ok", data: r.json };
}

/* ---------- Brickset ---------- */
// Brickset limits requests per day, and without its retail price nothing stops a set being priced below retail. So each
// set's retail is kept in user properties ("bsok:..."), like BrickEconomy's prices: used as is for a day, and returned
// with saved: true and asOf when Brickset can't answer.
var BS_FRESH_MS = 24 * 60 * 60 * 1000, BS_SOLD_MS = 30 * 24 * 60 * 60 * 1000;
function brickset_(setNum) {
  var key = prop_("BRICKSET_API_KEY");
  if (!key) return { status: "no key" };
  var id = "bsok:" + String(setNum).toLowerCase(), last = beLast_(id);
  if (last && Date.now() - last.t < BS_FRESH_MS) return bsSaved_(last, false);
  var v;
  try { v = bricksetFetch_(setNum, key); } catch (e) { console.warn("Brickset couldn't be reached"); v = { status: "error connecting" }; }
  if (v.status === "ok" && v.rrp) try {      // only a real retail price is kept
    PropertiesService.getUserProperties().setProperty(id, JSON.stringify({ t: Date.now(), r: v.rrp, m: v.name, y: v.year, p: v.pieces, f: v.minifigs, h: v.theme, i: v.image, w: v.url, a: v.availability, s: v.stillSold, e: v.lastSold }));
  } catch (e) { console.warn("Brickset retail not saved: " + e.message); }   // storage full: the lookup still works
  return last && /^error/.test(v.status) ? bsSaved_(last, true, v.status) : v;
}
function bsSaved_(o, old, why) {
  var r = { status: "ok", name: o.m, year: o.y, pieces: o.p, minifigs: o.f, theme: o.h, image: o.i, rrp: o.r, url: o.w, availability: o.a || "",
    // "LEGO still sells it" sets the price to retail, so an old yes isn't trusted past its end date or after a month
    stillSold: !!o.s && !(o.e && o.e < Date.now()) && Date.now() - o.t < BS_SOLD_MS, asOf: new Date(o.t).toISOString() };
  if (old) { r.saved = true; r.reason = why; }
  return r;
}
function bricksetFetch_(setNum, key) {
  var url = "https://brickset.com/api/v3.asmx/getSets?apiKey=" + encodeURIComponent(key) +
    "&userHash=&params=" + encodeURIComponent(JSON.stringify({ setNumber: setNum }));
  var r = fetchJson_(url);
  if (!r.json || r.json.status !== "success") return { status: "error " + (r.json && r.json.message || r.code) };
  if (!r.json.sets || !r.json.sets.length) return { status: "not found" };
  var s = r.json.sets[0];
  return {
    status: "ok", name: s.name, year: s.year, pieces: s.pieces, minifigs: s.minifigs,
    theme: s.theme, image: s.image && s.image.imageURL,
    rrp: s.LEGOCom && s.LEGOCom.US ? num_(s.LEGOCom.US.retailPrice) : null,
    url: s.bricksetURL,
    availability: s.availability || "",
    stillSold: legoStillSold_(s),
    lastSold: s.LEGOCom && s.LEGOCom.US && s.LEGOCom.US.dateLastAvailable ? Date.parse(s.LEGOCom.US.dateLastAvailable) || null : null
  };
}

// LEGO still sells it in the US: Brickset lists it as on sale (retail or LEGO exclusive), with a US price and no past end date
function legoStillSold_(s) {
  var us = (s.LEGOCom && s.LEGOCom.US) || {};
  var last = us.dateLastAvailable ? Date.parse(us.dateLastAvailable) : null;
  return /retail|exclusive/i.test(String(s.availability || "")) && !!num_(us.retailPrice) && !(last && last < Date.now());
}

/* ---------- eBay (Browse API, active US listings) ----------
 * Script properties EBAY_CLIENT_ID and EBAY_CLIENT_SECRET (a free eBay developer "Production" keyset).
 * eBay's API gives current listings only; sold prices need eBay's restricted Marketplace Insights API.
 */
function hasEbay_() { return !!(prop_("EBAY_CLIENT_ID") && prop_("EBAY_CLIENT_SECRET")); }
function ebayToken_() {
  var c = CacheService.getScriptCache(), hit = c.get("ebay:token");
  if (hit) return hit;
  var r = UrlFetchApp.fetch("https://api.ebay.com/identity/v1/oauth2/token", {
    method: "post", muteHttpExceptions: true,
    headers: { Authorization: "Basic " + Utilities.base64Encode(prop_("EBAY_CLIENT_ID") + ":" + prop_("EBAY_CLIENT_SECRET")) },
    payload: { grant_type: "client_credentials", scope: "https://api.ebay.com/oauth/api_scope" }
  });
  var j = null; try { j = JSON.parse(r.getContentText()); } catch (e) { /* not JSON */ }
  if (!j || !j.access_token) return null;
  c.put("ebay:token", j.access_token, Math.max(60, Math.min(21600, (j.expires_in || 7200) - 300)));
  return j.access_token;
}
function median_(a) {
  if (!a.length) return null;
  a = a.slice().sort(function (x, y) { return x - y; });
  var m = Math.floor(a.length / 2);
  return Math.round((a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2) * 100) / 100;
}
// Median asking price of US fixed-price listings whose title has the set number, new and used separately
function ebay_(setNum) {
  if (!hasEbay_()) return { status: "no key" };
  return cached_("eb:" + String(setNum).toLowerCase(), function () {
    var token = ebayToken_();
    if (!token) return { status: "error: eBay sign-in failed; check EBAY_CLIENT_ID and EBAY_CLIENT_SECRET" };
    var base = String(setNum).replace(/-\d+$/, "");
    var url = "https://api.ebay.com/buy/browse/v1/item_summary/search?q=" + encodeURIComponent("LEGO " + base) +
      "&category_ids=19006&limit=100&filter=" + encodeURIComponent("buyingOptions:{FIXED_PRICE},itemLocationCountry:US,priceCurrency:USD");
    var r = fetchJson_(url, { headers: { Authorization: "Bearer " + token, "X-EBAY-C-MARKETPLACE-ID": "EBAY_US" } });
    if (!r.json) return { status: "error " + r.code };
    if (r.json.errors && r.json.errors.length) return { status: "error " + (r.json.errors[0].message || r.code) };
    var numRe = new RegExp("(^|\\D)" + base + "(\\D|$)");
    var junk = /\b(instructions?|manual|box only|empty box|stickers?|sticker sheet|minifig(ure)?s? only|parts? only|custom|moc|compatible|led|light kit|display case|lot of|bundle|no minifig)/i;
    var nw = [], used = [];
    (r.json.itemSummaries || []).forEach(function (it) {
      var t = String(it.title || ""), price = it.price && parseFloat(it.price.value);
      if (!isFinite(price) || price <= 0 || !numRe.test(t) || junk.test(t)) return;
      (String(it.conditionId) === "1000" || /^new$/i.test(it.condition || "") ? nw : used).push(price);
    });
    return { status: "ok", newValue: median_(nw), newCount: nw.length, usedValue: median_(used), usedCount: used.length };
  }, function (v) { return v.status === "ok"; });
}

/* ---------- Best Buy (Products API, script property BESTBUY_API_KEY) ----------
 * Best Buy's current price for the set, new only. Matches LEGO products whose name or model has the set number.
 */
function bestbuy_(setNum) {
  var key = prop_("BESTBUY_API_KEY");
  if (!key) return { status: "no key" };
  var base = String(setNum).replace(/-\d+$/, "");
  return cached_("bby:" + base.toLowerCase(), function () {
    var url = "https://api.bestbuy.com/v1/products(manufacturer=lego&search=" + encodeURIComponent(base) + ")?format=json&pageSize=20" +
      "&show=sku,name,modelNumber,salePrice,regularPrice,onlineAvailability,url&apiKey=" + encodeURIComponent(key);
    var r = fetchJson_(url);
    if (r.code === 403 || r.code === 429) return { status: "rate limited" };
    if (!r.json) return { status: "error " + r.code };
    if (r.json.error) return { status: "error " + (r.json.error.message || r.code) };
    var numRe = new RegExp("(^|\\D)" + base + "(\\D|$)");
    var hits = (r.json.products || []).filter(function (p) {
      return numRe.test(String(p.modelNumber || "")) || numRe.test(String(p.name || ""));
    });
    if (!hits.length) return { status: "not found" };
    hits.sort(function (a, b) { return (b.onlineAvailability ? 1 : 0) - (a.onlineAvailability ? 1 : 0) || a.salePrice - b.salePrice; });
    var p = hits[0];
    return { status: "ok", newValue: num_(p.salePrice), regular: num_(p.regularPrice), inStock: !!p.onlineAvailability, url: p.url || "" };
  }, function (v) { return v.status === "ok" || v.status === "not found"; });
}

/* ---------- BrickLink (OAuth 1.0, HMAC-SHA1) ---------- */
function pct_(s) {
  return encodeURIComponent(s).replace(/[!'()*]/g, function (c) { return "%" + c.charCodeAt(0).toString(16).toUpperCase(); });
}
function bl_(path, query) {
  if (!hasBrickLink_()) return { status: "no key" };
  var url = "https://api.bricklink.com/api/store/v1" + path;
  query = query || {};
  var oauth = {
    oauth_consumer_key: prop_("BRICKLINK_CONSUMER_KEY"),
    oauth_token: prop_("BRICKLINK_TOKEN"),
    oauth_signature_method: "HMAC-SHA1",
    oauth_timestamp: String(Math.floor(Date.now() / 1000)),
    oauth_nonce: Utilities.getUuid().replace(/-/g, ""),
    oauth_version: "1.0"
  };
  var all = {};
  Object.keys(query).forEach(function (k) { all[k] = String(query[k]); });
  Object.keys(oauth).forEach(function (k) { all[k] = oauth[k]; });
  var paramStr = Object.keys(all).map(function (k) { return pct_(k) + "=" + pct_(all[k]); }).sort().join("&");
  var base = "GET&" + pct_(url) + "&" + pct_(paramStr);
  var signKey = pct_(prop_("BRICKLINK_CONSUMER_SECRET")) + "&" + pct_(prop_("BRICKLINK_TOKEN_SECRET"));
  oauth.oauth_signature = Utilities.base64Encode(Utilities.computeHmacSignature(Utilities.MacAlgorithm.HMAC_SHA_1, base, signKey));
  var qs = Object.keys(query).map(function (k) { return pct_(k) + "=" + pct_(String(query[k])); });
  qs.push("Authorization=" + encodeURIComponent(JSON.stringify(oauth)));
  var r = fetchJson_(url + "?" + qs.join("&"));
  if (!r.json) {
    var page = String(r.text || "").replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 90);
    return { status: "error " + r.code + " not JSON: " + page };
  }
  var meta = r.json.meta || {};
  if (meta.code && meta.code !== 200) return { status: meta.code === 404 ? "not found" : ("error " + meta.code + " " + (meta.description || meta.message || "")) };
  return { status: "ok", data: r.json.data };
}

// Sold price guide, as Brick Checker prices it:
// every unit sold since the 1st of the month 3 or 6 months back (a sale of 3 counts 3 times),
// leaving out sales more than 2 standard deviations from the average.
// Also gives the US-seller-only figure.
function blAvg_(units) {
  if (!units.length) return { avg: null, n: 0, dropped: 0 };
  var mean = units.reduce(function (a, b) { return a + b; }, 0) / units.length;
  var sd = Math.sqrt(units.reduce(function (a, b) { return a + (b - mean) * (b - mean); }, 0) / units.length);
  var kept = sd > 0 ? units.filter(function (x) { return Math.abs(x - mean) <= 2 * sd; }) : units;
  if (!kept.length) kept = units;
  var avg = kept.reduce(function (a, b) { return a + b; }, 0) / kept.length;
  return { avg: Math.round(avg * 100) / 100, n: kept.length, dropped: units.length - kept.length };
}
function blWindow_(detail, months) {
  var now = new Date(), since = new Date(now.getFullYear(), now.getMonth() - months, 1);   // whole calendar months
  var all = [], us = [];
  detail.forEach(function (s) {
    var t = Date.parse(s.date_ordered), price = parseFloat(s.unit_price);
    if (!isFinite(t) || t < since.getTime() || !isFinite(price)) return;
    var n = parseInt(s.quantity, 10) || 1;
    for (var k = 0; k < n; k++) { all.push(price); if (s.seller_country_code === "US") us.push(price); }
  });
  return { all: blAvg_(all), us: blAvg_(us) };
}
function blSold_(type, no, cond, color) {
  var q = { guide_type: "sold", new_or_used: cond, currency_code: "USD", vat: "Y" };   // VAT included, as BrickLink's site shows it
  if (color) q.color_id = color;
  var r = bl_("/items/" + type + "/" + encodeURIComponent(no) + "/price", q);
  if (r.status !== "ok") return { status: r.status };
  var d = r.data || {}, detail = d.price_detail || [];
  var w3 = blWindow_(detail, 3), w6 = blWindow_(detail, 6);
  return {
    status: "ok",
    avg3: w3.all.avg, sales3: w3.all.n, dropped3: w3.all.dropped,
    avg6: w6.all.avg, sales6: w6.all.n, dropped6: w6.all.dropped,
    us3: w3.us.avg, usSales3: w3.us.n, us6: w6.us.avg, usSales6: w6.us.n,
    guideAvg: num_(d.avg_price), qtyAvg6: num_(d.qty_avg_price), units6: parseInt(d.total_quantity, 10) || 0,   // BrickLink's own guide figures, kept for BrickCraft
    min: num_(d.min_price), max: num_(d.max_price)
  };
}
function blItem_(type, no) {
  var r = bl_("/items/" + type + "/" + encodeURIComponent(no));
  if (r.status !== "ok") return { status: r.status };
  var d = r.data || {};
  var img = d.image_url || d.thumbnail_url || "";
  if (img && img.indexOf("//") === 0) img = "https:" + img;
  return { status: "ok", name: d.name, year: d.year_released, image: img, obsolete: d.is_obsolete };
}
function blColors_() {
  return cached_("bl:colors", function () {
    var r = bl_("/colors");
    if (r.status !== "ok") return { status: r.status, colors: [] };
    return { status: "ok", colors: (r.data || []).map(function (c) { return { id: c.color_id, name: c.color_name, hex: c.color_code }; }) };
  });
}

/* ---------- BrickEconomy (field names matched loosely; check ?debug=1) ---------- */
// BrickEconomy allows 100 requests a day (reset 00:00 UTC). The last good price of each item is kept in user
// properties ("beok:..."; the web app runs as its owner), not Script properties: with over 50 of those the settings page
// can't be edited, and that's where keys are added. Under a day old it is used as is; when BrickEconomy can't answer, it is returned with
// saved: true and asOf (ISO date) so the page can say how old it is.
var BE_FRESH_MS = 24 * 60 * 60 * 1000;
function brickeconomy_(kind, no) {
  var key = prop_("BRICKECONOMY_API_KEY");
  if (!key) return { status: "no key" };
  var id = "beok:" + kind + ":" + String(no).toLowerCase(), last = beLast_(id);
  if (last && Date.now() - last.t < BE_FRESH_MS) return beSaved_(last, false);
  var v = CacheService.getScriptCache().get("be:limited") ? { status: "rate limited; try later" } : beFetch_(kind, no, key);
  if (v.status === "ok") {
    // Only real figures are kept, so an empty answer can't replace a price
    if (v.newValue || v.usedValue) try {
      PropertiesService.getUserProperties().setProperty(id, JSON.stringify({ t: Date.now(), n: v.newValue, u: v.usedValue, r: v.rrp, m: v.name, y: v.year }));
    } catch (e) { console.warn("BrickEconomy price not saved: " + e.message); }   // storage full: the lookup still works
    return v;
  }
  return last && /^(error|rate limited)/.test(v.status) ? beSaved_(last, true, v.status) : v;
}
function beLast_(id) {
  try { var o = JSON.parse(PropertiesService.getUserProperties().getProperty(id) || "null"); return o && o.t ? o : null; } catch (e) { return null; }
}
function beSaved_(o, old, why) {
  var r = { status: "ok", name: o.m, year: o.y, newValue: o.n, usedValue: o.u, rrp: o.r, asOf: new Date(o.t).toISOString() };
  if (old) { r.saved = true; r.reason = why; }
  return r;
}
// Requests this script sends to BrickEconomy, per day (UTC, like its limit), newest first, kept 14 days in user properties.
// Other apps on the same key (BrickVault) aren't in it: if the limit is reached while n is low, they used it.
function beUse_() {
  try { var a = JSON.parse(PropertiesService.getUserProperties().getProperty("be:use") || "[]"); return Array.isArray(a) ? a : []; } catch (e) { return []; }
}
function beCount_(kind, why) {
  var lock = null;
  try {
    lock = LockService.getScriptLock();
    if (!lock.tryLock(2000)) lock = null;       // count anyway: a rare lost count beats a failed lookup
    var now = new Date().toISOString(), a = beUse_();
    if (!a[0] || a[0].day !== now.slice(0, 10)) a.unshift({ day: now.slice(0, 10), n: 0, ok: 0, unknown: 0, refused: 0 });
    var d = a[0];
    d.n++; d[kind]++;
    if (kind === "refused") { d.why = why; d.at = now; if (!d.first) { d.first = now; d.before = d.n - 1; } }
    PropertiesService.getUserProperties().setProperty("be:use", JSON.stringify(a.slice(0, 14)));
  } catch (e) { console.warn("BrickEconomy count not saved: " + e.message); }
  finally { if (lock) try { lock.releaseLock(); } catch (e) { /* fine */ } }
}
function beWhy_(r) {
  var t = String(r.text || "");
  if (r.code === 429) return /QuotaExceeded/i.test(t) ? "daily limit reached" : /TooManyRequests/i.test(t) ? "too many requests in a minute" : "limit reached (HTTP 429)";
  return "HTTP " + r.code;
}
function beFetch_(kind, no, key) {
  var r;
  try {
    r = fetchJson_("https://www.brickeconomy.com/api/v1/" + kind + "/" + encodeURIComponent(no) + "?currency=USD",
      { headers: { "x-apikey": key, Accept: "application/json" } });
  } catch (e) { console.warn("BrickEconomy couldn't be reached"); beCount_("refused", "couldn't connect"); return { status: "error connecting" }; }
  // Apps Script > Executions shows this, e.g. QuotaExceededError (daily) or TooManyRequestsError (per minute)
  if (r.code !== 200 && r.code !== 404) console.warn("BrickEconomy HTTP " + r.code + ": " + String(r.text).slice(0, 300));
  beCount_(r.code === 200 ? "ok" : r.code === 404 ? "unknown" : "refused", beWhy_(r));
  if (r.code === 404) return { status: "not found" };
  // A per-minute limit clears in a minute; the daily one is checked again each hour
  if (r.code === 429) { CacheService.getScriptCache().put("be:limited", "1", /TooManyRequests/i.test(r.text) ? 60 : 3600); return { status: "rate limited; try later" }; }
  if (r.code !== 200 || !r.json) return { status: "error " + r.code };
  var d = r.json.data || r.json;
  function find(re) {
    var ks = Object.keys(d);
    for (var i = 0; i < ks.length; i++) if (re.test(ks[i]) && num_(d[ks[i]]) !== null) return num_(d[ks[i]]);
    return null;
  }
  return {
    status: "ok", name: d.name, year: d.year,
    newValue: find(/^current_value_new$|^value_new$|current.*new/i),
    usedValue: find(/^current_value_used$|^value_used$|current.*used/i),
    rrp: find(/^retail_price_us$|retail.*us/i),
    keys: Object.keys(d)
  };
}

/* ---------- Detect what a number is ---------- */
function detectType_(q) {
  if (/^fig-\d+$/i.test(q)) return "minifig";
  if (/^[a-z]{2,4}\d{3,4}[a-z]?$/i.test(q)) return "minifig";      // sw0001, cty1234, hp150
  if (/^\d{3,6}(-\d+)?$/.test(q)) return "set";                     // 75192, 75192-1 (falls back to element)
  if (/^\d{7}$/.test(q)) return "element";                          // 4211398
  return "part";                                                    // 3001, 3001pr0001, 973c01
}

function lookup_(raw, type, color, debug) {
  var q = String(raw || "").trim();
  if (!q) return { error: "Enter a set, minifig, part or element number" };
  type = (type && type !== "auto") ? type : detectType_(q);
  // "v2": bump when the lookup result changes shape, so cached lookups from older code are not served
  var key = "lk:v6:" + type + ":" + q.toLowerCase() + ":" + (color || "");
  var res = cached_(key, function () {
    if (type === "set") {
      var r = lookupSet_(q);
      if (r.found || /-\d+$/.test(q) || !/^\d{6,7}$/.test(q)) return r;
      var e = lookupElement_(q);                                     // 6-digit numbers may be element IDs
      return e.found ? e : r;
    }
    if (type === "minifig") return lookupMinifig_(q);
    if (type === "element") return lookupElement_(q);
    return lookupPart_(q, color);
  }, noSourceErrors_);
  res.sourcesStatus = sourceStatus_();
  if (!debug && res.brickeconomy) delete res.brickeconomy.keys;
  return res;
}

function lookupSet_(q) {
  var full = /-\d+$/.test(q) ? q : q + "-1";
  var rb = rb_("sets/" + encodeURIComponent(full) + "/");
  var bs = brickset_(full);
  var blI = blItem_("SET", full);
  var be = brickeconomy_("set", full);
  var blN = blSold_("SET", full, "N"), blU = blSold_("SET", full, "U");
  var bo = brickowl_("set", full);
  var eb = ebay_(full);
  var bby = bestbuy_(full);
  var d = rb.data || {};
  var found = rb.status === "ok" || bs.status === "ok" || blI.status === "ok" || be.status === "ok";
  return {
    found: found, type: "set", number: full,
    name: d.name || bs.name || blI.name || be.name || "",
    year: d.year || bs.year || blI.year || be.year || null,
    pieces: d.num_parts || bs.pieces || null, minifigs: bs.minifigs || null, theme: bs.theme || null,
    image: d.set_img_url || bs.image || blI.image || "",
    rrp: bs.rrp || be.rrp || null,
    prices: {
      bricklink: { status: blN.status, new: blN, used: blU },
      brickeconomy: be,
      brickowl: bo,
      brickset: { status: bs.status, rrp: bs.rrp || null, saved: !!bs.saved, asOf: bs.asOf || null },
      lego: { status: bs.status, retail: bs.rrp || null, stillSold: !!bs.stillSold, availability: bs.availability || "" },
      ebay: eb,
      bestbuy: bby
    },
    rebrickable: { status: rb.status }
  };
}

function lookupMinifig_(q) {
  // Rebrickable uses fig-000123; BrickLink and BrickEconomy use sw0001-style ids
  var rb = /^fig-/i.test(q) ? rb_("minifigs/" + encodeURIComponent(q) + "/") : rb_("minifigs/?search=" + encodeURIComponent(q) + "&page_size=1");
  var rbd = rb.data && rb.data.results ? rb.data.results[0] : rb.data;
  var blNo = /^fig-/i.test(q) ? null : q;
  var blI = blNo ? blItem_("MINIFIG", blNo) : { status: "needs BrickLink id" };
  var blN = blNo ? blSold_("MINIFIG", blNo, "N") : blI, blU = blNo ? blSold_("MINIFIG", blNo, "U") : blI;
  var be = blNo ? brickeconomy_("minifig", blNo) : { status: "needs BrickLink id" };
  var bo = blNo ? brickowl_("minifig", blNo) : { status: "needs BrickLink id" };
  return {
    found: !!(rbd || blI.status === "ok" || be.status === "ok"), type: "minifig", number: q,
    name: blI.name || (rbd && rbd.name) || be.name || "", year: blI.year || be.year || null,
    pieces: rbd ? rbd.num_parts : null, image: (rbd && rbd.set_img_url) || blI.image || "",
    rrp: null,
    prices: { bricklink: { status: blN.status, new: blN, used: blU }, brickeconomy: be, brickowl: bo },
    rebrickable: { status: rb.status, id: rbd ? rbd.set_num : null }
  };
}

function lookupPart_(q, color) {
  var rb = rb_("parts/" + encodeURIComponent(q) + "/");
  var d = rb.data || {};
  var blNo = d.external_ids && d.external_ids.BrickLink && d.external_ids.BrickLink[0] || q;
  var blI = blItem_("PART", blNo);
  var known = bl_("/items/PART/" + encodeURIComponent(blNo) + "/colors");
  var names = {};
  (blColors_().colors || []).forEach(function (c) { names[c.id] = c.name; });
  var colors = known.status === "ok" ? (known.data || []).map(function (k) { return { id: k.color_id, name: names[k.color_id] || ("Color " + k.color_id), qty: k.quantity }; }) : [];
  var useColor = color || (colors.length === 1 ? colors[0].id : null);
  var blN = useColor ? blSold_("PART", blNo, "N", useColor) : { status: colors.length ? "pick a color" : known.status };
  var blU = useColor ? blSold_("PART", blNo, "U", useColor) : blN;
  return {
    found: rb.status === "ok" || blI.status === "ok", type: "part", number: q, bricklinkNo: blNo,
    name: d.name || blI.name || "", year: d.year_from || blI.year || null,
    image: d.part_img_url || blI.image || "", rrp: null,
    color: useColor ? { id: +useColor, name: names[useColor] || "" } : null, colors: colors,
    prices: { bricklink: { status: blN.status, new: blN, used: blU } },
    rebrickable: { status: rb.status }
  };
}

function lookupElement_(q) {
  var rb = rb_("elements/" + encodeURIComponent(q) + "/");
  if (rb.status !== "ok") return { found: false, type: "element", number: q, rebrickable: { status: rb.status }, prices: {} };
  var d = rb.data, part = d.part || {}, col = d.color || {};
  var blColor = col.external_ids && col.external_ids.BrickLink && col.external_ids.BrickLink.ext_ids ? col.external_ids.BrickLink.ext_ids[0] : null;
  var r = lookupPart_(part.part_num, blColor);
  r.type = "element"; r.number = q; r.elementOf = part.part_num;
  r.image = d.element_img_url || r.image;
  if (col.name && !r.color) r.color = { id: blColor, name: col.name };
  return r;
}

/* ---------- Brick Owl (raw check) ----------
 * Its docs do not list response fields, so ?owl=75192-1 shows what the key returns before
 * any figure is used in a price. Prices are in GBP.
 */
function owlCall_(method, args) {
  var key = prop_("BRICKOWL_API_KEY");
  if (!key) return { status: "no key" };
  var q = Object.keys(args).map(function (k) { return k + "=" + encodeURIComponent(args[k]); }).join("&");
  var r = fetchJson_("https://api.brickowl.com/v1/catalog/" + method + "?key=" + encodeURIComponent(key) + "&" + q);
  return { status: r.code === 200 ? "ok" : "error " + r.code, data: r.json, text: r.json ? undefined : String(r.text).slice(0, 200) };
}
// Brick Owl sold averages in USD: last 6 months, or 2 years when there were no 6-month sales
function gbpUsd_() {
  return cached_("fx:gbpusd", function () {
    var r = fetchJson_("https://api.frankfurter.dev/v1/latest?base=GBP&symbols=USD");
    var rate = r.json && r.json.rates && parseFloat(r.json.rates.USD);
    return { rate: rate > 0 ? rate : null };
  }, function (v) { return !!v.rate; }).rate;
}
function brickowl_(kind, no) {
  if (!prop_("BRICKOWL_API_KEY")) return { status: "no key" };
  return cached_("bo:" + kind + ":" + String(no).toLowerCase(), function () {
    var ids = owlCall_("id_lookup", kind === "set" ? { id: no, type: "Set", id_type: "set_number" } : { id: no, type: "Minifigure", id_type: "bl_item_no" });
    if (ids.status !== "ok") return { status: ids.status };
    var boid = ids.data && ids.data.boids && ids.data.boids[0];
    if (!boid) return { status: "not found" };
    var h = owlCall_("price_history", { boid: boid });
    if (h.status !== "ok" || !h.data) return { status: h.status === "ok" ? "error no data" : h.status };
    var fx = gbpUsd_();
    if (!fx) return { status: "error no exchange rate" };
    function sold(c) {
      var six = num_(h.data["6months_average_" + c]), two = num_(h.data["2year_average_" + c]), v = six || two;
      return { value: v ? Math.round(v * fx * 100) / 100 : null, window: six ? "6 months" : (two ? "2 years" : null) };
    }
    var n = sold("new"), u = sold("used");
    return { status: "ok", boid: boid, newValue: n.value, newWindow: n.window, usedValue: u.value, usedWindow: u.window, gbpUsd: fx };
  }, function (v) { return v.status === "ok" || v.status === "not found"; });
}
function owlCheck_(no) {
  var ids = owlCall_("id_lookup", { id: no, type: "Set", id_type: "set_number" });
  if (ids.status !== "ok") return { idLookup: ids };
  var boids = ids.data && (ids.data.boids || ids.data);
  var boid = Array.isArray(boids) ? boids[0] : null;
  return { idLookup: ids, boid: boid, priceHistory: boid ? owlCall_("price_history", { boid: boid }) : null };
}

/* Route lookups through doGet. doGet has already checked the sign-in (authorize_) before calling this. */
function lookupRoute_(q) {
  if (q.status) { var st = sourceStatus_(); st.brickeconomyUse = beUse_(); return st; }
  if (q.owl) return owlCheck_(q.owl);
  if (q.colors) return blColors_();
  if (q.lookup) return lookup_(q.lookup, q.type, q.color, q.debug);
  return null;
}

/*
 * ---------- Collection sync: Brickset is the master ----------
 *
 * Extra Script properties:
 *   BRICKSET_USERNAME, BRICKSET_PASSWORD        to read (and only read) your Brickset collection
 *   REBRICKABLE_USERNAME, REBRICKABLE_PASSWORD  to read and update your Rebrickable sets
 *   (or REBRICKABLE_USER_TOKEN if you already have one)
 *
 * What each site allows:
 *   Brickset     read sets with new/used quantities, and loose minifigs        -> master
 *   Rebrickable  read and write owned sets; minifigs are read-only there       -> pushed by this script
 *   BrickLink    no API for personal collections or wanted lists; the Store API
 *                inventory would list items FOR SALE, so it is never touched    -> wanted-list XML to upload
 *   BrickEconomy no collection API confirmed                                    -> CSV export
 *
 * Requests (add &id_token=... from Google sign-in, or &token=... before that is set up):
 *   GET  ?collection=1          your Brickset collection (sets + minifigs)
 *   GET  ?sync=preview          what would change on Rebrickable, plus BrickLink XML and CSV
 *   POST {"action":"apply","removeExtras":false,"token":"..."}   push to Rebrickable (in batches)
 */

var BS = "https://brickset.com/api/v3.asmx/";
var RB = "https://rebrickable.com/api/v3/";

/* ---------- Brickset ---------- */
function bsCall_(method, fields) {
  fields.apiKey = prop_("BRICKSET_API_KEY");
  if (!fields.apiKey) throw new Error("BRICKSET_API_KEY is not set");
  var r = UrlFetchApp.fetch(BS + method, { method: "post", payload: fields, muteHttpExceptions: true, headers: { "User-Agent": UA } });
  var j; try { j = JSON.parse(r.getContentText()); } catch (e) { throw new Error("Brickset " + method + ": unexpected reply (" + r.getResponseCode() + ")"); }
  if (j.status !== "success") throw new Error("Brickset " + method + ": " + (j.message || "error"));
  return j;
}
function bsHash_() {
  var p = PropertiesService.getScriptProperties(), hash = p.getProperty("BRICKSET_USER_HASH");
  if (hash) {
    try { bsCall_("checkUserHash", { userHash: hash }); return hash; } catch (e) { /* expired: log in again */ }
  }
  var u = prop_("BRICKSET_USERNAME"), pw = prop_("BRICKSET_PASSWORD");
  if (!u || !pw) throw new Error("Set BRICKSET_USERNAME and BRICKSET_PASSWORD in Script properties");
  hash = bsCall_("login", { username: u, password: pw }).hash;
  p.setProperty("BRICKSET_USER_HASH", hash);
  return hash;
}
function bricksetCollection_() {
  var hash = bsHash_(), sets = [], page = 1;
  while (true) {
    var j = bsCall_("getSets", { userHash: hash, params: JSON.stringify({ owned: 1, pageSize: 500, pageNumber: page }) });
    (j.sets || []).forEach(function (s) {
      var c = s.collection || {};
      var qty = parseInt(c.qtyOwned, 10) || 0, qNew = parseInt(c.qtyOwnedNew, 10) || 0, qUsed = parseInt(c.qtyOwnedUsed, 10) || 0;
      sets.push({
        set: s.number + "-" + (s.numberVariant || 1), name: s.name, year: s.year, theme: s.theme,
        image: s.image && s.image.imageURL, rrp: s.LEGOCom && s.LEGOCom.US ? num_(s.LEGOCom.US.retailPrice) : null,
        qty: qty || 1, qtyNew: qNew, qtyUsed: qUsed, setID: s.setID
      });
    });
    if (!j.sets || j.sets.length < 500 || page > 40) break;
    page++;
  }
  var figs = [];
  try {
    var m = bsCall_("getMinifigCollection", { userHash: hash, params: JSON.stringify({ owned: 1 }) });
    figs = (m.minifigs || []).map(function (f) {
      return { set: f.minifigNumber, name: f.name, qty: parseInt(f.ownedTotal, 10) || 0, loose: parseInt(f.ownedLoose, 10) || 0, inSets: parseInt(f.ownedInSets, 10) || 0 };
    }).filter(function (f) { return f.qty > 0; });
  } catch (e) { figs = { error: String(e.message || e) }; }
  return { sets: sets, minifigs: figs, pulled: new Date().toISOString() };
}

/* ---------- Rebrickable user sets ---------- */
function rbKey_() { var k = prop_("REBRICKABLE_API_KEY"); if (!k) throw new Error("REBRICKABLE_API_KEY is not set"); return k; }
function rbToken_() {
  var p = PropertiesService.getScriptProperties(), t = p.getProperty("REBRICKABLE_USER_TOKEN");
  if (t) return t;
  var u = prop_("REBRICKABLE_USERNAME"), pw = prop_("REBRICKABLE_PASSWORD");
  if (!u || !pw) throw new Error("Set REBRICKABLE_USERNAME and REBRICKABLE_PASSWORD (or REBRICKABLE_USER_TOKEN) in Script properties");
  var r = UrlFetchApp.fetch(RB + "users/_token/", { method: "post", payload: { username: u, password: pw }, headers: { Authorization: "key " + rbKey_(), "User-Agent": UA }, muteHttpExceptions: true });
  var j; try { j = JSON.parse(r.getContentText()); } catch (e) { j = {}; }
  t = j.user_token || j.token;
  if (!t) throw new Error("Rebrickable sign-in failed (" + r.getResponseCode() + ")");
  p.setProperty("REBRICKABLE_USER_TOKEN", t);
  return t;
}
function rbUser_(method, path, payload) {
  var opts = { method: method, headers: { Authorization: "key " + rbKey_(), "User-Agent": UA }, muteHttpExceptions: true };
  if (payload) opts.payload = payload;
  var r = UrlFetchApp.fetch(RB + "users/" + rbToken_() + "/" + path, opts);
  var code = r.getResponseCode();
  if (code === 429) throw new Error("Rebrickable is throttling requests; try again in a minute");
  var body = r.getContentText(), j = null; try { j = body ? JSON.parse(body) : null; } catch (e) { /* empty */ }
  return { code: code, json: j };
}
function rebrickableSets_() {
  var owned = {}, path = "sets/?page_size=1000", guard = 0;
  while (path && guard++ < 50) {
    var r = rbUser_("get", path);
    if (r.code !== 200 || !r.json) throw new Error("Rebrickable sets: error " + r.code);
    (r.json.results || []).forEach(function (row) {
      var sn = row.set && row.set.set_num; if (!sn) return;
      owned[sn] = (owned[sn] || 0) + (parseInt(row.quantity, 10) || 1);   // same set in several lists adds up
    });
    path = r.json.next ? r.json.next.split("/users/")[1].split("/").slice(1).join("/") : null;
    if (path) Utilities.sleep(1100);
  }
  return owned;
}

/* ---------- Plan, files, apply ---------- */
function syncPlan_() {
  var master = bricksetCollection_();
  var want = {};
  master.sets.forEach(function (s) { want[s.set] = (want[s.set] || 0) + s.qty; });
  var rb = null, rbError = null;
  try { rb = rebrickableSets_(); } catch (e) { rbError = String(e.message || e); }
  var add = [], update = [], extra = [];
  if (rb) {
    Object.keys(want).forEach(function (k) {
      if (!(k in rb)) add.push({ set: k, qty: want[k] });
      else if (rb[k] !== want[k]) update.push({ set: k, from: rb[k], qty: want[k] });
    });
    Object.keys(rb).forEach(function (k) { if (!(k in want)) extra.push({ set: k, qty: rb[k] }); });
  }
  return {
    master: { sets: master.sets.length, units: master.sets.reduce(function (a, s) { return a + s.qty; }, 0), minifigs: Array.isArray(master.minifigs) ? master.minifigs.length : 0 },
    rebrickable: rbError ? { error: rbError } : { add: add, update: update, extra: extra, inSync: !add.length && !update.length && !extra.length },
    bricklinkXml: bricklinkXml_(master),
    csv: collectionCsv_(master),
    collection: master
  };
}
function xmlEsc_(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
// BrickLink wanted-list upload format (Wanted > Upload on bricklink.com)
function bricklinkXml_(m) {
  var items = m.sets.map(function (s) {
    return "  <ITEM>\n    <ITEMTYPE>S</ITEMTYPE>\n    <ITEMID>" + xmlEsc_(s.set) + "</ITEMID>\n    <MINQTY>" + s.qty + "</MINQTY>\n    <CONDITION>" + (s.qtyUsed && !s.qtyNew ? "U" : "N") + "</CONDITION>\n  </ITEM>";
  });
  (Array.isArray(m.minifigs) ? m.minifigs : []).forEach(function (f) {
    items.push("  <ITEM>\n    <ITEMTYPE>M</ITEMTYPE>\n    <ITEMID>" + xmlEsc_(f.set) + "</ITEMID>\n    <MINQTY>" + f.qty + "</MINQTY>\n  </ITEM>");
  });
  return "<INVENTORY>\n" + items.join("\n") + "\n</INVENTORY>\n";
}
function collectionCsv_(m) {
  var q = function (v) { return '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"'; };
  var rows = [["Number", "Type", "Name", "Year", "Qty", "Qty new", "Qty used"]];
  m.sets.forEach(function (s) { rows.push([s.set, "Set", s.name, s.year, s.qty, s.qtyNew, s.qtyUsed]); });
  (Array.isArray(m.minifigs) ? m.minifigs : []).forEach(function (f) { rows.push([f.set, "Minifig", f.name, "", f.qty, "", ""]); });
  return rows.map(function (r) { return r.map(q).join(","); }).join("\n") + "\n";
}

// Push in batches so one run stays inside Apps Script's time limit; the app repeats until done
function syncApply_(removeExtras) {
  var plan = syncPlan_();
  if (plan.rebrickable.error) return { error: plan.rebrickable.error };
  var jobs = [];
  plan.rebrickable.add.concat(plan.rebrickable.update).forEach(function (x) { jobs.push({ set: x.set, qty: x.qty }); });
  if (removeExtras) plan.rebrickable.extra.forEach(function (x) { jobs.push({ set: x.set, qty: 0 }); });
  var started = Date.now(), done = [], failed = [];
  for (var i = 0; i < jobs.length && Date.now() - started < 270000; i++) {
    var j = jobs[i];
    // PUT creates the set if missing; quantity 0 deletes it
    var r = rbUser_("put", "sets/" + encodeURIComponent(j.set) + "/", { quantity: String(j.qty) });
    if (r.code >= 200 && r.code < 300) done.push(j); else failed.push({ set: j.set, qty: j.qty, code: r.code });
    Utilities.sleep(1100);
  }
  return { done: done, failed: failed, remaining: jobs.length - done.length - failed.length };
}

function syncRoute_(q) {
  if (q.collection) return bricksetCollection_();
  if (q.sync === "preview") return syncPlan_();
  return null;
}
function doPost(e) {
  var out;
  try {
    var body = JSON.parse(e.postData && e.postData.contents || "{}");
    authorize_({ session: body.session, idToken: body.id_token, token: body.token });
    if (body.action === "apply") out = syncApply_(!!body.removeExtras);
    else throw new Error("Unknown action");
  } catch (err) { out = { error: String(err && err.message || err) }; }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

