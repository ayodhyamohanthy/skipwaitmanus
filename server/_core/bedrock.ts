// BEDROCK-ai-provider (1 Jan 2027, owner's decision: the AI features run on the Bedrock credit the account already owns).
//
// Why this file exists: every AI surface in the product went through server/_core/modelRouter.ts, which spoke to a
// managed provider whose credit is spent and whose account expires in April. That provider was either failing or
// answering from a fallback, and nothing said which. This is the replacement transport: Amazon Bedrock's Converse API,
// signed with SigV4 in WebCrypto so the same code runs on the Node server and on the Worker.
//
// It deliberately does not decide anything about prompts, caps or fallbacks - modelRouter owns those. It either returns
// the model's text or throws a BedrockFailure that names what went wrong, because a silent empty answer is the defect
// this change exists to remove.

export type BedrockCredentials = {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
};

export type BedrockConfig = {
  region: string;
  modelId: string;
  credentials: BedrockCredentials;
};

export type BedrockMessage = { role: "user" | "assistant"; content: string };

/** Every failure carries a reason the caller can show or log, never an empty string that reads like a real answer. */
export class BedrockFailure extends Error {
  readonly reason: string;
  readonly status?: number;
  constructor(reason: string, message: string, status?: number) {
    super(message);
    this.name = "BedrockFailure";
    this.reason = reason;
    this.status = status;
  }
}

/**
 * The configured transport, or null when this deployment has none.
 *
 * Region and model id are configuration, not code: BEDROCK_MODEL_ID is required so no model id is ever invented here,
 * and AWS_REGION (or BEDROCK_REGION) names where the account's Bedrock access is enabled.
 */
export function bedrockConfig(env: Record<string, string | undefined> = process.env): BedrockConfig | null {
  const accessKeyId = env.AWS_ACCESS_KEY_ID?.trim();
  const secretAccessKey = env.AWS_SECRET_ACCESS_KEY?.trim();
  const region = (env.BEDROCK_REGION ?? env.AWS_REGION)?.trim();
  const modelId = env.BEDROCK_MODEL_ID?.trim();
  if (!accessKeyId || !secretAccessKey || !region || !modelId) return null;
  const sessionToken = env.AWS_SESSION_TOKEN?.trim();
  return { region, modelId, credentials: { accessKeyId, secretAccessKey, ...(sessionToken ? { sessionToken } : {}) } };
}

const encoder = new TextEncoder();

function hex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(input: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", encoder.encode(input)));
}

/** A Uint8Array view copied into its own ArrayBuffer, which is what WebCrypto's BufferSource requires. */
function asBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

async function hmac(key: ArrayBuffer, data: string): Promise<ArrayBuffer> {
  const cryptoKey = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(data));
}

/** 20270101T235500Z and 20270101, from the request clock - both derived from one Date so they can never disagree. */
export function amzDates(now: Date): { amzDate: string; dateStamp: string } {
  const iso = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  return { amzDate: iso, dateStamp: iso.slice(0, 8) };
}

/**
 * SigV4 for a Bedrock Converse call. Exported so a test can pin the canonical request without a network call, and so a
 * signature can be compared against AWS's own published vector when one is added.
 */
export async function signBedrockRequest(input: {
  region: string;
  modelId: string;
  body: string;
  credentials: BedrockCredentials;
  now: Date;
}): Promise<{ url: string; headers: Record<string, string> }> {
  const { region, modelId, body, credentials, now } = input;
  const host = `bedrock-runtime.${region}.amazonaws.com`;
  const path = `/model/${encodeURIComponent(modelId)}/converse`;
  const { amzDate, dateStamp } = amzDates(now);
  const payloadHash = await sha256Hex(body);

  const headers: Record<string, string> = {
    "content-type": "application/json",
    host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
  };
  if (credentials.sessionToken) headers["x-amz-security-token"] = credentials.sessionToken;

  const signedHeaderNames = Object.keys(headers).sort();
  const canonicalHeaders = signedHeaderNames.map(name => `${name}:${headers[name]}\n`).join("");
  const signedHeaders = signedHeaderNames.join(";");
  const canonicalRequest = ["POST", path, "", canonicalHeaders, signedHeaders, payloadHash].join("\n");

  const scope = `${dateStamp}/${region}/bedrock/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, await sha256Hex(canonicalRequest)].join("\n");

  let signingKey = await hmac(asBuffer(encoder.encode(`AWS4${credentials.secretAccessKey}`)), dateStamp);
  signingKey = await hmac(signingKey, region);
  signingKey = await hmac(signingKey, "bedrock");
  signingKey = await hmac(signingKey, "aws4_request");
  const signature = hex(await hmac(signingKey, stringToSign));

  return {
    url: `https://${host}${path}`,
    headers: {
      ...headers,
      authorization: `AWS4-HMAC-SHA256 Credential=${credentials.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
  };
}

export type BedrockReply = { text: string; usage?: { inputTokens?: number; outputTokens?: number } };

/**
 * One Converse call. Throws BedrockFailure on anything that is not a usable answer - a non-2xx, a body that is not the
 * Converse shape, or an empty completion - so the caller can say the feature is unavailable instead of inventing text.
 */
export async function bedrockConverse(input: {
  config: BedrockConfig;
  system: string;
  messages: BedrockMessage[];
  maxTokens: number;
  signal?: AbortSignal;
  now?: Date;
  fetchImpl?: typeof fetch;
}): Promise<BedrockReply> {
  const { config, system, messages, maxTokens, signal } = input;
  const body = JSON.stringify({
    messages: messages.map(message => ({ role: message.role, content: [{ text: message.content }] })),
    ...(system ? { system: [{ text: system }] } : {}),
    inferenceConfig: { maxTokens },
  });

  const signed = await signBedrockRequest({
    region: config.region,
    modelId: config.modelId,
    body,
    credentials: config.credentials,
    now: input.now ?? new Date(),
  });

  const doFetch = input.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await doFetch(signed.url, { method: "POST", headers: signed.headers, body, ...(signal ? { signal } : {}) });
  } catch (error) {
    const aborted = error instanceof Error && error.name === "AbortError";
    throw new BedrockFailure(aborted ? "timeout" : "network", aborted ? "Bedrock did not answer in time" : "Bedrock is unreachable");
  }

  if (!response.ok) {
    // The body carries the AWS error code (ThrottlingException, AccessDeniedException, ValidationException...). Keep a
    // bounded copy: it is what tells a person whether to retry, fix permissions, or stop.
    const detail = await response.text().catch(() => "");
    const code = /"__(?:type|code)"\s*:\s*"([A-Za-z0-9_.]+)"/.exec(detail)?.[1] ?? `http_${response.status}`;
    throw new BedrockFailure(code, `Bedrock refused the request (${response.status})`, response.status);
  }

  const parsed = (await response.json().catch(() => null)) as
    | { output?: { message?: { content?: Array<{ text?: string }> } }; usage?: { inputTokens?: number; outputTokens?: number } }
    | null;
  const text = parsed?.output?.message?.content?.map(part => part.text ?? "").join("").trim() ?? "";
  if (!text) throw new BedrockFailure("empty_completion", "Bedrock answered with nothing usable");
  return { text, ...(parsed?.usage ? { usage: parsed.usage } : {}) };
}
