import { afterEach, describe, expect, it, vi } from "vitest";
import type { VerifiedGoogleOneTap } from "./googleOneTap";
import { createGoogleOneTapIdentityResolver, createGoogleOneTapWorkosClient, GoogleOneTapIdentityError } from "./googleOneTapIdentity";

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
const reserved = "google-one-tap:v1:ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0";
const proof: VerifiedGoogleOneTap = { subject: "abc", email: "seeker@gmail.com", emailAuthoritative: true };
const wireUser = (id = "user_A", externalId: string | null = reserved, email = proof.email) => ({
  object: "user", id, email, email_verified: true, external_id: externalId, first_name: null, last_name: null,
});
const json = (body: Json, status = 200) => Response.json(body, { status });
const absent = () => json({ message: "Not found" }, 404);
const list = (data: ReturnType<typeof wireUser>[] = []) => json({ object: "list", data, list_metadata: { before: null, after: null } });
const googleIdentity = (subject = proof.subject, provider = "GoogleOAuth") => ({ idp_id: subject, type: "OAuth", provider });
const identities = (rows: ReturnType<typeof googleIdentity>[] = []) => json(rows);
// Issue #2914: the native Google binding is the email's candidates plus an exact GoogleOAuth subject on one of them.
const native = (user: ReturnType<typeof wireUser> | Record<string, Json> | null, subject = proof.subject): Response[] =>
  user ? [list([user as ReturnType<typeof wireUser>]), identities([googleIdentity(subject)])] : [list()];
const nativeCalls = (user: unknown) => (user ? 2 : 1);
const nativeReplies = (user: ReturnType<typeof wireUser> | null) => native(user);
function fixture(...replies: (Response | Error)[]) {
  const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () => {
    const reply = replies.shift();
    if (!reply || reply instanceof Error) throw reply ?? new Error("Unexpected management call");
    return reply;
  });
  const client = createGoogleOneTapWorkosClient({ apiKey: "test_server_key", fetch: fetchMock });
  return { fetchMock, client, resolver: createGoogleOneTapIdentityResolver({ client }) };
}
const refusal = (code: "provider_unavailable" | "identity_conflict" | "link_required") => ({ name: "GoogleOneTapIdentityError", code });
afterEach(() => vi.useRealTimers());

