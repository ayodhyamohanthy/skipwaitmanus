// SHARE-unfurl-company (#97): a share card's preview names the company it was accepted at, from the
// card's own public domain, and never reads or returns a person, role or request note.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { INVITE_UNFURL_UNAVAILABLE } from "../shared/inviteUnfurl";
import { readInviteUnfurlMetadata } from "./inviteUnfurlStore";
import { getDb, getPublicReferralShareCard } from "./db";

vi.mock("./db", () => ({ getDb: vi.fn(), getPublicReferralShareCard: vi.fn(), getPublicReferrerFastTrackLink: vi.fn(), getPublicReferrerFastTrackVanityLink: vi.fn() }));

const TOKEN = "c".repeat(32);
const listedCompany = (rows: object[]) => ({ select: () => ({ from: () => ({ innerJoin: () => ({ where: () => ({ limit: async () => rows }) }) }) }) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getDb).mockResolvedValue(listedCompany([]) as never);
});

describe("share-card unfurl metadata", () => {
  it("names the listed company behind the card's domain", async () => {
    vi.mocked(getPublicReferralShareCard).mockResolvedValue({ companyDomain: "acme.com", status: "accepted" } as never);
    vi.mocked(getDb).mockResolvedValue(listedCompany([{ slug: "acme", name: "Acme" }]) as never);
    expect(await readInviteUnfurlMetadata({ kind: "share", token: TOKEN })).toEqual({ available: true, company: { slug: "acme", name: "Acme" } });
    expect(getPublicReferralShareCard).toHaveBeenCalledWith(TOKEN);
  });

  it("falls back to the domain when the directory does not list it", async () => {
    vi.mocked(getPublicReferralShareCard).mockResolvedValue({ companyDomain: "unlisted.example", status: "accepted" } as never);
    expect(await readInviteUnfurlMetadata({ kind: "share", token: TOKEN })).toEqual({ available: true, company: { name: "unlisted.example" } });
  });

  it("keeps a missing card neutral", async () => {
    const card = undefined;
    vi.mocked(getPublicReferralShareCard).mockResolvedValue(card as never);
    expect(await readInviteUnfurlMetadata({ kind: "share", token: TOKEN })).toEqual(INVITE_UNFURL_UNAVAILABLE);
  });
});
