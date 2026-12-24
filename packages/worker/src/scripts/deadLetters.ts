/**
 * Shows messages the worker gave up on, or sends them through their stream again.
 *
 *   node dist/scripts/deadLetters.js list
 *   node dist/scripts/deadLetters.js replay <stream> <id>
 *   node dist/scripts/deadLetters.js replay <stream> --all
 */
import dotenv from "dotenv";
import path from "path";
dotenv.config({ path: path.resolve(__dirname, "../../../../.env") });

import type Redis from "ioredis";
import { CHECKS_STREAM_NAME, ERRORS_STREAM_NAME, NOTIFICATIONS_STREAM_NAME, checkResultSchema } from "@sentinel/shared";
import { CHECK_RETENTION_DAYS, DeadLetter, isPastCheckRetention, listDeadLetters, replayDeadLetter } from "@sentinel/platform";
import { redis } from "../config/redis";

const STREAMS = [CHECKS_STREAM_NAME, ERRORS_STREAM_NAME, NOTIFICATIONS_STREAM_NAME];

function refusal(stream: string, letter: DeadLetter): string | null {
  if (stream !== CHECKS_STREAM_NAME) {
    return null;
  }
  try {
    const { checkedAt } = checkResultSchema.parse(JSON.parse(letter.payload));
    return isPastCheckRetention(checkedAt) ? `the check is older than ${CHECK_RETENTION_DAYS} days` : null;
  } catch {
    return "the payload is not a valid check";
  }
}

export async function run(client: Redis, args: string[], print: (line: string) => void): Promise<number> {
  const [command, stream, id] = args;
  if (command === "list") {
    for (const name of STREAMS) {
      const letters = await listDeadLetters(client, name, 1000);
      print(`${name}: ${letters.length}`);
      for (const letter of letters) {
        print(`  ${letter.id}  deliveries=${letter.deliveries}  ${letter.error}  ${letter.payload.slice(0, 300)}`);
      }
    }
    return 0;
  }
  if (command !== "replay" || !STREAMS.includes(stream) || !id) {
    print(`Usage: deadLetters.js list | replay <${STREAMS.join("|")}> <id|--all>`);
    return 1;
  }
  const letters = (await listDeadLetters(client, stream, 10_000)).filter((letter) => id === "--all" || letter.id === id);
  let failed = letters.length === 0 && id !== "--all";
  for (const letter of letters) {
    const reason = refusal(stream, letter);
    if (reason) {
      print(`${letter.id}: not replayed, ${reason}`);
      failed = true;
    } else if (await replayDeadLetter(client, stream, letter.id)) {
      print(`${letter.id}: replayed`);
    }
  }
  if (letters.length === 0) print("No matching dead letter");
  return failed ? 1 : 0;
}

if (require.main === module) {
  run(redis, process.argv.slice(2), console.log).then(
    (code) => process.exit(code),
    (error) => {
      console.error(`Failed: ${error.message}`);
      process.exit(1);
    }
  );
}
