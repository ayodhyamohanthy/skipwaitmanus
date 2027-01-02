// DIRECTORY-list-cache invalidation (2 Jan 2027). The search snapshot is cached per process for up to
// DIRECTORY_LIST_MAX_AGE_MS (companyDirectoryListCache.ts), and the whole point of a bounded copy is that a write in
// this process does not have to wait out the bound. Without this hook a company an administrator creates is searchable
// only after the bound expires, while /api/companies - which has its own listing cache - shows it immediately.
//
// Why a hook rather than a direct import: the search module is the largest import in the server and it imports the
// catalog, discovery and job-explorer modules. A writer importing search.ts to invalidate it would close a cycle
// through the whole graph, and a cycle that only exists for one function call is a trap for the next reader. So search
// registers its invalidator here at module load and the writers call this module, which imports nothing.
//
// A failure inside the hook never reaches the writer: the write has already committed, and a cache that cannot be
// dropped is a staleness of at most the bound rather than a failed write reported to the caller.

type DirectorySnapshotInvalidator = () => void;

let invalidator: DirectorySnapshotInvalidator | null = null;
let invalidations = 0;
let lastReason: string | null = null;

/** Called once by the module that owns the cached snapshot. Passing null clears it, which only tests do. */
export function registerDirectorySnapshotInvalidator(fn: DirectorySnapshotInvalidator | null): void {
  invalidator = fn;
}

/**
 * Drop the cached directory snapshot in this process. `reason` is for the log line a reader needs when a company
 * appears late: it names which write expected the next search to see it.
 */
export function invalidateDirectorySnapshot(reason: string): void {
  lastReason = reason;
  if (!invalidator) return;
  invalidations += 1;
  try {
    invalidator();
  } catch {
    /* The write committed; the worst case is one bound of staleness, not a failed write. */
  }
}

/** What the process has done to the snapshot, for a test or a health read. Counts, never contents. */
export function directorySnapshotInvalidationState(): { registered: boolean; invalidations: number; lastReason: string | null } {
  return { registered: invalidator !== null, invalidations, lastReason };
}
