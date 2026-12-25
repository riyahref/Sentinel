"use strict";

/** The new release keeps the number as a number. */
async function invoiceNumber({ newRelease }) {
  const invoice = { number: newRelease ? 1041 : "1041" };
  return invoice.number.padStart(8, "0");
}

/** The new release returns the lines by product instead of as a list. */
async function invoiceLines({ newRelease }) {
  const lines = newRelease ? { "A-7": 12, "B-1": 3 } : [12, 3];
  return [...lines].length;
}

/** Quantities were whole numbers until fabric was sold by the metre. */
async function countItems({ newData }) {
  return String(BigInt(newData ? 1.5 : 2) * 3n);
}

/** Pads a title on the cover. A long title leaves less than nothing. */
async function coverTitle({ newData }) {
  const title = newData ? "Our unforgettable summer holiday in Brittany" : "Summer";
  return title + " ".repeat(30 - title.length);
}

/** The signed permission to use the partner's interface, checked the way a token library does. */
async function partnerOffer({ settings }) {
  if (settings.PARTNER_TOKEN_EXPIRES === "past") {
    throw Object.assign(new Error("jwt expired"), { name: "TokenExpiredError" });
  }
  return "offer";
}

module.exports = { invoiceNumber, invoiceLines, countItems, coverTitle, partnerOffer };
