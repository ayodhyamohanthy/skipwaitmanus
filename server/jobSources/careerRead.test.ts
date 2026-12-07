import { describe, expect, it, vi } from "vitest";
import { pacedCareerIo, permittedCareerRead, resetCareerFetchBudget } from "./careerRead";
import { careerTargets, careerTargetOf } from "./careerBoards";
import type { BoardIo } from "../discoveredJobBoards";

describe('career read boundaries', () => {
  it('never turns an arbitrary host or invalid slug into a guessed board', () => {
    expect(careerTargets('../secret')).toEqual([]);
    expect(careerTargetOf('https://attacker.example/example.teamtailor.com')).toBeNull();
    expect(careerTargetOf('https://example.recruitee.com.attacker.example')).toBeNull();
    expect(careerTargetOf('https://example.recruitee.com/o/one')).toMatchObject({ token: 'example', provider: 'recruitee' });
    expect(careerTargetOf('https://user:password@example.recruitee.com')).toBeNull();
  });
  it('does not read the feed when robots is unreadable', async () => {
    const io: BoardIo = { json: vi.fn(), text: async () => ({ ok: false, reason: 'network_error' }), leverPace: async () => undefined };
    expect(await permittedCareerRead(io, 'https://example.recruitee.com/api/offers/', 'json')).toMatchObject({ ok: false, reason: 'network_error' });
    expect(io.json).not.toHaveBeenCalled();
  });
  it('spaces host requests, releases its concurrent budget and allows idle hosts again', async () => {
    vi.useFakeTimers();
    resetCareerFetchBudget();
    const times: number[] = [];
    const io: BoardIo = {
      json: async () => { times.push(Date.now()); return { ok: true, payload: {}, bytes: 1 }; },
      text: async () => ({ ok: true, text: '', bytes: 0 }), leverPace: async () => undefined,
    };
    const paced = pacedCareerIo(io);
    const first = paced.json('https://example.com/feed', 'example.com');
    const second = paced.json('https://example.com/feed', 'example.com');
    await vi.advanceTimersByTimeAsync(1_000);
    await Promise.all([first, second]);
    expect(times[1] - times[0]).toBeGreaterThanOrEqual(1_000);
    await vi.advanceTimersByTimeAsync(61_000);
    await paced.json('https://example.com/feed', 'example.com');
    expect(times).toHaveLength(3);
    vi.useRealTimers();
    resetCareerFetchBudget();
  });
});
