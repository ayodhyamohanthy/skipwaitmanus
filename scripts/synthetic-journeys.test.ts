// Fake boundaries verify the adapter contract, never acceptance of real journeys.
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { main, runLocalSyntheticJourneys } from "./synthetic-journeys.mjs";
import { planLocalSyntheticJourneys } from "./syntheticJourneysCore.mjs";

const nativeBoundary = vi.hoisted(() => ({
  spawnSync: vi.fn(() => { throw new Error("Unexpected native subprocess."); }),
}));
vi.mock("node:child_process", () => nativeBoundary);

const DATABASE_URL = "mysql://fixture:fixture-password@127.0.0.1:3306/skipwait_qa";
const REPO_ROOT = fileURLToPath(new URL("../", import.meta.url));
const PRIVATE = "private-token mysql://fixture:private-password@production.example/live";
const OPTIONS_ERROR = "Invalid local synthetic journey options.";
const DATABASE_ERROR = "Local synthetic journeys require a loopback QA MySQL URL.";
const DOTENV_ERROR = "Local synthetic journeys require a root without dotenv files.";
const RUN_ERROR = "Local synthetic journeys failed.";
const DOTENV_FILES = [".env", ".env.local", ".env.test", ".env.test.local", ".env.production", ".env.production.local"];
interface ChildResult {
  status: number | null;
  signal: NodeJS.Signals | null;
  error?: Error;
  stdout?: string | Buffer;
  stderr?: string | Buffer;
  output?: Array<string | Buffer | null>;
}
function boundary(result: ChildResult = { status: 0, signal: null }) {
  return {
    spawnSync: vi.fn((_command: string, _args: string[], _options: object) => result),
    existsSync: vi.fn((_path: string) => false),
    log: vi.fn((_message: string) => {}),
  };
}
function enabledOptions() {
  return { enabled: true, databaseUrl: DATABASE_URL };
}

