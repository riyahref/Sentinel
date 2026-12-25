"use strict";

/** The only address that the load test checks. Answers after about 10 ms, in a container without a way out. */
require("http").createServer((_req, res) => setTimeout(() => res.end("ok"), 10)).listen(8080);
