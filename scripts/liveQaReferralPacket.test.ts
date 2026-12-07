// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { JOURNEY_NOTE } from "./liveQaReferrerJourney.mjs";
import { checkReferralPacket } from "./liveQaReferralPacket.mjs";

interface FixtureOptions {
  packets?: number;
  visible?: boolean;
  primaries?: number;
  links?: number;
  href?: string | null;
  jobButtons?: number;
  reasonButtons?: number;
  feedback?: boolean;
  keyboardCopies?: boolean;
  repeatCopies?: boolean;
  clipboardThrows?: boolean;
  locatorThrows?: boolean;
}

function fixture(options: FixtureOptions = {}) {
  const events: string[] = [];
  let copied = "";
  let attempts = 0;
  vi.stubGlobal("navigator", { clipboard: {
    writeText: async (text: string) => { events.push("clear"); copied = text; },
    readText: async () => {
      events.push("read");
      if (options.clipboardThrows) throw new Error("private clipboard detail");
      return copied;
    },
  } });
  const button = (reasons: boolean) => ({
    count: async () => reasons ? options.reasonButtons ?? 1 : options.jobButtons ?? 1,
    isVisible: async () => true,
    isEnabled: async () => true,
    focus: async () => { events.push("focus"); },
    press: async (key: string) => {
      events.push(key); attempts++;
      if (options.keyboardCopies !== false) copied = JOURNEY_NOTE;
    },
    click: async () => {
      events.push("click"); attempts++;
      if (options.repeatCopies !== false) copied = JOURNEY_NOTE;
    },
  });
  const feedback = {
    filter: ({ hasText }: { hasText: RegExp }) => {
      expect(hasText.test("Seeker’s reasons copied.")).toBe(true);
      expect(hasText.test("Seeker’s reasons copied. private suffix")).toBe(false);
      return { waitFor: async () => {
        if (!attempts || options.feedback === false) throw new Error("private status detail");
      } };
    },
  };
  const packet = {
    count: async () => options.packets ?? 1,
    isVisible: async () => options.visible ?? true,
    getByRole: (role: string, query?: { name?: string | RegExp; exact?: boolean; includeHidden?: boolean }) => {
      if (role === "button") {
        expect(query?.exact).toBe(true);
        expect(["Copy job link", "Copy seeker’s reasons"]).toContain(query?.name);
        return button(query?.name === "Copy seeker’s reasons");
      }
      if (role === "link") return {
        count: async () => options.links ?? 1,
        isVisible: async () => true,
        getAttribute: async (name: string) => {
          expect(name).toBe("href");
          return options.href === undefined ? "/api/documents/42" : options.href;
        },
      };
      if (role === "status") return feedback;
      throw new Error("unexpected packet role");
    },
  };
  const page = {
    getByRole: (role: string, query: { name: string; exact: boolean; includeHidden: boolean }) => {
      if (options.locatorThrows) throw new Error("private locator detail");
      expect(role).toBe("region");
      expect(query).toEqual({ name: "Referral packet", exact: true, includeHidden: true });
      return packet;
    },
    locator: (selector: string) => {
      expect(selector).toBe("[data-g-primary]");
      return { count: async () => options.primaries ?? 1 };
    },
    evaluate: async (evaluate: () => Promise<string | void>) => evaluate(),
  };
  return { page, events };
}

afterEach(() => vi.unstubAllGlobals());

describe("referral packet live DOM checker", () => {
  it.each(["pending", "accepted", "ended"])("requires DOM absence when off at %s without touching clipboard", async stage => {
    const clean = fixture({ packets: 0 });
    expect(await checkReferralPacket(clean.page, { enabled: false, stage })).toEqual([]);
    expect(clean.events).toEqual([]);
    const leaked = fixture({ packets: 1, visible: false });
    expect(await checkReferralPacket(leaked.page, { enabled: false, stage })).toEqual(["referral packet remained in the DOM without accepted access"]);
    expect(leaked.events).toEqual([]);
  });

  it.each(["pending", "ended"])("rejects hidden packet data at %s even when enabled", async stage => {
    const { page, events } = fixture({ visible: false });
    expect(await checkReferralPacket(page, { enabled: true, stage })).toHaveLength(1);
    expect(events).toEqual([]);
    const clean = fixture({ packets: 0 });
    expect(await checkReferralPacket(clean.page, { enabled: true, stage })).toEqual([]);
    expect(clean.events).toEqual([]);
  });

  it("checks the PDF link and copies original reasons by keyboard and repeat click", async () => {
    const { page, events } = fixture();
    expect(await checkReferralPacket(page, { enabled: true, stage: "accepted" })).toEqual([]);
    expect(events).toEqual(["clear", "focus", "Enter", "read", "clear", "click", "read"]);
  });

  it.each([0, 2])("rejects %i accepted packet regions before copying", async packets => {
    const { page, events } = fixture({ packets });
    expect(await checkReferralPacket(page, { enabled: true, stage: "accepted" })).toEqual(["accepted referral packet was not unique"]);
    expect(events).toEqual([]);
  });

  it("rejects an invisible accepted packet", async () => {
    const { page, events } = fixture({ visible: false });
    expect(await checkReferralPacket(page, { enabled: true, stage: "accepted" })).toEqual(["accepted referral packet was not visible"]);
    expect(events).toEqual([]);
  });

  it.each([0, 2])("rejects %i primary commits", async primaries => {
    const { page } = fixture({ primaries });
    expect(await checkReferralPacket(page, { enabled: true, stage: "accepted" })).toContain("accepted conversation did not have one primary action");
  });

  it.each([0, 2])("requires exactly one résumé link, found %i", async links => {
    const { page } = fixture({ links });
    expect(await checkReferralPacket(page, { enabled: true, stage: "accepted" })).toContain("referral packet résumé link was not authorized");
  });

  it.each([null, "/api/documents/0", "/api/documents/42?token=private", "https://other.test/api/documents/42", "//other.test/api/documents/42"])("refuses an unauthorized résumé href (%s)", async href => {
    const { page } = fixture({ href });
    expect(await checkReferralPacket(page, { enabled: true, stage: "accepted" })).toContain("referral packet résumé link was not authorized");
  });

  it.each([{ jobButtons: 0 }, { reasonButtons: 0 }])("requires both exact copy controls (%j)", async options => {
    const { page, events } = fixture(options);
    expect(await checkReferralPacket(page, { enabled: true, stage: "accepted" })).toEqual(["referral packet copy controls were not usable"]);
    expect(events).toEqual([]);
  });

  it("requires live copy feedback", async () => {
    const { page } = fixture({ feedback: false });
    expect(await checkReferralPacket(page, { enabled: true, stage: "accepted" })).toContain("referral packet copy feedback was missing");
  });

  it.each([{ keyboardCopies: false }, { repeatCopies: false }])("checks actual clipboard contents for each copy (%j)", async options => {
    const { page } = fixture(options);
    expect(await checkReferralPacket(page, { enabled: true, stage: "accepted" })).toContain("referral packet copied reasons did not match the original");
  });

  it.each([{ locatorThrows: true }, { clipboardThrows: true }])("reports one fixed field-free failure on exceptions (%j)", async options => {
    const { page } = fixture(options);
    expect(await checkReferralPacket(page, { enabled: true, stage: "accepted" })).toEqual(["referral packet check could not complete"]);
  });
});