describe("local synthetic journey adapter", () => {
  it("is inert on import, including subprocesses and CLI logging", async () => {
    vi.resetModules();
    const log = vi.spyOn(console, "log");
    try {
      await import("./synthetic-journeys.mjs");
      expect(nativeBoundary.spawnSync).not.toHaveBeenCalled();
      expect(log).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });

  it("defaults off without inspecting files or starting a subprocess", () => {
    const deps = boundary();
    expect(runLocalSyntheticJourneys()).toEqual({ enabled: false });
    expect(runLocalSyntheticJourneys({}, deps)).toEqual({ enabled: false });
    expect(runLocalSyntheticJourneys({ enabled: false, sourceEnv: { NODE_OPTIONS: PRIVATE } }, deps))
      .toEqual({ enabled: false });
    expect(deps.existsSync).not.toHaveBeenCalled();
    expect(deps.spawnSync).not.toHaveBeenCalled();
    expect(nativeBoundary.spawnSync).not.toHaveBeenCalled();
  });

  it("spawns the complete existing suite once, at the module's root, with only the planner env", () => {
    const sourceEnv = Object.freeze({
      PATH: "/fixture/bin", TMPDIR: "/fixture/tmp", TMP: "/fixture/tmp2", TEMP: "/fixture/tmp3",
      SystemRoot: "C:\\Windows", WINDIR: "C:\\Windows",
      WORKOS_API_KEY: PRIVATE, JWT_SECRET: PRIVATE, R2_SECRET_ACCESS_KEY: PRIVATE,
      ZEPTOMAIL_API_KEY: PRIVATE, CHARGEBEE_API_KEY: PRIVATE, SENTRY_DSN: PRIVATE,
      DATABASE_URL: PRIVATE, PORT: "443", NODE_ENV: "production", BILLING_ENV: "live",
      HTTP_PROXY: PRIVATE, HTTPS_PROXY: PRIVATE, ALL_PROXY: PRIVATE, NO_PROXY: "*",
      NODE_OPTIONS: PRIVATE, NODE_PATH: PRIVATE, NODE_EXTRA_CA_CERTS: PRIVATE,
      HOME: PRIVATE, npm_config_userconfig: PRIVATE, NPM_CONFIG_REGISTRY: PRIVATE,
    });
    const options = { ...enabledOptions(), port: 3210, sourceEnv };
    const plan = planLocalSyntheticJourneys(options);
    if (!("env" in plan)) throw new Error("Expected an enabled planner fixture.");
    const deps = boundary({ status: 0, signal: null, stdout: PRIVATE, stderr: PRIVATE, output: [PRIVATE] });
    const cwd = vi.spyOn(process, "cwd").mockReturnValue("/unrelated/caller");
    try {
      expect(runLocalSyntheticJourneys(options, deps)).toEqual({ enabled: true, ok: true });
    } finally {
      cwd.mockRestore();
    }
    expect(deps.spawnSync).toHaveBeenCalledExactlyOnceWith("pnpm", ["e2e"], {
      cwd: REPO_ROOT, env: plan.env, shell: false, timeout: 600_000, maxBuffer: 1_048_576,
      encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], killSignal: "SIGKILL", windowsHide: true,
    });
    expect(deps.existsSync.mock.calls).toEqual(DOTENV_FILES.map(name => [`${REPO_ROOT}${name}`]));
    expect(deps.log).not.toHaveBeenCalled();
  });

  it.each([
    { enabled: "true" }, { enabled: null }, { enabled: true, port: "3100" },
    { enabled: true, port: 1023 }, { enabled: true, port: 65536 },
    { enabled: true, port: NaN }, { enabled: true, port: 3100.5 },
    { baseURL: PRIVATE }, { cwd: PRIVATE }, { command: ["pnpm", "build"] },
    { env: { NODE_OPTIONS: PRIVATE } }, { timeout: 0 }, null, [],
  ])("refuses invalid adapter options %# before any side effect", options => {
    const deps = boundary();
    expect(() => runLocalSyntheticJourneys(options, deps)).toThrowError(new Error(OPTIONS_ERROR));
    expect(deps.existsSync).not.toHaveBeenCalled();
    expect(deps.spawnSync).not.toHaveBeenCalled();
  });

  it.each([undefined, "", PRIVATE, "mysql://localhost/skipwait", "mysql://localhost/qa?host=production.example"])
    ("refuses an unsafe database %# before filesystem or child work", databaseUrl => {
      const deps = boundary();
      expect(() => runLocalSyntheticJourneys({ enabled: true, databaseUrl }, deps))
        .toThrowError(new Error(DATABASE_ERROR));
      expect(deps.existsSync).not.toHaveBeenCalled();
      expect(deps.spawnSync).not.toHaveBeenCalled();
    });

  it.each(DOTENV_FILES)("blocks root %s rather than loading credentials", name => {
    const deps = boundary();
    deps.existsSync.mockImplementation(path => path === `${REPO_ROOT}${name}`);
    expect(() => runLocalSyntheticJourneys(enabledOptions(), deps)).toThrowError(new Error(DOTENV_ERROR));
    expect(deps.spawnSync).not.toHaveBeenCalled();
  });

  it("fails closed and sanitizes a failed dotenv-presence check", () => {
    const deps = boundary();
    deps.existsSync.mockImplementation(() => { throw new Error(PRIVATE); });
    expect(() => runLocalSyntheticJourneys(enabledOptions(), deps)).toThrowError(new Error(DOTENV_ERROR));
    expect(deps.spawnSync).not.toHaveBeenCalled();
  });

  it.each<ChildResult>([
    { status: 1, signal: null }, { status: -1, signal: null }, { status: null, signal: null },
    { status: null, signal: "SIGTERM" }, { status: 0, signal: "SIGKILL" },
    { status: null, signal: null, error: new Error(PRIVATE) },
    { status: 0, signal: null, error: Object.assign(new Error(PRIVATE), { code: "ETIMEDOUT" }) },
    { status: null, signal: "SIGKILL", error: Object.assign(new Error(PRIVATE), { code: "ENOBUFS" }) },
  ])("sanitizes unsuccessful child result %# and never retries or returns output", result => {
    const deps = boundary({ ...result, stdout: Buffer.from(PRIVATE), stderr: PRIVATE, output: [PRIVATE] });
    expect(() => runLocalSyntheticJourneys(enabledOptions(), deps)).toThrowError(new Error(RUN_ERROR));
    expect(deps.spawnSync).toHaveBeenCalledTimes(1);
    expect(deps.log).not.toHaveBeenCalled();
  });

  it("sanitizes a thrown subprocess error, without a raw cause", () => {
    const deps = boundary();
    deps.spawnSync.mockImplementation(() => { throw new Error(PRIVATE); });
    expect(() => runLocalSyntheticJourneys(enabledOptions(), deps)).toThrowError(new Error(RUN_ERROR));
    try { runLocalSyntheticJourneys(enabledOptions(), deps); } catch (error) {
      expect(error).toBeInstanceOf(Error);
      if (error instanceof Error) {
        expect(error.message).toBe(RUN_ERROR);
        expect(error.cause).toBeUndefined();
      }
    }
  });
});

