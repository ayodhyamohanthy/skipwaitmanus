import { createHash } from "node:crypto";
import { z } from "zod";
import type { VerifiedGoogleOneTap } from "./googleOneTap";

const namespace = "google-one-tap:";
const subjectSchema = z.string().min(1).max(255).regex(/^\S+$/);
const emailSchema = z.email().max(320);
const externalIdSchema = z.string().min(1).max(64);
const nameSchema = z.string().max(255).nullable();
const userSchema = z.object({
  // completeWorkosLogin prefixes this with workos_ in a 64-character identity column.
  id: z.string().max(57).regex(/^user_[A-Za-z0-9]+$/), email: emailSchema,
  emailVerified: z.boolean(), externalId: externalIdSchema.nullable(), firstName: nameSchema, lastName: nameSchema,
});
const wireUserSchema = z.object({
  object: z.literal("user"), id: userSchema.shape.id, email: emailSchema, email_verified: z.boolean(),
  external_id: externalIdSchema.nullable(), first_name: nameSchema, last_name: nameSchema,
}).transform(user => ({
  id: user.id, email: user.email, emailVerified: user.email_verified, externalId: user.external_id,
  firstName: user.first_name, lastName: user.last_name,
}));
const proofSchema = z.object({ subject: subjectSchema, email: emailSchema, emailAuthoritative: z.boolean() });
const messageSchema = z.object({ message: z.string().min(1).max(4096) });
// Issue #2914: WorkOS's 404 body carries `code` and `entity_id` beside `message`; any other field is still refused.
const notFoundSchema = messageSchema.extend({
  code: z.string().min(1).max(128).optional(), entity_id: z.string().min(1).max(255).optional(),
}).strict();
const identitiesSchema = z.array(z.object({
  idp_id: z.string().min(1).max(255), type: z.string().min(1).max(64), provider: z.string().min(1).max(64),
})).max(32);
const listSchema = z.object({
  object: z.literal("list"), data: z.array(wireUserSchema).max(2),
  list_metadata: z.object({ before: z.string().nullable(), after: z.string().nullable() }),
});

export type GoogleOneTapWorkosUser = z.infer<typeof userSchema>;
export type GoogleOneTapIdentityBinding = {
  readonly user: GoogleOneTapWorkosUser & { readonly emailVerified: true };
  readonly googleSubject: string;
  readonly reservedExternalId: string;
};
export type GoogleOneTapWorkosClient = {
  /** Issue #2914: WorkOS has no lookup by provider subject; candidates come from the proven email, binding only by exact GoogleOAuth idp_id. */
  getUserByGoogleSubject(subject: string, email: string): Promise<GoogleOneTapWorkosUser | null>;
  getUserByExternalId(externalId: string): Promise<GoogleOneTapWorkosUser | null>;
  listUsers(input: { readonly email: string; readonly limit: 2 }): Promise<readonly GoogleOneTapWorkosUser[]>;
  createUser(input: { readonly email: string; readonly emailVerified: true; readonly externalId: string }): Promise<
    { readonly status: "created"; readonly user: GoogleOneTapWorkosUser } | { readonly status: "conflict" }
  >;
};
export class GoogleOneTapIdentityError extends Error {
  constructor(readonly code: "provider_unavailable" | "identity_conflict" | "link_required") {
    super("Google One Tap identity refused");
    this.name = "GoogleOneTapIdentityError";
  }
}

