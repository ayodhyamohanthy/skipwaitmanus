import type { Express } from "express";
import {
  INVITE_UNFURL_ENABLED, INVITE_UNFURL_LIMIT, INVITE_UNFURL_PATH,
  INVITE_UNFURL_UNAVAILABLE, INVITE_UNFURL_WINDOW_MS,
  inviteUnfurlRequestSchema, inviteUnfurlResponseSchema,
  type InviteUnfurlRequest, type InviteUnfurlResponse,
} from "../shared/inviteUnfurl";
import { readInviteUnfurlMetadata } from "./inviteUnfurlStore";
import { captureServerError } from "./sentry";

export interface InviteUnfurlRouteDeps {
  enabled?: () => boolean;
  readMetadata?: (link: InviteUnfurlRequest, nowMs: number) => Promise<InviteUnfurlResponse>;
  now?: () => number;
}

/** Mounted before session renewal and observers; crawlers receive public company facts only. */
export function registerInviteUnfurlRoutes(app: Express, deps: InviteUnfurlRouteDeps = {}): void {
  const enabled = deps.enabled ?? (() => INVITE_UNFURL_ENABLED);
  const readMetadata = deps.readMetadata ?? readInviteUnfurlMetadata;
  const now = deps.now ?? Date.now;
  const hits = new Map<string, { start: number; count: number }>();
  const maxClients = 5_000;
  let requests = 0;

  app.get(INVITE_UNFURL_PATH, async (req, res) => {
    res.set({ "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow, noarchive", "Referrer-Policy": "no-referrer" });
    if (!enabled()) return res.status(404).json(INVITE_UNFURL_UNAVAILABLE);

    const at = now();
    if (++requests % 100 === 0 || hits.size >= maxClients) {
      hits.forEach((hit, key) => { if (at - hit.start >= INVITE_UNFURL_WINDOW_MS) hits.delete(key); });
    }
    const client = req.ip || req.socket.remoteAddress || "unidentified";
    const hit = hits.get(client);
    if ((hit && at - hit.start < INVITE_UNFURL_WINDOW_MS && hit.count >= INVITE_UNFURL_LIMIT) || (!hit && hits.size >= maxClients)) {
      const until = hit ? hit.start + INVITE_UNFURL_WINDOW_MS : at + INVITE_UNFURL_WINDOW_MS;
      res.set("Retry-After", String(Math.max(1, Math.ceil((until - at) / 1_000))));
      return res.status(429).json(INVITE_UNFURL_UNAVAILABLE);
    }
    hits.set(client, !hit || at - hit.start >= INVITE_UNFURL_WINDOW_MS ? { start: at, count: 1 } : { ...hit, count: hit.count + 1 });

    const descriptor = inviteUnfurlRequestSchema.safeParse(req.query);
    if (!descriptor.success) return res.json(INVITE_UNFURL_UNAVAILABLE);
    try {
      const metadata = inviteUnfurlResponseSchema.safeParse(await readMetadata(descriptor.data, at));
      if (!metadata.success) throw new Error("Invalid invite unfurl metadata");
      return res.json(metadata.data);
    } catch {
      captureServerError(new Error("Invite unfurl lookup failed"), { area: "invite_unfurl", reason: "lookup_failed" });
      return res.status(503).json(INVITE_UNFURL_UNAVAILABLE);
    }
  });
}
