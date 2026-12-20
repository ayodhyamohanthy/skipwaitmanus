import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { cacheEntryPath, readCachedEntry, sharedGithubCacheDir, writeCachedEntry } from "./githubReadCache.mjs";

const directories: string[] = [];
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), "read-cache-shared-"));
  directories.push(dir);
  return dir;
};

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("the read cache belongs to the machine, not to one clone", () => {
  it("resolves under XDG_CACHE_HOME when it is set", () => {
    expect(sharedGithubCacheDir({ XDG_CACHE_HOME: "/tmp/xdg" })).toBe("/tmp/xdg/skipwait/github-read-cache");
  });

  it("falls back to ~/.cache and prefers XDG over HOME", () => {
    expect(sharedGithubCacheDir({ HOME: "/home/x" })).toBe("/home/x/.cache/skipwait/github-read-cache");
    expect(sharedGithubCacheDir({ HOME: "/home/x", XDG_CACHE_HOME: "/tmp/xdg" })).toBe("/tmp/xdg/skipwait/github-read-cache");
  });

  it("takes an explicit override, and returns null when there is no home to put it in", () => {
    expect(sharedGithubCacheDir({ SKIPWAIT_GITHUB_READ_CACHE: "/tmp/explicit", HOME: "/home/x" })).toBe("/tmp/explicit");
    expect(sharedGithubCacheDir({})).toBeNull();
  });

  it("gives two different clones the same directory, so the second starts warm", () => {
    const env = { HOME: "/home/x" };
    const cloneA = { dir: "/work/clone-a", cache: sharedGithubCacheDir(env) };
    const cloneB = { dir: "/work/clone-b", cache: sharedGithubCacheDir(env) };
    expect(cloneA.cache).toBe(cloneB.cache);
  });

  it("still keys entries by repo and path, and creates the directory owner-only", () => {
    const cache = sharedGithubCacheDir({ XDG_CACHE_HOME: temp() });
    expect(cache).not.toBeNull();
    writeCachedEntry(cache as string, "o/r", "/pulls?state=open", { etag: '"a1"', body: [{ number: 1 }] });
    expect(readCachedEntry(cache as string, "o/r", "/pulls?state=open")?.etag).toBe('"a1"');
    expect(readCachedEntry(cache as string, "o/other", "/pulls?state=open")).toBeNull();
    expect(cacheEntryPath(cache as string, "o/r", "/pulls?state=open")).not.toBe(cacheEntryPath(cache as string, "o/r", "/pulls?state=closed"));
    expect(statSync(cache as string).mode & 0o777).toBe(0o700);
  });
});