/** Verified JWT proof authenticates Google; management reads only locate its stable WorkOS identity. */
export function createGoogleOneTapIdentityResolver({ client }: { readonly client: GoogleOneTapWorkosClient }) {
  return {
    async resolve(proof: VerifiedGoogleOneTap): Promise<GoogleOneTapIdentityBinding> {
      try {
        const verified = proofSchema.parse(proof);
        if (!verified.emailAuthoritative) throw new GoogleOneTapIdentityError("link_required");
        // Hash the exact case-sensitive subject, never its email or a normalized subject.
        const reservedExternalId = `${namespace}v1:${createHash("sha256").update(verified.subject, "utf8").digest("base64url")}`;
        const checked = (user: GoogleOneTapWorkosUser) => {
          if (!user.emailVerified || user.email.toLowerCase() !== verified.email.toLowerCase()) {
            throw new GoogleOneTapIdentityError("link_required");
          }
          return { ...user, emailVerified: true as const };
        };
        const exact = async () => {
          const nativeValue = await client.getUserByGoogleSubject(verified.subject, verified.email);
          const native = nativeValue === null ? null : userSchema.parse(nativeValue);
          const externalValue = await client.getUserByExternalId(reservedExternalId);
          const external = externalValue === null ? null : userSchema.parse(externalValue);
          if ((native && external && native.id !== external.id)
            || (native?.externalId?.startsWith(namespace) && native.externalId !== reservedExternalId)
            || (external && external.externalId !== reservedExternalId)
            || (native && external && native.externalId !== external.externalId)) {
            throw new GoogleOneTapIdentityError("identity_conflict");
          }
          // Both responses must agree on mailbox trust, even when the ID agrees.
          if (external) checked(external);
          return { native, external };
        };
        const initial = await exact();
        const matched = initial.native ?? initial.external;
        if (matched) return { user: checked(matched), googleSubject: verified.subject, reservedExternalId };
        const existing = z.array(userSchema).max(2).parse(await client.listUsers({ email: verified.email, limit: 2 }));
        if (existing.length) throw new GoogleOneTapIdentityError("link_required");
        const creation = z.discriminatedUnion("status", [
          z.object({ status: z.literal("created"), user: userSchema }), z.object({ status: z.literal("conflict") }),
        ]).parse(await client.createUser({ email: verified.email, emailVerified: true, externalId: reservedExternalId }));
        if (creation.status === "created") {
          if (creation.user.externalId !== reservedExternalId) throw new GoogleOneTapIdentityError("identity_conflict");
          checked(creation.user);
        }
        // A conflict is not an email match: recover only a durable exact reserved binding.
        const after = await exact();
        if (!after.external || (creation.status === "created" && after.external.id !== creation.user.id)) {
          throw new GoogleOneTapIdentityError("identity_conflict");
        }
        return { user: checked(after.native ?? after.external), googleSubject: verified.subject, reservedExternalId };
      } catch (error) {
        if (error instanceof GoogleOneTapIdentityError) throw error;
        // Do not retain Zod/provider messages, causes, tokens, names or addresses.
        throw new GoogleOneTapIdentityError("provider_unavailable");
      }
    },
  };
}

const maxJsonBytes = 64 * 1024;
async function boundedJson(response: Response, signal: AbortSignal): Promise<string> {
  const length = response.headers.get("content-length");
  if (response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json"
    || (length !== null && (!/^\d+$/.test(length) || Number(length) > maxJsonBytes)) || !response.body) {
    throw new GoogleOneTapIdentityError("provider_unavailable");
  }
  const reader = response.body.getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      if (signal.aborted) throw new GoogleOneTapIdentityError("provider_unavailable");
      const part = await reader.read();
      if (signal.aborted) throw new GoogleOneTapIdentityError("provider_unavailable");
      if (part.done) break;
      size += part.value.byteLength;
      if (size > maxJsonBytes) throw new GoogleOneTapIdentityError("provider_unavailable");
      chunks.push(part.value);
    }
    return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
  }
}

