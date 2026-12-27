"use strict";

function mailHost(settings) {
  if (!settings.SMTP_HOST) throw new Error("SMTP_HOST is not set");
  return settings.SMTP_HOST;
}

async function sendConfirmation({ settings }) {
  return `queued at ${mailHost(settings)}`;
}

/** The mail provider's answer, as its client library reports it. */
async function sendReceipt({ settings }) {
  if (settings.SMTP_PASSWORD !== "current") {
    throw Object.assign(new Error("Invalid login: 535 5.7.8 Authentication failed for shop@mail.example.com"), { name: "SMTPError" });
  }
  return "sent";
}

/** Text that customers write themselves ends up in the error. */
async function sendGiftNote({ settings, newData }) {
  if (newData) throw new Error(`Gift note can't be printed: ${settings.GIFT_NOTE}`);
  return "printed";
}

module.exports = { sendConfirmation, sendReceipt, sendGiftNote };
