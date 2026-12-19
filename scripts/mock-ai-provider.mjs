#!/usr/bin/env node
// OPS-ai-model-build (D-484, D-485 (3)): a local OpenAI-compatible stand-in for the Azure OpenAI deployment.
// It serves POST /v1/chat/completions with a Bearer check and deterministic replies, and on request a 401, a 500,
// a slow reply or an empty completion. Like GPT-5-family deployments it refuses max_tokens and a non-default
// temperature with a 400. It is for tests and local runs only: never put its URL, dummy key or AI_MODEL in Worker
// secrets or wrangler.jsonc (D-484 (3)). Production AI_MODEL stays empty until the owner's real secrets are used.
//
//   node scripts/mock-ai-provider.mjs [--port 4010] [--key dummy] [--slow-ms 31000]
//
// Local/test control endpoints (no Bearer check): POST /__mode {mode: "ok"|"401"|"500"|"slow"|"empty", delayMs?},
// GET /__requests {count, last}, POST /__reset. One request can override the mode with the x-mock-mode header.
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";

/** A deterministic 80-140 word draft so the PDF smart-pitch word-count check accepts it. */
export const MOCK_CHAT_TEXT = "I can help you agree on a clear next step from the facts you shared. Start with the role you care about most, name one relevant strength from your experience, and keep your note short and respectful. Ask for a review or a perspective rather than a favour, and leave room for the other person to say no. I would welcome the chance to share how my background fits the team and why this role matters to me. If you have a moment, please tell me whether an introduction would make sense. Edit these words so they sound like you, then send only when they are accurate.";
export const MOCK_MATCH_STRATEGY = "Focus on the available referrer whose expertise best matches this role.";
export const MOCK_BRIEF_ITEMS = [
  { title: "Review your strongest saved role", body: "Open the saved role that best matches your profile and plan one concrete step.", action: "Explore with Copilot" },
  { title: "Move one referral request forward", body: "Open one active request and keep the next step clear and short.", action: "Review pathways" },
  { title: "Prepare for your next conversation", body: "Keep your notes ready for when a referrer replies.", action: "Open messages" },
];
export const MOCK_MODELS = ["gpt-5-mini", "stand-in-mini"];
const MODES = new Set(["ok", "401", "500", "slow", "empty"]);
const MAX_BODY_BYTES = 2 * 1024 * 1024;

function readJson(req) {
  return new Promise(resolve => {
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", chunk => { raw += chunk; if (raw.length > MAX_BODY_BYTES) req.destroy(); });
    req.on("end", () => { try { resolve(JSON.parse(raw)); } catch { resolve(null); } });
    req.on("error", () => resolve(null));
  });
}

function textOf(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map(part => typeof part === "string" ? part : part && typeof part === "object" && part.type === "text" && typeof part.text === "string" ? part.text : "").join("\n");
}

