"use strict";

const fs = require("fs");
const path = require("path");

/** Keeps a picture that a customer uploaded. */
async function saveUpload({ settings }) {
  const file = path.join(settings.UPLOAD_DIR, `${Date.now()}-${Math.random()}.jpg`);
  fs.writeFileSync(file, Buffer.alloc(64 * 1024, 1));
  return path.basename(file);
}

const watched = [];

/** Follows the log of each export, and never closes one that worked. */
async function exportOrders({ newData }) {
  try {
    for (let n = 0; n < (newData ? 40 : 0); n++) watched.push(fs.openSync("/etc/hostname"));
  } catch (error) {
    // A few are given back, or not even this error could be reported.
    watched.splice(0, 8).forEach((file) => fs.closeSync(file));
    throw error;
  }
  return watched.length;
}

/** Builds the yearly report in memory. */
async function yearlyReport({ newData }) {
  return new ArrayBuffer(newData ? 2 ** 46 : 1024).byteLength;
}

module.exports = { saveUpload, exportOrders, yearlyReport };
