"use strict";

/**
 * Loaded into every test. A connection to a public address or name fails at once, so no test can reach a real
 * model, Slack or anything else outside. Private addresses and names without a public ending are allowed.
 */
const dns = require("dns");
const net = require("net");

const LOCAL_NAME = /^(localhost|host\.docker\.internal|[^.]+|.*\.(localhost|local|internal|invalid|test|example))$/i;
const PRIVATE = new net.BlockList();
for (const [address, bits, family] of [
  ["127.0.0.0", 8, "ipv4"], ["10.0.0.0", 8, "ipv4"], ["172.16.0.0", 12, "ipv4"], ["192.168.0.0", 16, "ipv4"], ["0.0.0.0", 8, "ipv4"],
  ["169.254.0.0", 16, "ipv4"], ["192.0.2.0", 24, "ipv4"], ["198.51.100.0", 24, "ipv4"], ["203.0.113.0", 24, "ipv4"],
  ["::1", 128, "ipv6"], ["fc00::", 7, "ipv6"], ["fe80::", 10, "ipv6"], ["2001:db8::", 32, "ipv6"],
]) PRIVATE.addSubnet(address, bits, family);

function isAllowed(host) {
  const name = String(host ?? "localhost").replace(/^\[|\]$/g, "");
  const family = net.isIP(name);
  return family ? PRIVATE.check(name, family === 6 ? "ipv6" : "ipv4") : LOCAL_NAME.test(name);
}

const blocked = (host) => Object.assign(new Error(`This test tried to reach the internet: ${host}`), { code: "ETESTINTERNET" });

const MARK = Symbol.for("sentinel.noInternet");
if (!net.Socket.prototype[MARK]) {
  net.Socket.prototype[MARK] = true;

  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (...args) {
    const first = Array.isArray(args[0]) ? args[0][0] : args[0];
    const host = first && typeof first === "object" ? (first.path ? null : first.host) : typeof args[1] === "string" ? args[1] : null;
    if (host && !isAllowed(host)) {
      process.nextTick(() => this.destroy(blocked(host)));
      return this;
    }
    return connect.apply(this, args);
  };

  const refuse = (target, method) => {
    const original = target[method];
    target[method] = function (host, ...rest) {
      if (isAllowed(host)) return original.call(this, host, ...rest);
      const callback = rest[rest.length - 1];
      if (typeof callback !== "function") return Promise.reject(blocked(host));
      process.nextTick(callback, blocked(host));
      return undefined;
    };
  };
  for (const method of ["lookup", "resolve", "resolve4", "resolve6"]) {
    refuse(dns, method);
    refuse(dns.promises, method);
  }
}

module.exports = { isAllowed };