type ManagementReply<T> = { readonly status: "found"; readonly value: T } | { readonly status: "absent" | "conflict" };
/** Fixed management API only; never an OAuth token exchange, authentication result or session. */
export function createGoogleOneTapWorkosClient(config: { readonly apiKey: string; readonly fetch?: typeof fetch }): GoogleOneTapWorkosClient {
  if (!z.string().min(1).max(4096).regex(/^\S+$/).safeParse(config.apiKey).success) {
    throw new GoogleOneTapIdentityError("provider_unavailable");
  }
  const fetcher = config.fetch ?? fetch;
  const usersPath = "/user_management/users";
  async function request<T>(path: string, schema: z.ZodType<T>, options: {
    readonly body?: string; readonly absence?: boolean; readonly conflict?: boolean;
  } = {}): Promise<ManagementReply<T>> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new GoogleOneTapIdentityError("provider_unavailable"));
      }, 5_000);
    });
    try {
      return await Promise.race([timeout, (async (): Promise<ManagementReply<T>> => {
        const response = await fetcher(`https://api.workos.com${path}`, {
          method: options.body === undefined ? "GET" : "POST", redirect: "error", cache: "no-store",
          headers: { Authorization: `Bearer ${config.apiKey}`, Accept: "application/json", ...(options.body === undefined ? {} : { "Content-Type": "application/json" }) },
          ...(options.body === undefined ? {} : { body: options.body }), signal: controller.signal,
        });
        const text = await boundedJson(response, controller.signal);
        if (response.status === 200 || (options.body !== undefined && response.status === 201)) {
          return { status: "found", value: schema.parse(JSON.parse(text)) };
        }
        if (response.status === 404 && options.absence) {
          notFoundSchema.parse(JSON.parse(text));
          return { status: "absent" };
        }
        if ((response.status === 409 || response.status === 422) && options.conflict) {
          messageSchema.parse(JSON.parse(text));
          return { status: "conflict" };
        }
        throw new GoogleOneTapIdentityError("provider_unavailable");
      })()]);
    } catch {
      throw new GoogleOneTapIdentityError("provider_unavailable");
    } finally {
      clearTimeout(timer);
    }
  }
  const find = async (path: string): Promise<GoogleOneTapWorkosUser | null> => {
    const result = await request(path, wireUserSchema, { absence: true });
    if (result.status === "found") return result.value;
    if (result.status === "absent") return null;
    throw new GoogleOneTapIdentityError("provider_unavailable");
  };
  async function listByEmail(email: string): Promise<readonly GoogleOneTapWorkosUser[]> {
    const result = await request(`${usersPath}?email=${encodeURIComponent(email)}&limit=2`, listSchema);
    if (result.status !== "found" || (!result.value.data.length
      && (result.value.list_metadata.after !== null || result.value.list_metadata.before !== null))) {
      throw new GoogleOneTapIdentityError("provider_unavailable");
    }
    return result.value.data;
  }
  return {
    async getUserByGoogleSubject(subject, email) {
      if (!subjectSchema.safeParse(subject).success || !emailSchema.safeParse(email).success) {
        throw new GoogleOneTapIdentityError("provider_unavailable");
      }
      // Issue #2914: list the (at most two) users with the proven email, then bind only on an exact GoogleOAuth subject.
      const candidates = await listByEmail(email);
      let match: GoogleOneTapWorkosUser | null = null;
      for (const candidate of candidates) {
        const result = await request(`${usersPath}/${encodeURIComponent(candidate.id)}/identities`, identitiesSchema);
        if (result.status !== "found") throw new GoogleOneTapIdentityError("provider_unavailable");
        if (result.value.some(identity => identity.provider === "GoogleOAuth" && identity.idp_id === subject)) {
          if (match) throw new GoogleOneTapIdentityError("identity_conflict");
          match = candidate;
        }
      }
      return match;
    },
    getUserByExternalId: externalId => {
      if (!externalIdSchema.safeParse(externalId).success) throw new GoogleOneTapIdentityError("provider_unavailable");
      return find(`${usersPath}/external_id/${encodeURIComponent(externalId)}`);
    },
    async listUsers(input) {
      const parsed = z.object({ email: emailSchema, limit: z.literal(2) }).safeParse(input);
      if (!parsed.success) throw new GoogleOneTapIdentityError("provider_unavailable");
      return listByEmail(parsed.data.email);
    },
    async createUser(input) {
      const parsed = z.object({ email: emailSchema, emailVerified: z.literal(true), externalId: externalIdSchema }).safeParse(input);
      if (!parsed.success) throw new GoogleOneTapIdentityError("provider_unavailable");
      const result = await request(usersPath, wireUserSchema, {
        body: JSON.stringify({ email: parsed.data.email, email_verified: true, external_id: parsed.data.externalId }), conflict: true,
      });
      if (result.status === "found") return { status: "created", user: result.value };
      if (result.status === "conflict") return { status: "conflict" };
      throw new GoogleOneTapIdentityError("provider_unavailable");
    },
  };
}
