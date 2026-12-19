import { describe, expect, it, vi } from "vitest";
import { secondRouteBoardIo } from "./secondRoute";

describe("second-route host guard (D-609)", () => {
  it("backs a throttled host off across later reads without sending again", async () => {
    const fetchImpl = vi.fn(async () => new Response("slow down", { status: 429 }));
    const io = secondRouteBoardIo(fetchImpl as NonNullable<Parameters<typeof secondRouteBoardIo>[0]>);
    const first = await io.text("https://job-boards.greenhouse.io/robots.txt", "job-boards.greenhouse.io");
    expect(first).toMatchObject({ ok: false, reason: "http_error", status: 429 });
    const second = await io.text("https://job-boards.greenhouse.io/acme", "job-boards.greenhouse.io");
    expect(second).toMatchObject({ ok: false, reason: "http_error", status: 429 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
