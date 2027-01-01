import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { createServer, request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { allowlistFromWrangler, guardServer, inScope } from "./gateRouteGuard.mjs";

// GATE-route-guard (31 Dec 2026): the guard exists because the gate runs journeys against the container while
// production serves documents from Pages. These tests pin the two things that make it trustworthy: the allowlist is
// derived from the routing rather than typed by hand, and a path outside it is out of scope whatever it looks like.

const wrangler = readFileSync("wrangler.jsonc", "utf8");

describe("the gate's route guard", () => {
  it("derives the allowlist from wrangler.jsonc, so it cannot drift from the routing", () => {
    const allow = allowlistFromWrangler(wrangler);
    expect(allow).toContain("/api/");
    expect(allow).toContain("/companies/");
    expect(allow).toContain("/explore/");
    expect(allow).toContain("/sitemap.xml");
  });

  it("ignores another zone's routes", () => {
    const allow = allowlistFromWrangler(wrangler, "example.com");
    expect(allow).toEqual([]);
  });

  it("keeps the Worker's document and API routes in scope", () => {
    const allow = allowlistFromWrangler(wrangler);
    for (const path of ["/api/health", "/api/companies/acme/jobs", "/companies/acme", "/explore", "/explore/wipro", "/sitemap-jobs.xml"]) {
      expect(inScope(path, allow), path).toBe(true);
    }
  });

  it("treats a Pages document route as out of scope, which is the whole point", () => {
    const allow = allowlistFromWrangler(wrangler);
    // /jobs/* is a Pages Function (functions/jobs/[id].ts), and / is the Pages front door: neither is served by the
    // container in production, so a journey on either measures a document no user receives from it.
    for (const path of ["/", "/jobs/abc-123", "/requests", "/inbox", "/referrer-home"]) {
      expect(inScope(path, allow), path).toBe(false);
    }
  });

  it("does not let a prefix match something that merely starts with its letters", () => {
    const allow = ["/api/"];
    expect(inScope("/api", allow)).toBe(true);
    expect(inScope("/apix", allow)).toBe(false);
    expect(inScope("/api/../jobs/1", allow)).toBe(true); // the guard reads pathname; the container normalises it
  });

  // GATE-scope-record (owner, 1 Jan 2027): record mode exists so one run can inventory every route the suite needs, and
  // it must stay something you ask for. A guard that serves out-of-scope documents by default stops being a guard.
  it("serves an out-of-scope document only when record mode asks for it", async () => {
    const upstream = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end("<html><body>the container's own document</body></html>");
    });
    const listen = (server: Server) => new Promise<number>(resolve => server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port)));
    const close = (server: Server) => new Promise<void>(resolve => server.close(() => resolve()));
    const getDocument = (port: number) => new Promise<string>((resolve, reject) => {
      const call = httpRequest({ hostname: "127.0.0.1", port, path: "/ask", method: "GET", headers: { accept: "text/html" } }, response => {
        let body = "";
        response.on("data", chunk => { body += String(chunk); });
        response.on("end", () => resolve(body));
      });
      call.on("error", reject);
      call.end();
    });

    const upstreamPort = await listen(upstream);
    const refusing = guardServer({ target: `http://127.0.0.1:${upstreamPort}`, allow: ["/api/"] });
    const recording = guardServer({ target: `http://127.0.0.1:${upstreamPort}`, allow: ["/api/"], record: true });
    const refusingPort = await listen(refusing);
    const recordingPort = await listen(recording);
    try {
      expect(await getDocument(refusingPort)).toContain("cannot represent this route");
      expect(await getDocument(recordingPort)).toContain("the container's own document");
    } finally {
      await close(refusing);
      await close(recording);
      await close(upstream);
    }
  });
});
