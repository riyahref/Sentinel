"use strict";

/** Calls another service and turns every failure into one readable error. */
async function callService(name, url, { headers = {}, timeoutMs = 1500 } = {}) {
  let response;
  try {
    response = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    throw new Error(`${name} could not be reached: ${error.cause?.message ?? error.message}`);
  }
  if (!response.ok) {
    throw new Error(`${name} answered ${response.status} ${response.statusText}`);
  }
  return response.json();
}

const charge = ({ settings }) =>
  callService(settings.PAYMENTS_NAME ?? "Payment service", `${settings.PAYMENTS_URL}/work`, { headers: { Authorization: `Bearer ${settings.PAYMENTS_TOKEN ?? "lab"}` } });

const stock = ({ settings }) => callService("Inventory service", `${settings.PAYMENTS_URL}/work`);

module.exports = { charge, stock, callService };
