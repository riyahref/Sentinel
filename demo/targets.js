"use strict";

/** Plays the 12 services of the demo. Which one it is depends on the name it is called by. */

const http = require("http");
const { SERVICES } = require("./data");

const byHost = new Map(SERVICES.map((service) => [`${service.host}.shop.demo`, service]));

http
  .createServer((request, response) => {
    const service = byHost.get((request.headers.host ?? "").split(":")[0]);
    if (!service) {
      response.writeHead(404).end();
      return;
    }
    const latency = service.latency * (0.85 + Math.random() * 0.3);
    setTimeout(() => response.writeHead(service.isDown ? 503 : 200).end(service.isDown ? "Service Unavailable" : "ok"), latency);
  })
  .listen(80);
