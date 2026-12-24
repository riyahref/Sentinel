import { firstHeldOut } from "./errorPairs/firstHeldOut";
import { heldOut } from "./errorPairs/heldOut";
import { measure } from "./errorPairs/measure";
import { secondHeldOut } from "./errorPairs/secondHeldOut";
import { tuning } from "./errorPairs/tuning";

/**
 * The target was 95% precision and 80% recall. No design reached it on pairs it hadn't seen, so the owner
 * accepted the third one with what it measured there: 90.9% and 75.0%. This test keeps it from getting worse.
 */
it.each([
  ["known", [...tuning, ...firstHeldOut, ...secondHeldOut], 0.95, 0.8],
  ["held-out", heldOut, 0.9, 0.75],
])("groups the %s pairs as well as measured", (_name, pairs, precision, recall) => {
  const quality = measure(pairs);
  // Shown by a failure, together with the pairs that are wrong.
  expect({ ...quality, good: quality.precision >= precision && quality.recall >= recall }).toMatchObject({ good: true });
});
