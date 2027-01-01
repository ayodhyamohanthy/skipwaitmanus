// @vitest-environment node
// PICKER-resync-lease (D-1155, enforcing D-085 §4): a re-sync lock its holder pushed to or heartbeat within IDLE_MS
// stays theirs. Every other session is handed the next eligible row, a restricted pick refuses, and only a lock quiet
// past IDLE_MS is free to take over. The holder continues on the same lock with its evidence. Before the fix all 24
// picks in the matrix below answered `resync A` (23 Dec 2026: 22 takeovers on one lock in under four hours, #5007).
import { describe, expect, it } from "vitest";
import { IDLE_MS, heldAllBy, heldBy, leaseFor, pickNextTask, statusBoard } from "./nextTaskCore.mjs";

const NOW = Date.parse("2026-12-23T15:00:00Z");
const HOUR = 3_600_000;
const MERGE = "b".repeat(40);
const mainGreen = { state: "green", sha: "c".repeat(40), url: "https://ci/main" };
const ALPHA = "GPT-6.3 Astra · 1449";
const BETA = "Claude Code · db76";
const GAMMA = "Kimi · k1";
const LOCK = "agent/architect/a";

type Marker = { verb: string; id: string; who: string };
type Branch = { tipMs: number; tipSha?: string; merged: boolean; markers: Marker[] };
type Report = { id: string; who: string; status: string; note?: string; at: number };
type Entry = { id: string; number: number; date: string; title: string; affects: string[] | null };
const task = (id: string, extra: Record<string, unknown> = {}) => ({
  id, title: `${id} title`, row: id, packet: "docs/plans/PICKER-resync-lease.md", tier: 2, lane: id.toLowerCase(),
  branch: `agent/queue/${id.toLowerCase()}`, status: "todo", dependsOn: [] as string[], owns: [`scripts/${id.toLowerCase()}.mjs`],
  syncedTo: "D-1", ...extra,
});
const entry = (id: string, affects: string[] | null = null): Entry => ({ id, number: Number(id.slice(2)), date: "2026-12-23", title: `${id} fixture`, affects });
const lock = (markers: Marker[], ageMs: number, merged = false): Branch => ({ tipMs: NOW - ageMs, tipSha: "d".repeat(40), merged, markers });
const claimedBy = (who: string, ageMs: number) => lock([{ verb: "Claim", id: "A", who }], ageMs);

/** The three re-sync kinds the picker hands out, each with the evidence its pick carries. */
const KINDS = {
  "merged PR (D-986)": {
    prFacts: new Map([["agent/queue/a", { ownBranchPull: { state: "merged", number: 5007, mergeSha: MERGE } }]]),
    reports: [] as Report[], register: [entry("D-1")],
    evidence: { mergedBranchPr: { number: 5007, mergeSha: MERGE } },
  },
  "landed report (D-942)": {
    prFacts: new Map(),
    reports: [{ id: "A", who: GAMMA, status: "landed", note: "merged #4001", at: NOW - 5 * HOUR }] as Report[], register: [entry("D-1")],
    evidence: { landedReport: true },
  },
  "decision (D-202)": {
    prFacts: new Map(),
    reports: [] as Report[], register: [entry("D-1"), entry("D-2", ["A"])],
    evidence: { decisions: ["D-2"] },
  },
} as const;
type Kind = keyof typeof KINDS;

const stateOf = (kind: Kind, branches: [string, Branch][]) => ({
  tasks: [task("A"), task("B")], mainCi: mainGreen, branches: new Map(branches), openPrs: new Map(), prCi: new Map(),
  mergedHeads: new Map(), prFacts: KINDS[kind].prFacts, reports: KINDS[kind].reports, register: KINDS[kind].register, now: NOW,
});
const pick = (kind: Kind, branches: [string, Branch][], claimant: string, only?: string) =>
  pickNextTask({ ...stateOf(kind, branches), claimant, ...(only ? { only } : {}) });

const AGES = [112_000, 116_000, IDLE_MS, IDLE_MS + 1];

