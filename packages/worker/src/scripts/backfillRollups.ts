/**
 * Calculates all rollups again from the raw checks. Needed after an older version has run, because that one
 * writes none. Safe to stop, to repeat, and to run while Sentinel works, but not next to an older worker.
 *
 *   node dist/scripts/backfillRollups.js
 */
import dotenv from "dotenv";
import path from "path";
dotenv.config({ path: path.resolve(__dirname, "../../../../.env") });

import { pool } from "../config/db";
import { backfillRollups } from "../services/rollups";

backfillRollups()
  .then(({ days, changed }) => {
    console.log(`Compared ${days} day(s) of services with their checks. Corrected 5-minute rows: ${changed}.`);
    return pool.end();
  })
  .catch((error) => {
    console.error(`Failed: ${error.message}. Run it again to continue.`);
    process.exit(1);
  });
