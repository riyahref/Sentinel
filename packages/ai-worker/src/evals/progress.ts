import fs from "fs";
import path from "path";
import { EvalResult } from "./score";

/** What a run was made with. Results of another model or prompt must never be mixed in. */
export interface RunKey {
  set: string;
  system: string;
  model: string | null;
  promptVersion: string | null;
}

/**
 * One line for each finished scenario, written at once. So a run can end at the daily limit and go on
 * another day. A line that was cut off by a crash is ignored, and that scenario runs again.
 */
export class Progress {
  readonly results: EvalResult[] = [];

  constructor(private readonly file: string, key: RunKey) {
    const head = JSON.stringify(key);
    if (!fs.existsSync(file)) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, `${head}\n`);
      return;
    }
    const [first, ...lines] = fs.readFileSync(file, "utf8").split(/\r?\n/);
    if (first !== head) throw new Error(`${file} belongs to another run: ${first}. Choose another file`);
    for (const line of lines) {
      try {
        if (line) this.results.push(JSON.parse(line));
      } catch {
        // Ends with a line break again, so the next result starts on a line of its own.
        fs.appendFileSync(file, "\n");
      }
    }
  }

  isDone(id: string): boolean {
    return this.results.some((result) => result.id === id);
  }

  add(result: EvalResult): void {
    fs.appendFileSync(this.file, `${JSON.stringify(result)}\n`);
    this.results.push(result);
  }
}