/** Deterministic, request-shaped replies: JSON where a prompt asks for JSON, one prose draft otherwise. */
export function deterministicReply(body) {
  const messages = Array.isArray(body?.messages) ? body.messages : [];
  const system = messages.filter(message => message?.role === "system" || message?.role === "developer").map(message => textOf(message.content)).join("\n");
  const user = messages.filter(message => message?.role === "user").map(message => textOf(message.content)).join("\n");
  const prompt = `${system}\n${user}`;
  if (/Return valid JSON only with a strategy string/i.test(prompt)) return JSON.stringify({ strategy: MOCK_MATCH_STRATEGY, matches: [] });
  if (/Return valid JSON only as \{items:/i.test(prompt)) return JSON.stringify({ items: MOCK_BRIEF_ITEMS });
  return MOCK_CHAT_TEXT;
}

/** D-485 (3): what a GPT-5-family deployment refuses before any reasoning happens. */
export function gpt5ShapeError(body) {
  if (body && Object.prototype.hasOwnProperty.call(body, "max_tokens")) return "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.";
  if (body && body.temperature !== undefined && body.temperature !== 1) return "Unsupported value: 'temperature' does not support this setting with this model.";
  return null;
}

export function createMockAiProvider({ key = "dummy", slowMs = 31_000 } = {}) {
  let mode = "ok";
  let delayMs = slowMs;
  let requests = [];

  const server = createServer(async (req, res) => {
    const send = (status, payload) => {
      if (res.writableEnded || res.destroyed) return;
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(payload));
    };
    const url = new URL(req.url ?? "/", "http://127.0.0.1");

    if (req.method === "GET" && url.pathname === "/health") return send(200, { ok: true });
    if (req.method === "POST" && url.pathname === "/__mode") {
      const body = await readJson(req);
      if (!body || typeof body.mode !== "string" || !MODES.has(body.mode)) return send(400, { error: { message: "unknown mode" } });
      if (Number.isFinite(body.delayMs) && body.delayMs > 0) delayMs = Math.floor(body.delayMs);
      mode = body.mode;
      return send(200, { ok: true, mode, delayMs });
    }
    if (req.method === "POST" && url.pathname === "/__reset") {
      mode = "ok";
      delayMs = slowMs;
      requests = [];
      return send(200, { ok: true });
    }
    if (req.method === "GET" && url.pathname === "/__requests") {
      return send(200, { count: requests.length, last: requests.at(-1) ?? null });
    }

    if (req.headers.authorization !== `Bearer ${key}`) return send(401, { error: { message: "Incorrect API key provided" } });
    if (req.method === "GET" && url.pathname === "/v1/models") {
      return send(200, { object: "list", data: MOCK_MODELS.map(id => ({ id, object: "model", created: 0, owned_by: "stand-in" })) });
    }
    if (req.method !== "POST" || url.pathname !== "/v1/chat/completions") return send(404, { error: { message: "Not found" } });

    const body = await readJson(req);
    if (!body || typeof body !== "object" || Array.isArray(body)) return send(400, { error: { message: "Expected a JSON object body" } });
    requests.push(body);
    const headerMode = req.headers["x-mock-mode"];
    const requestMode = typeof headerMode === "string" && MODES.has(headerMode) ? headerMode : mode;
    if (requestMode === "401") return send(401, { error: { message: "Incorrect API key provided" } });
    if (requestMode === "500") return send(500, { error: { message: "Internal server error" } });
    if (requestMode === "slow") {
      await new Promise(resolve => {
        const timer = setTimeout(resolve, delayMs);
        req.once("close", () => { clearTimeout(timer); resolve(); });
      });
      if (res.writableEnded || res.destroyed) return undefined;
    }
    const shapeError = gpt5ShapeError(body);
    if (shapeError) return send(400, { error: { message: shapeError } });
    const content = requestMode === "empty" ? "" : deterministicReply(body);
    return send(200, {
      id: `chatcmpl-mock-${requests.length}`,
      object: "chat.completion",
      created: 0,
      model: typeof body.model === "string" ? body.model : "stand-in-mini",
      choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: requestMode === "empty" ? "length" : "stop" }],
    });
  });

  return { server, state: () => ({ mode, delayMs, requests: [...requests] }) };
}

const USAGE = "Usage: node scripts/mock-ai-provider.mjs [--port 4010] [--key dummy] [--host 127.0.0.1] [--slow-ms 31000]";

function parseArgs(argv) {
  const out = {
    port: Number(process.env.MOCK_AI_PROVIDER_PORT ?? 4010),
    key: process.env.MOCK_AI_PROVIDER_KEY ?? "dummy",
    host: process.env.MOCK_AI_PROVIDER_HOST ?? "127.0.0.1",
    slowMs: Number(process.env.MOCK_AI_PROVIDER_SLOW_MS ?? 31_000),
  };
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    const value = () => argv[++index];
    if (arg === "--port") out.port = Number(value());
    else if (arg === "--key") out.key = value() ?? "";
    else if (arg === "--host") out.host = value() ?? "127.0.0.1";
    else if (arg === "--slow-ms") out.slowMs = Number(value());
    else if (arg === "--help" || arg === "-h") out.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return out;
}

function main() {
  let options;
  try { options = parseArgs(process.argv.slice(2)); } catch (error) { console.error(error.message); console.error(USAGE); process.exitCode = 2; return; }
  if (options.help) { console.log(USAGE); return; }
  if (!Number.isInteger(options.port) || options.port < 0 || options.port > 65535) { console.error("--port must be an integer 0-65535"); process.exitCode = 2; return; }
  if (!Number.isFinite(options.slowMs) || options.slowMs <= 0) { console.error("--slow-ms must be a positive number"); process.exitCode = 2; return; }
  const { server } = createMockAiProvider({ key: options.key, slowMs: options.slowMs });
  server.on("error", error => { console.error(`mock-ai-provider: ${error.message}`); process.exitCode = 1; });
  server.listen(options.port, options.host, () => {
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : options.port;
    console.log(`mock-ai-provider listening on http://${options.host}:${port}/v1`);
  });
  const stop = () => { server.close(() => process.exit(0)); };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