describe("local synthetic journey CLI", () => {
  it("disables no-argument invocation regardless of supplied service configuration", () => {
    const deps = boundary();
    expect(main([], { E2E_DATABASE_URL: PRIVATE, E2E_PORT: "bad", NODE_OPTIONS: PRIVATE }, deps)).toBe(0);
    expect(main(undefined, undefined, deps)).toBe(0);
    expect(deps.log.mock.calls).toEqual([["synthetic-journeys: disabled."], ["synthetic-journeys: disabled."]]);
    expect(deps.spawnSync).not.toHaveBeenCalled();
    expect(deps.existsSync).not.toHaveBeenCalled();
  });

  it.each([undefined, "1024", "3100", "65535"])("requires --run-local and parses port %s strictly", port => {
    const deps = boundary();
    expect(main(["--run-local"], { E2E_DATABASE_URL: DATABASE_URL, E2E_PORT: port, WORKOS_API_KEY: PRIVATE }, deps)).toBe(0);
    expect(deps.spawnSync).toHaveBeenCalledTimes(1);
    const call = deps.spawnSync.mock.calls[0];
    expect(call?.[0]).toBe("pnpm");
    expect(call?.[1]).toEqual(["e2e"]);
    expect(call?.[2]).toMatchObject({ env: { E2E_PORT: port ?? "3100", E2E_DATABASE_URL: DATABASE_URL } });
    expect(deps.log.mock.calls).toEqual([["synthetic-journeys: passed (child exit only)."]]);
  });

  it.each(["", " 3100", "3100 ", "03100", "+3100", "3.1e3", "0xc1c", "3100.0", "3100\n", "1023", "65536", 3100, null])
    ("refuses malformed supplied port %# before any side effect", E2E_PORT => {
      const deps = boundary();
      expect(main(["--run-local"], { E2E_DATABASE_URL: DATABASE_URL, E2E_PORT }, deps)).toBe(1);
      expect(deps.log.mock.calls).toEqual([["synthetic-journeys: failed."]]);
      expect(deps.existsSync).not.toHaveBeenCalled();
      expect(deps.spawnSync).not.toHaveBeenCalled();
    });

  it.each([["--run-local", "--run-local"], ["--run-local=true"], ["--help"], [PRIVATE],
    ["--run-local", PRIVATE], ["--"], [true], "--run-local", null])
    ("refuses invalid or duplicate CLI flags %# without reflecting their contents", argv => {
      const deps = boundary();
      expect(main(argv, { E2E_DATABASE_URL: DATABASE_URL }, deps)).toBe(1);
      expect(deps.log.mock.calls).toEqual([["synthetic-journeys: failed."]]);
      expect(deps.existsSync).not.toHaveBeenCalled();
      expect(deps.spawnSync).not.toHaveBeenCalled();
    });

  it.each([{}, { E2E_DATABASE_URL: PRIVATE }, { E2E_DATABASE_URL: DATABASE_URL, E2E_PORT: "3100x" }, null])
    ("returns a sanitized failure for bad enabled configuration %#", env => {
      const deps = boundary();
      expect(main(["--run-local"], env, deps)).toBe(1);
      expect(deps.log.mock.calls).toEqual([["synthetic-journeys: failed."]]);
      expect(deps.spawnSync).not.toHaveBeenCalled();
    });

  it("logs no diagnostics on a child failure", () => {
    const deps = boundary({ status: 1, signal: null, stdout: PRIVATE, stderr: PRIVATE, error: new Error(PRIVATE) });
    expect(main(["--run-local"], { E2E_DATABASE_URL: DATABASE_URL }, deps)).toBe(1);
    expect(deps.log.mock.calls).toEqual([["synthetic-journeys: failed."]]);
    expect(deps.spawnSync).toHaveBeenCalledTimes(1);
  });
});
