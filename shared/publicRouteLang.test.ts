import { describe, expect, it } from "vitest";
import { PUBLIC_ROUTES } from "./publicRoutes";
import { publicRouteLang } from "./publicRouteLang";

describe("publicRouteLang", () => {
  it("matches every localized route in PUBLIC_ROUTES and nothing else", () => {
    const fromRegistry = Object.fromEntries(
      PUBLIC_ROUTES.filter(route => route.lang !== undefined).map(route => [route.route, route.lang]),
    );
    const fromTable = Object.fromEntries(
      PUBLIC_ROUTES.map(route => [route.route, publicRouteLang(route.route)]).filter(([, lang]) => lang !== undefined),
    );
    expect(fromTable).toEqual(fromRegistry);
    for (const route of PUBLIC_ROUTES) {
      expect(publicRouteLang(route.route)).toBe(route.lang);
    }
    expect(publicRouteLang("/")).toBeUndefined();
    expect(publicRouteLang("/not-a-route")).toBeUndefined();
  });
});
