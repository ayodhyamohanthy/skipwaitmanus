import { describe, expect, it } from "vitest";
import { typedRemainder } from "./typedRemainder";

// ASK-link-dropped-key (1 Jan 2027): the strings below are the ones the failing run printed, not invented ones.
const TARGET = "https://careers.acme.example/jobs/mycto1ut6-product-designer";
const LOST_D = "https://careers.acme.example/jobs/mycto1ut6-product-esigner";

describe("typedRemainder", () => {
  it("keeps the prefix that was typed correctly and retypes only from the dropped key", () => {
    const { prefix, remainder } = typedRemainder(LOST_D, TARGET);
    expect(prefix).toBe("https://careers.acme.example/jobs/mycto1ut6-product-");
    expect(remainder).toBe("designer");
    // The whole point: the repair is a fraction of the typing, not another roll of the same dice.
    expect(remainder.length).toBeLessThan(TARGET.length / 4);
  });

  it("retypes everything into an empty field", () => {
    expect(typedRemainder("", TARGET)).toEqual({ prefix: "", remainder: TARGET });
  });

  it("retypes nothing when the field already holds the link", () => {
    expect(typedRemainder(TARGET, TARGET)).toEqual({ prefix: TARGET, remainder: "" });
  });

  it("retypes from the first difference when the field diverges early", () => {
    expect(typedRemainder("https://careers.other.example", TARGET)).toEqual({
      prefix: "https://careers.",
      remainder: "acme.example/jobs/mycto1ut6-product-designer",
    });
  });

  it("converges when the field drops a key twice and then keeps up, which is what the loop in writeAsk relies on", () => {
    // A loaded runner loses keys for a moment, not forever: two attempts drop one key each, the rest land. The repair
    // has to converge inside the five attempts the loop allows, and it has to converge by typing less each time.
    const drops = [7, 21];
    let field = "";
    let attempts = 0;
    let typedChars = 0;
    while (field !== TARGET && attempts < 5) {
      attempts += 1;
      const { prefix, remainder } = typedRemainder(field, TARGET);
      const drop = drops[attempts - 1];
      const typed = drop === undefined
        ? remainder
        : remainder.slice(0, drop % Math.max(1, remainder.length)) + remainder.slice((drop % Math.max(1, remainder.length)) + 1);
      typedChars += typed.length;
      field = prefix + typed;
    }
    expect(attempts).toBeLessThanOrEqual(5);
    expect(field).toBe(TARGET);
    // The old repair typed the whole link once per attempt, so three attempts typed it three times over. Repairing
    // from the divergence types strictly less than that even when both drops land early in what remains.
    expect(typedChars).toBeLessThan(TARGET.length * 3);
  });
});
