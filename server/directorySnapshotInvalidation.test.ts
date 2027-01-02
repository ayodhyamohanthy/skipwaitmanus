// DIRECTORY-list-cache invalidation: the hook is how a directory write in this process reaches the cached search
// snapshot without the writers importing the search module. What these pin is the contract the writers rely on:
// registering calls the invalidator, an unregistered process is safe, and a hook that throws cannot turn a committed
// write into a failed one.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  directorySnapshotInvalidationState,
  invalidateDirectorySnapshot,
  registerDirectorySnapshotInvalidator,
} from "./directorySnapshotInvalidation";

afterEach(() => {
  registerDirectorySnapshotInvalidator(null);
});

describe("directory snapshot invalidation", () => {
  it("calls the registered invalidator and records the reason", () => {
    const invalidate = vi.fn();
    registerDirectorySnapshotInvalidator(invalidate);
    const before = directorySnapshotInvalidationState().invalidations;
    invalidateDirectorySnapshot("admin-create");
    expect(invalidate).toHaveBeenCalledTimes(1);
    const state = directorySnapshotInvalidationState();
    expect(state.registered).toBe(true);
    // A delta rather than an absolute: the counter is module state and every test in this file adds to it.
    expect(state.invalidations).toBe(before + 1);
    expect(state.lastReason).toBe("admin-create");
  });

  it("is safe in a process that never registered one", () => {
    registerDirectorySnapshotInvalidator(null);
    expect(() => invalidateDirectorySnapshot("admin-update")).not.toThrow();
    expect(directorySnapshotInvalidationState().registered).toBe(false);
  });

  it("never lets a throwing invalidator reach the writer", () => {
    registerDirectorySnapshotInvalidator(() => {
      throw new Error("cache dropped the wrong way");
    });
    expect(() => invalidateDirectorySnapshot("catalog-sync")).not.toThrow();
  });

  it("counts every call, so a reader can tell a write that invalidated from one that did not", () => {
    registerDirectorySnapshotInvalidator(() => undefined);
    const before = directorySnapshotInvalidationState().invalidations;
    invalidateDirectorySnapshot("admin-create");
    invalidateDirectorySnapshot("admin-update");
    expect(directorySnapshotInvalidationState().invalidations).toBe(before + 2);
  });
});
