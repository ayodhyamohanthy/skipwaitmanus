import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invokeLLM, listLLMModels, type Message } from "./llm";

vi.mock("./env", () => ({ ENV: { forgeApiUrl: "https://legacy.example.test", forgeApiKey: "test-only-transport-key" } }));
const costLog = vi.hoisted(() => ({ recordAiToolCall: vi.fn() }));
vi.mock("../aiCostLog", () => costLog);

const completion = { id: "completion", created: 0, model: "test-model", choices: [{ index: 0, message: { role: "assistant", content: "draft" }, finish_reason: "stop" }] };
const models = { object: "list", data: [{ id: "test-model", object: "model", created: 0, owned_by: "test" }] };
const fetchMock = vi.fn<typeof fetch>();
const messages = [{ role: "user" as const, content: "Draft a note" }];

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock.mockReset();
  costLog.recordAiToolCall.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe.each(["completion", "model list"] as const)("legacy %s transport", operation => {
  it.each(["HTTP", "network"] as const)("makes one fetch on %s failure with retry none", async failure => {
    if (failure === "HTTP") fetchMock.mockImplementation(async () => new Response("private upstream body", { status: 503, headers: { "retry-after": "30" } }));
    else fetchMock.mockRejectedValue(new Error("network unavailable"));
    const options = { retry: "none" as const, signal: new AbortController().signal };
    const pending = operation === "completion" ? invokeLLM({ messages }, options) : listLLMModels(options);
    const rejected = expect(pending).rejects.toThrow(failure === "HTTP" ? /failed: 503$/ : "network unavailable");
    await Promise.all([vi.runAllTimersAsync(), rejected]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("forwards the exact deadline signal without sending policy fields in the provider body", async () => {
    fetchMock.mockImplementation(async () => Response.json(operation === "completion" ? completion : models));
    const signal = new AbortController().signal;
    const options = { retry: "none" as const, signal };
    if (operation === "completion") await expect(invokeLLM({ messages, model: "test-model", maxTokens: 64 }, options)).resolves.toEqual(completion);
    else await expect(listLLMModels(options)).resolves.toEqual(models);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`https://legacy.example.test/v1/${operation === "completion" ? "chat/completions" : "models"}`);
    expect(init?.signal).toBe(signal);
    expect(init?.method ?? "GET").toBe(operation === "completion" ? "POST" : "GET");
    if (operation === "completion") expect(init?.body).toBe(JSON.stringify({ messages, model: "test-model", max_completion_tokens: 64, reasoning_effort: "none" }));
  });

  it("aborts a pending fetch at the supplied deadline without retrying", async () => {
    fetchMock.mockImplementation((_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("deadline elapsed", "TimeoutError")), { once: true });
    }));
    const controller = new AbortController();
    const options = { retry: "none" as const, signal: controller.signal };
    const pending = operation === "completion" ? invokeLLM({ messages }, options) : listLLMModels(options);
    const rejected = expect(pending).rejects.toThrow("deadline elapsed");
    setTimeout(() => controller.abort(), 30_000);
    await Promise.all([vi.advanceTimersByTimeAsync(30_000), rejected]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("refuses a pre-aborted request before any fetch", async () => {
    const controller = new AbortController();
    controller.abort(new DOMException("deadline elapsed", "TimeoutError"));
    const options = { retry: "none" as const, signal: controller.signal };
    const pending = operation === "completion" ? invokeLLM({ messages }, options) : listLLMModels(options);
    await expect(pending).rejects.toThrow("deadline elapsed");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("treats cancellation as terminal even when the usual retry policy applies", async () => {
    const controller = new AbortController();
    fetchMock.mockImplementation(async () => {
      controller.abort();
      throw new DOMException("request cancelled", "AbortError");
    });
    const pending = operation === "completion" ? invokeLLM({ messages }, { signal: controller.signal }) : listLLMModels({ signal: controller.signal });
    const rejected = expect(pending).rejects.toThrow();
    await Promise.all([vi.runAllTimersAsync(), rejected]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["HTTP", "network"] as const)("preserves the existing four retries for an uncapped caller after %s failure", async failure => {
    if (failure === "HTTP") fetchMock.mockImplementation(async () => new Response("upstream unavailable", { status: 503 }));
    else fetchMock.mockRejectedValue(new Error("network unavailable"));
    const pending = operation === "completion" ? invokeLLM({ messages }) : listLLMModels();
    const rejected = expect(pending).rejects.toThrow(failure === "HTTP" ? /failed: 503/ : "network unavailable");
    await Promise.all([vi.runAllTimersAsync(), rejected]);
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });
});

it("preserves multimodal serialization, token limits and one usage record for a capped completion", async () => {
  const usage = { prompt_tokens: 70, completion_tokens: 30, total_tokens: 100 };
  fetchMock.mockResolvedValue(Response.json({ ...completion, usage }));
  const multimodal: Message[] = [
    { role: "system", content: "Use only supplied facts" },
    { role: "user", content: [{ type: "text", text: "Draft my pitch" }, { type: "file_url", file_url: { url: "https://files.example.test/resume.pdf", mime_type: "application/pdf" } }] },
  ];
  const signal = new AbortController().signal;
  await expect(invokeLLM({
    messages: multimodal, model: "test-model", max_tokens: 400,
    responseFormat: { type: "json_object" }, costContext: { tool: "smart_pitch", planId: "test-plan", userId: 41001 },
  }, { retry: "none", signal })).resolves.toEqual({ ...completion, usage });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock.mock.calls[0][1]?.body).toBe(JSON.stringify({ messages: multimodal, model: "test-model", max_completion_tokens: 400, reasoning_effort: "none", response_format: { type: "json_object" } }));
  expect(costLog.recordAiToolCall).toHaveBeenCalledExactlyOnceWith({ tool: "smart_pitch", model: "test-model", tokensIn: 70, tokensOut: 30, planId: "test-plan", userId: 41001 });
});
