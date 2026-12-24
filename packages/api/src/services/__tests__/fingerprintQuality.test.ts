import { firstHeldOut } from "./errorPairs/firstHeldOut";
import { heldOut } from "./errorPairs/heldOut";
import { measure } from "./errorPairs/measure";
import { secondHeldOut } from "./errorPairs/secondHeldOut";
import { tuning } from "./errorPairs/tuning";

it.each([["tuning", [...tuning, ...firstHeldOut, ...secondHeldOut]], ["held-out", heldOut]])("groups the %s pairs with 95%% precision and 80%% recall", (_name, pairs) => {
  const quality = measure(pairs);
  // Shown by a failure, together with the pairs that are wrong.
  expect({ ...quality, good: quality.precision >= 0.95 && quality.recall >= 0.8 }).toMatchObject({ good: true });
});