describe("verified Google subject to WorkOS identity", () => {
  it("prefers the exact native Google subject, retaining an unrelated external identifier", async () => {
    const { resolver, fetchMock } = fixture(...native(wireUser("user_Native", "legacy-customer")), absent());
    const answer = await resolver.resolve(proof);
    expect(answer).toEqual({
      user: { id: "user_Native", email: proof.email, emailVerified: true, externalId: "legacy-customer", firstName: null, lastName: null },
      googleSubject: proof.subject, reservedExternalId: reserved,
    });
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
      `https://api.workos.com/user_management/users?email=${encodeURIComponent(proof.email)}&limit=2`,
      "https://api.workos.com/user_management/users/user_Native/identities",
      `https://api.workos.com/user_management/users/external_id/${encodeURIComponent(reserved)}`,
    ]);
  });

  it("uses only the exact reserved subject binding when native OAuth has not been linked", async () => {
    const { resolver, fetchMock } = fixture(...native(null), json(wireUser()));
    expect((await resolver.resolve(proof)).user.id).toBe("user_A");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("accepts agreement between native and reserved lookups", async () => {
    const { resolver } = fixture(...native(wireUser()), json(wireUser()));
    expect((await resolver.resolve(proof)).user.id).toBe("user_A");
  });

  it.each([
    [wireUser("user_A"), wireUser("user_B")],
    [wireUser("user_A", "google-one-tap:v1:other"), null],
    [wireUser("user_A", "google-one-tap:v2:other"), null],
    [null, wireUser("user_A", "substituted")],
  ])("refuses a conflicting or substituted exact binding", async (native, external) => {
    const { resolver, fetchMock } = fixture(...nativeReplies(native), external ? json(external) : absent());
    await expect(resolver.resolve(proof)).rejects.toMatchObject(refusal("identity_conflict"));
    expect(fetchMock).toHaveBeenCalledTimes(nativeCalls(native) + 1);
  });

  it.each(["native", "external"])("requires explicit OAuth linking after an email change on %s", async source => {
    const changed = json(wireUser("user_A", reserved, "changed@gmail.com"));
    const replies = source === "native"
      ? [list([wireUser("user_A", reserved, "changed@gmail.com")]), identities([googleIdentity()]), absent()]
      : [list(), changed];
    const { resolver, fetchMock } = fixture(...replies);
    await expect(resolver.resolve(proof)).rejects.toMatchObject(refusal("link_required"));
    expect(fetchMock).toHaveBeenCalledTimes(source === "native" ? 3 : 2);
  });

  it("requires verified management email even for a proven subject", async () => {
    const { resolver } = fixture(...native({ ...wireUser(), email_verified: false }), absent());
    await expect(resolver.resolve(proof)).rejects.toMatchObject(refusal("link_required"));
  });

  it.each([
    { rows: [{ ...wireUser(), email_verified: false }] }, { rows: [wireUser("user_A", "another-login")] },
    { rows: [wireUser("user_A"), wireUser("user_B")] }, { rows: [wireUser("user_A", null)] },
  ])("never adopts or overwrites existing email records", async ({ rows }) => {
    // Same-email records without this exact GoogleOAuth subject are candidates only, never a binding.
    const { resolver, fetchMock } = fixture(list(rows), ...rows.map(() => identities([googleIdentity("someone-else")])), absent(), list(rows));
    await expect(resolver.resolve(proof)).rejects.toMatchObject(refusal("link_required"));
    expect(fetchMock.mock.calls.every(([, init]) => init?.method === "GET")).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(rows.length + 3);
  });

  it.each(["seeker@gmail.com", "seeker@workspace.example"])("creates an authoritative new mailbox %s and proves its durable binding", async email => {
    const created = wireUser("user_New", reserved, email);
    const { resolver, fetchMock } = fixture(list(), absent(), list(), json(created, 201), list([created]), identities(), json(created));
    const answer = await resolver.resolve({ ...proof, email });
    expect(answer.user.id).toBe("user_New");
    expect(answer.user.emailVerified).toBe(true);
    expect(fetchMock.mock.calls[2]?.[0]).toBe(`https://api.workos.com/user_management/users?email=${encodeURIComponent(email)}&limit=2`);
    expect(fetchMock.mock.calls[3]?.[1]).toMatchObject({ method: "POST", body: JSON.stringify({ email, email_verified: true, external_id: reserved }) });
    expect(fetchMock).toHaveBeenCalledTimes(7);
  });

  it("refuses third-party mailbox proof before all reads, including an existing verified native account", async () => {
    const { resolver, fetchMock } = fixture(json(wireUser()));
    await expect(resolver.resolve({ ...proof, email: "person@thirdparty.example", emailAuthoritative: false })).rejects.toMatchObject(refusal("link_required"));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([409, 422])("recovers create conflict %i only through the same exact reserved binding", async status => {
    const { resolver, fetchMock } = fixture(list(), absent(), list(), json({ message: "Conflict" }, status), ...native(wireUser()), json(wireUser()));
    expect((await resolver.resolve(proof)).user.id).toBe("user_A");
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
  });

  it.each([
    [wireUser("user_Other"), wireUser("user_A")],
    [wireUser("user_A", "legacy"), null], [null, null],
    [null, wireUser("user_A", "substituted")],
  ])("refuses conflict recovery without agreement and the reserved binding", async (native, external) => {
    const { resolver, fetchMock } = fixture(list(), absent(), list(), json({ message: "Conflict" }, 409), ...nativeReplies(native), external ? json(external) : absent());
    await expect(resolver.resolve(proof)).rejects.toMatchObject(refusal("identity_conflict"));
    expect(fetchMock).toHaveBeenCalledTimes(4 + nativeCalls(native) + 1);
  });

  it.each([
    [wireUser("user_Created"), wireUser("user_Raced"), null],
    [wireUser("user_Created"), null, wireUser("user_Raced")],
    [wireUser("user_Created"), null, null],
  ])("rechecks the create result's ID against both durable mappings", async (created, native, external) => {
    const { resolver } = fixture(list(), absent(), list(), json(created, 201), ...nativeReplies(native), external ? json(external) : absent());
    await expect(resolver.resolve(proof)).rejects.toMatchObject(refusal("identity_conflict"));
  });

  it.each([
    [wireUser("user_New", "substituted"), "identity_conflict"],
    [wireUser("user_New", reserved, "other@gmail.com"), "link_required"],
    [{ ...wireUser(), email_verified: false }, "link_required"],
  ])("refuses an unbound or mismatched create response", async (created, code) => {
    const { resolver } = fixture(list(), absent(), list(), json(created, 201));
    await expect(resolver.resolve(proof)).rejects.toMatchObject({ code });
  });

  it("keeps subject case and bytes opaque while encoding native and external path segments", async () => {
    const externalIds: string[] = [];
    for (const subject of ["abc", "ABC", "A/b+?%#é"]) {
      // The candidate's GoogleOAuth subject differs only by case or bytes: never a match.
      const { resolver, fetchMock } = fixture(list([wireUser()]), identities([googleIdentity(subject === "abc" ? "ABC" : "abc")]), absent(), list([wireUser()]));
      await expect(resolver.resolve({ ...proof, subject })).rejects.toMatchObject(refusal("link_required"));
      expect(fetchMock.mock.calls[1]?.[0]).toBe("https://api.workos.com/user_management/users/user_A/identities");
      const externalId = decodeURIComponent(String(fetchMock.mock.calls[2]?.[0]).split("/").at(-1) ?? "");
      expect(externalId).toMatch(/^google-one-tap:v1:[A-Za-z0-9_-]{43}$/);
      expect(externalId).toHaveLength(61);
      externalIds.push(externalId);
    }
    expect(externalIds[0]).toBe(reserved);
    expect(new Set(externalIds).size).toBe(3);
  });
});

describe("issue #2914: the native Google binding uses WorkOS's real identities endpoint", () => {
  it("binds an existing Continue-with-Google account by its exact GoogleOAuth subject", async () => {
    const { resolver, fetchMock } = fixture(list([wireUser("user_Owner", null)]), identities([googleIdentity("abc", "MicrosoftOAuth"), googleIdentity()]), absent());
    expect((await resolver.resolve(proof)).user.id).toBe("user_Owner");
    expect(String(fetchMock.mock.calls[1]?.[0])).toBe("https://api.workos.com/user_management/users/user_Owner/identities");
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/identities/GoogleOAuth/"))).toBe(false);
  });

  it("never binds a same-email account whose Google identity is another subject or another provider", async () => {
    const { resolver } = fixture(list([wireUser("user_Other", null)]), identities([googleIdentity("other"), googleIdentity("abc", "AppleOAuth")]), absent(), list([wireUser("user_Other", null)]));
    await expect(resolver.resolve(proof)).rejects.toMatchObject(refusal("link_required"));
  });

  it("refuses two candidates that both claim the subject", async () => {
    const { resolver } = fixture(list([wireUser("user_A"), wireUser("user_B")]), identities([googleIdentity()]), identities([googleIdentity()]));
    await expect(resolver.resolve(proof)).rejects.toMatchObject(refusal("identity_conflict"));
  });

  it("reads WorkOS's documented 404 body (code and entity_id) as absence, and refuses any other field", async () => {
    const workosAbsent = () => json({ message: "User not found", code: "entity_not_found", entity_id: reserved }, 404);
    const ok = fixture(...native(wireUser("user_Native", null)), workosAbsent());
    expect((await ok.resolver.resolve(proof)).user.id).toBe("user_Native");
    const odd = fixture(...native(wireUser("user_Native", null)), json({ message: "not found", code: "entity_not_found", extra: true }, 404));
    await expect(odd.resolver.resolve(proof)).rejects.toMatchObject(refusal("provider_unavailable"));
  });

  it("treats a failed identities read as provider failure, never as absence", async () => {
    const { resolver, fetchMock } = fixture(list([wireUser()]), json({ message: "Down" }, 500));
    await expect(resolver.resolve(proof)).rejects.toMatchObject(refusal("provider_unavailable"));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("bounded WorkOS management boundary", () => {
  it.each([
    json({ user: wireUser() }), json({ ...wireUser(), id: "not-a-user" }),
    json({ ...wireUser(), email: "invalid" }), json({ ...wireUser(), email_verified: "true" }),
    json({ ...wireUser(), external_id: 42 }), json({ message: "Unauthorized" }, 401),
    json({ message: "Limited" }, 429), json({ message: "Unavailable" }, 503),
    new Response("<html>Not found</html>", { status: 404, headers: { "content-type": "text/html" } }),
    new Response("<html>Not found</html>", { status: 404, headers: { "content-type": "application/json" } }),
    json({ error: "not_found" }, 404), json({ message: "not found", extra: true }, 404),
    new Error("Private provider response with test_server_key and seeker@gmail.com"),
  ])("never treats malformed success, undocumented absence or provider failure as absence", async response => {
    const { resolver, fetchMock } = fixture(response);
    await expect(resolver.resolve(proof)).rejects.toMatchObject(refusal("provider_unavailable"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not trust a malformed external lookup after a native match", async () => {
    const { resolver, fetchMock } = fixture(...native(wireUser()), json({ message: "Down" }, 500));
    await expect(resolver.resolve(proof)).rejects.toMatchObject(refusal("provider_unavailable"));
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it.each([
    json({ data: [] }), json({ object: "list", data: [], list_metadata: { before: null, after: "next" } }),
    json({ object: "list", data: [{ ...wireUser(), id: "bad" }], list_metadata: { before: null, after: null } }),
    json({ message: "Not found" }, 404),
  ])("never creates after an unproven empty email list", async response => {
    const { resolver, fetchMock } = fixture(list(), absent(), response);
    await expect(resolver.resolve(proof)).rejects.toMatchObject(refusal("provider_unavailable"));
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("keeps management credentials in the fixed host's header and strips unrelated response fields", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { resolver, fetchMock } = fixture(...native({ ...wireUser(), access_token: "private-provider-token", metadata: { private: "hidden" } }), absent());
      const answer = await resolver.resolve(proof);
      expect(JSON.stringify(answer)).not.toMatch(/private-provider-token|hidden|test_server_key|access_token|metadata/);
      for (const [url, init] of fetchMock.mock.calls) {
        expect(new URL(String(url)).origin).toBe("https://api.workos.com");
        expect(String(url)).not.toContain("test_server_key");
        expect(new Headers(init?.headers).get("authorization")).toBe("Bearer test_server_key");
        expect(init?.redirect).toBe("error");
        expect(init?.signal).toBeInstanceOf(AbortSignal);
      }
      const failing = fixture(new Error("test_server_key private-provider-token seeker@gmail.com"));
      await expect(failing.resolver.resolve(proof)).rejects.toThrow("Google One Tap identity refused");
      expect(warn).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
    } finally { warn.mockRestore(); error.mockRestore(); }
  });

  it.each(["declared", "streamed"])("limits %s JSON to 64 KiB before it can create an identity", async mode => {
    const response = new Response(JSON.stringify({ ...wireUser(), padding: "x".repeat(65_536) }), {
      headers: { "content-type": "application/json", ...(mode === "declared" ? { "content-length": "65537" } : {}) },
    });
    const { resolver, fetchMock } = fixture(response);
    await expect(resolver.resolve(proof)).rejects.toMatchObject(refusal("provider_unavailable"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(["headers", "body"])("aborts stalled %s after five seconds without retrying", async mode => {
    vi.useFakeTimers();
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(() => mode === "headers"
      ? new Promise<Response>(() => {})
      : Promise.resolve(new Response(new ReadableStream<Uint8Array>({ start() {} }), { headers: { "content-type": "application/json" } })));
    const client = createGoogleOneTapWorkosClient({ apiKey: "test_server_key", fetch: fetchMock });
    const pending = createGoogleOneTapIdentityResolver({ client }).resolve(proof);
    const assertion = expect(pending).rejects.toMatchObject(refusal("provider_unavailable"));
    await vi.advanceTimersByTimeAsync(5_001);
    await assertion;
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  });

  it("sanitizes an injected client failure without accepting it as a conflict", async () => {
    const base = fixture(list(), absent(), list());
    const client = { ...base.client, createUser: vi.fn().mockRejectedValue(new Error("private credential")) };
    const pending = createGoogleOneTapIdentityResolver({ client }).resolve(proof);
    await expect(pending).rejects.toBeInstanceOf(GoogleOneTapIdentityError);
    await expect(pending).rejects.toMatchObject(refusal("provider_unavailable"));
    expect(base.fetchMock).toHaveBeenCalledTimes(3);
  });
});
