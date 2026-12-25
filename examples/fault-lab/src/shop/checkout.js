"use strict";

const { applyDiscount } = require("./pricing");

/** Orders without an address exist since guests can order. */
function shippingCountry(order) {
  return order.address.country;
}

async function checkout({ newData }) {
  const order = { id: 1041, items: [{ price: 12 }], address: newData ? undefined : { country: "NL" } };
  return { country: shippingCountry(order), total: applyDiscount(order.items) };
}

async function currency({ newRelease }) {
  const cart = newRelease ? { lines: [{ price: 12 }] } : { currency: { code: "EUR" }, lines: [{ price: 12 }] };
  const settings = newRelease ? cart.settings : cart;
  return settings.currency.code;
}

/** The tax rules moved to a package of their own in the new release. */
async function tax({ newRelease }) {
  return newRelease ? require("./tax-rules").rate("NL") : 0.21;
}

module.exports = { checkout, currency, tax };
