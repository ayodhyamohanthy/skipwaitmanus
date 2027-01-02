import { describe, expect, it, vi } from "vitest";
import { BedrockFailure, amzDates, bedrockConfig, bedrockConverse, signBedrockRequest } from "./bedrock";

const CREDENTIALS = { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY" };
const NOW = new Date("2027-01-01T23:55:00.000Z");

describe("bedrock configuration", () => {
  it("is null unless every piece is present, so no model id or region is ever assumed", () => {
    expect(bedrockConfig({})).toBeNull();
    expect(bedrockConfig({ AWS_ACCESS_KEY_ID: "a", AWS_SECRET_ACCESS_KEY: "b", AWS_REGION: "us-west-2" })).toBeNull();
    expect(bedrockConfig({ AWS_ACCESS_KEY_ID: "a", AWS_SECRET_ACCESS_KEY: "b", BEDROCK_MODEL_ID: "m" })).toBeNull();
  });

  it("reads region from BEDROCK_REGION first and carries a session token when there is one", () => {
    const config = bedrockConfig({
      AWS_ACCESS_KEY_ID: "a",
      AWS_SECRET_ACCESS_KEY: "b",
      AWS_REGION: "us-east-1",
      BEDROCK_REGION: "us-west-2",
      BEDROCK_MODEL_ID: "model-id",
      AWS_SESSION_TOKEN: "token",
    });
    expect(config).toEqual({ region: "us-west-2", modelId: "model-id", credentials: { accessKeyId: "a", secretAccessKey: "b", sessionToken: "token" } });
  });
});

describe("SigV4 signing", () => {
  it("derives the date and the date stamp from one clock so they cannot disagree", () => {
    expect(amzDates(NOW)).toEqual({ amzDate: "20270101T235500Z", dateStamp: "20270101" });
  });

  it("signs the converse path with a stable, fully specified authorization header", async () => {
    const signed = await signBedrockRequest({ region: "us-west-2", modelId: "anthropic.claude-3-5-haiku-20241022-v1:0", body: '{"a":1}', credentials: CREDENTIALS, now: NOW });
    expect(signed.url).toBe("https://bedrock-runtime.us-west-2.amazonaws.com/model/anthropic.claude-3-5-haiku-20241022-v1%3A0/converse");
    expect(signed.headers["x-amz-date"]).toBe("20270101T235500Z");
    expect(signed.headers.host).toBe("bedrock-runtime.us-west-2.amazonaws.com");
    expect(signed.headers.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/20270101\/us-west-2\/bedrock\/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/,
    );
    // Same input, same signature: the signer has no hidden state.
    const again = await signBedrockRequest({ region: "us-west-2", modelId: "anthropic.claude-3-5-haiku-20241022-v1:0", body: '{"a":1}', credentials: CREDENTIALS, now: NOW });
    expect(again.headers.authorization).toBe(signed.headers.authorization);
  });

  it("includes the session token in both the headers and the signed set when one is configured", async () => {
    const signed = await signBedrockRequest({ region: "us-west-2", modelId: "m", body: "{}", credentials: { ...CREDENTIALS, sessionToken: "tok" }, now: NOW });
    expect(signed.headers["x-amz-security-token"]).toBe("tok");
    expect(signed.headers.authorization).toContain("x-amz-security-token");
  });
});

describe("converse", () => {
  const config = { region: "us-west-2", modelId: "model-id", credentials: CREDENTIALS };

  it("returns the model's text and its token usage", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ output: { message: { content: [{ text: "  hello  " }] } }, usage: { inputTokens: 3, outputTokens: 4 } }), { status: 200 }));
    await expect(bedrockConverse({ config, system: "s", messages: [{ role: "user", content: "u" }], maxTokens: 32, now: NOW, fetchImpl })).resolves.toEqual({ text: "hello", usage: { inputTokens: 3, outputTokens: 4 } });
    const body = JSON.parse(String((fetchImpl.mock.calls[0] as unknown[])[1] && ((fetchImpl.mock.calls[0] as unknown[])[1] as { body: string }).body));
    expect(body).toEqual({ messages: [{ role: "user", content: [{ text: "u" }] }], system: [{ text: "s" }], inferenceConfig: { maxTokens: 32 } });
  });

  it("names the AWS error code rather than swallowing a refusal", async () => {
    const fetchImpl = vi.fn(async () => new Response('{"__type":"ThrottlingException","message":"slow down"}', { status: 429 }));
    await expect(bedrockConverse({ config, system: "s", messages: [{ role: "user", content: "u" }], maxTokens: 32, now: NOW, fetchImpl })).rejects.toMatchObject({ name: "BedrockFailure", reason: "ThrottlingException", status: 429 });
  });

  it("refuses an empty completion instead of returning a blank answer that reads like a real one", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ output: { message: { content: [{ text: "   " }] } } }), { status: 200 }));
    await expect(bedrockConverse({ config, system: "s", messages: [{ role: "user", content: "u" }], maxTokens: 32, now: NOW, fetchImpl })).rejects.toBeInstanceOf(BedrockFailure);
  });

  it("reports an unreachable endpoint as unreachable", async () => {
    const fetchImpl = vi.fn(async () => { throw new TypeError("fetch failed"); });
    await expect(bedrockConverse({ config, system: "s", messages: [{ role: "user", content: "u" }], maxTokens: 32, now: NOW, fetchImpl })).rejects.toMatchObject({ reason: "network" });
  });
});
