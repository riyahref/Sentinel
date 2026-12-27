"use strict";

function applyDiscount(items) {
  return items.reduce((sum, { price }) => sum + price, 0);
}

/** Reads the price list. Suppliers send it as text. */
async function importPrices({ newData }) {
  const file = newData ? '{"sku": "A-7", "price": 12,}' : '{"sku": "A-7", "price": 12}';
  return JSON.parse(file).price;
}

/** The end of the promotion comes from the content system. */
async function promotionEnd({ newData }) {
  const day = newData ? "2026-02-30T25:00" : "2026-02-20T12:00";
  return new Date(day).toISOString();
}

module.exports = { applyDiscount, importPrices, promotionEnd };
