import { NextFunction, Request, Response } from "express";
import { countRequest } from "../services/requestStats";

const ID = /[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi;

export function requestMetrics(req: Request, res: Response, next: NextFunction): void {
  const start = process.hrtime.bigint();
  let matched: Request["route"];
  let route = "none";
  // Express sets this when a route matches. Later is too late: after an error the router's own path is gone.
  Object.defineProperty(req, "route", {
    configurable: true,
    get: () => matched,
    set(value: Request["route"]) {
      matched = value;
      route = (req.baseUrl.replace(ID, ":id") + value.path).replace(/(.)\/$/, "$1");
    },
  });
  res.on("finish", () => {
    countRequest(req.method, route, res.statusCode, Number(process.hrtime.bigint() - start) / 1e9);
  });
  next();
}
