import { fingerprint } from "../../fingerprint";
import { LabelledPair } from "./pair";

export interface Quality {
  pairs: number;
  /** Same bug and grouped, two bugs but grouped, same bug but not grouped, two bugs and not grouped. */
  truePositives: number;
  falsePositives: number;
  falseNegatives: number;
  trueNegatives: number;
  precision: number;
  recall: number;
  wrong: string[];
}

export function measure(pairs: LabelledPair[]): Quality {
  const judged = pairs.map(({ name, same, a, b }) => ({ name, same, grouped: fingerprint(a).value === fingerprint(b).value }));
  const count = (same: boolean, grouped: boolean) => judged.filter((pair) => pair.same === same && pair.grouped === grouped).length;
  const [truePositives, falsePositives, falseNegatives, trueNegatives] = [count(true, true), count(false, true), count(true, false), count(false, false)];
  return {
    pairs: pairs.length, truePositives, falsePositives, falseNegatives, trueNegatives,
    precision: truePositives / (truePositives + falsePositives),
    recall: truePositives / (truePositives + falseNegatives),
    wrong: judged.filter(({ same, grouped }) => same !== grouped).map(({ name, grouped }) => `${grouped ? "grouped" : "split"}: ${name}`),
  };
}
