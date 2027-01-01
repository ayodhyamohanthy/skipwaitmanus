/**
 * ASK-link-dropped-key (1 Jan 2027): a browser field typed key by key can lose a key on a loaded runner, and the
 * repair matters. `writeAsk` in `e2e/fixtures.ts` used to clear the field and retype the whole link, which treats a
 * dropped key as bad luck and re-rolls the dice - and it lost on three unrelated pull requests in one afternoon
 * (#7850, #7873, #7922). The #7922 run named the mechanism exactly: expected `.../mycto1ut6-product-designer`, the
 * field held `.../mycto1ut6-product-esigner`, one key gone from the middle, with all three attempts losing one.
 *
 * This is the repair rule: find where the field diverged and retype only from there. Setting the common prefix and
 * typing the remainder means a second drop costs one more repair instead of a full re-roll, and the work shrinks as
 * the field converges.
 */
export function typedRemainder(current: string, target: string): { prefix: string; remainder: string } {
  let common = 0;
  while (common < current.length && common < target.length && current[common] === target[common]) common += 1;
  return { prefix: target.slice(0, common), remainder: target.slice(common) };
}
