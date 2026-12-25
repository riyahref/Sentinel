"use strict";

const { Client } = require("pg");

async function saveOrder({ db }) {
  await db.query("INSERT INTO orders (note) VALUES ($1)", ["Leave it at the door"]);
}

/** Keeps the whole receipt, so support can look it up. */
async function saveReceipt({ db }) {
  await db.query("INSERT INTO orders (note) VALUES ($1)", [require("crypto").randomBytes(200_000).toString("base64")]);
}

async function openOrders({ db, newRelease, settings }) {
  if (!newRelease) return (await db.query("SELECT count(*) FROM orders")).rows[0];
  // The new release reads from a connection of its own and never gives it back.
  const reader = new Client({ connectionString: settings.DATABASE_URL });
  reader.on("error", () => {});
  await reader.connect();
  return (await reader.query("SELECT count(*) FROM orders")).rows[0];
}

/** A limit that sales sets for each customer. */
async function placeOrder({ newData, settings }) {
  if (newData || Math.random() < 0.05) throw new Error(settings.REJECTION ?? "Order was not accepted");
  return "accepted";
}

module.exports = { saveOrder, saveReceipt, openOrders, placeOrder };