describe("PICKER-resync-lease: a fresh re-sync lock stays with its holder (D-1155, D-085 §4)", () => {
  for (const kind of Object.keys(KINDS) as Kind[]) {
    describe(kind, () => {
      for (const age of AGES) {
        const fresh = age <= IDLE_MS;
        it(`another session at lock age ${age} ms ${fresh ? "gets B and leaves A to its holder" : "may take A over"}`, () => {
          const picked = pick(kind, [[LOCK, claimedBy(ALPHA, age)]], BETA);
          if (fresh) {
            expect(picked).toMatchObject({ kind: "build", task: { id: "B" } });
            expect(picked.kind).not.toBe("resync");
          } else {
            expect(picked).toMatchObject({ kind: "resync", task: { id: "A" }, lock: LOCK, lockExists: true, from: ALPHA, ...KINDS[kind].evidence });
          }
        });

        it(`the holder at lock age ${age} ms continues A on the same lock with its evidence`, () => {
          const picked = pick(kind, [[LOCK, claimedBy(ALPHA, age)]], ALPHA);
          expect(picked).toMatchObject({ kind: "continue", of: "resync", task: { id: "A" }, lock: LOCK, ...KINDS[kind].evidence });
        });
      }

      it("refuses a restricted --task A from another session while the lock is fresh, and hands it once quiet", () => {
        const held = pick(kind, [[LOCK, claimedBy(ALPHA, IDLE_MS)]], BETA, "A");
        expect(held.kind).not.toBe("resync");
        expect(held.kind).not.toBe("continue");
        expect(JSON.stringify(held)).toContain(ALPHA);
        const free = pick(kind, [[LOCK, claimedBy(ALPHA, IDLE_MS + 1)]], BETA, "A");
        expect(free).toMatchObject({ kind: "resync", task: { id: "A" }, from: ALPHA });
      });

      it("keeps the holder's lease alive: heartbeat holds the lock and the board names the holder and its quiet hours", () => {
        const branches: [string, Branch][] = [[LOCK, claimedBy(ALPHA, 3 * 60_000)]];
        const helds = heldAllBy({ ...stateOf(kind, branches), claimant: ALPHA });
        const own = helds.find(h => h.task?.id === "A");
        expect(own).toMatchObject({ kind: "continue", of: "resync", lock: LOCK });
        expect(leaseFor(own, new Map(branches), NOW)).toMatchObject({ ref: LOCK, verb: "Heartbeat", reclaim: false });
        expect(heldAllBy({ ...stateOf(kind, branches), claimant: BETA }).find(h => h.task?.id === "A")).toBeUndefined();
        const board = statusBoard({ ...stateOf(kind, branches) });
        expect(board.find(r => r.id === "A")).toMatchObject({ holder: ALPHA, quietHours: 0 });
        expect(board.find(r => r.id === "A")).not.toHaveProperty("free");
        const quietBoard = statusBoard({ ...stateOf(kind, [[LOCK, claimedBy(ALPHA, IDLE_MS + HOUR)]]) });
        expect(quietBoard.find(r => r.id === "A")).toMatchObject({ holder: ALPHA, quietHours: 3, free: true });
      });

      it("hands A to anyone when its lock is absent, unclaimed, merged or holds only an Unblock or a heartbeat", () => {
        const cases: [string, [string, Branch][], boolean][] = [
          ["absent", [], false],
          ["heartbeat only", [[LOCK, lock([{ verb: "Heartbeat", id: "A", who: GAMMA }], 60_000)]], true],
          ["unblock only", [[LOCK, lock([{ verb: "Unblock", id: "A", who: GAMMA }], 60_000)]], true],
          ["merged", [[LOCK, lock([{ verb: "Claim", id: "A", who: ALPHA }], 60_000, true)]], false],
        ];
        for (const [, branches, exists] of cases) {
          expect(pick(kind, branches, BETA)).toMatchObject({ kind: "resync", task: { id: "A" }, lock: LOCK, lockExists: exists, ...KINDS[kind].evidence });
        }
      });
    });
  }

  it("keeps a fresh D-202 re-sync with its holder while the row's build branch is open too", () => {
    const branches: [string, Branch][] = [
      ["agent/queue/a", { tipMs: NOW - 4 * HOUR, tipSha: "e".repeat(40), merged: false, markers: [{ verb: "Claim", id: "A", who: GAMMA }] }],
      [LOCK, claimedBy(ALPHA, 116_000)],
    ];
    expect(pick("decision (D-202)", branches, BETA)).toMatchObject({ kind: "build", task: { id: "B" } });
    expect(pick("decision (D-202)", branches, ALPHA)).toMatchObject({ kind: "continue", of: "resync", task: { id: "A" }, lock: LOCK });
  });

  it("never hands the build's own holder a takeover of another session's fresh D-202 re-sync lock", () => {
    const branches: [string, Branch][] = [
      ["agent/queue/a", { tipMs: NOW - 60_000, tipSha: "e".repeat(40), merged: false, markers: [{ verb: "Claim", id: "A", who: BETA }] }],
      [LOCK, claimedBy(ALPHA, 116_000)],
    ];
    const picked = pick("decision (D-202)", branches, BETA);
    expect(picked.kind).not.toBe("resync");
    expect(picked).toMatchObject({ kind: "build", task: { id: "B" } });
    const quietLock: [string, Branch][] = [branches[0], [LOCK, claimedBy(ALPHA, IDLE_MS + 1)]];
    expect(pick("decision (D-202)", quietLock, BETA)).toMatchObject({ kind: "resync", task: { id: "A" }, from: ALPHA });
  });

  it("a fresh Takeover protects its new holder, and heldBy names the holder, never the stranger", () => {
    const taken = lock([{ verb: "Claim", id: "A", who: ALPHA }, { verb: "Takeover", id: "A", who: BETA }], 60_000);
    expect(pick("merged PR (D-986)", [[LOCK, taken]], ALPHA)).toMatchObject({ kind: "build", task: { id: "B" } });
    expect(pick("merged PR (D-986)", [[LOCK, taken]], BETA)).toMatchObject({ kind: "continue", of: "resync", task: { id: "A" } });
    const state = stateOf("merged PR (D-986)", [[LOCK, taken]]);
    expect(heldBy({ ...state, claimant: BETA })).toMatchObject({ kind: "continue", of: "resync", lock: LOCK });
    expect(heldBy({ ...state, claimant: ALPHA })).toBeNull();
  });
});
