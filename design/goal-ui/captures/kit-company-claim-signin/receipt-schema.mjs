import { repoRequire, sourceFiles, states, viewports } from "./fixture.mjs";

// Strict, complete schema for the original baseline generator, including nested measurements.
export function receiptSchema(repo) {
  const { z } = repoRequire(repo)("zod");
  const text = z.string().max(4000);
  const number = z.number().finite();
  const offset = z.strictObject({ x: number, y: number });
  const viewport = z.strictObject({ width: number.positive(), height: number.positive() });
  const rect = z.strictObject({ x: number, y: number, width: number, height: number, pageY: number });
  const paragraph = z.strictObject({ text, className: text, color: text, fontSize: text, lineHeight: text, marginTop: text, marginBottom: text, fontWeight: text, display: text });
  const control = z.strictObject({ tag: text, id: text, name: text, type: text.nullable(), autocomplete: text.nullable(), disabled: z.boolean(), ariaDisabled: text.nullable(), rect, focused: z.boolean() });
  const focus = z.strictObject({ tag: text, id: text, text, focusVisible: z.boolean(), outlineStyle: text, outlineWidth: text, outlineColor: text, boxShadow: text, scrollY: number });
  const paths = z.strictObject({ full: text, panel: text, initialViewport: text.optional(), keyboardFocus: text.optional() });
  const state = z.strictObject({
    state: z.enum(states), width: number, height: number, paths, initialScroll: offset,
    viewport, scroll: offset, pageHeight: number, horizontalOverflowPx: number, panelRect: rect,
    paragraphs: z.array(paragraph).max(30), alert: paragraph.nullable(), controls: z.array(control).max(40),
    overflowElements: z.array(z.strictObject({ tag: text, className: text, rect })).max(30),
    focusPath: z.strictObject({ entry: text, steps: z.array(focus).length(6) }).optional(),
  });
  const api = z.strictObject({ method: text, pathname: text, mode: z.enum(["invalid", "busy"]) });
  const network = z.strictObject({
    localAssetRequests: z.number().int().nonnegative(), syntheticApi: z.array(api).max(100),
    blockedExternal: z.array(z.strictObject({ method: text, origin: text, pathname: text })).max(100),
    unexpectedApi: z.array(api).max(100),
    failedLocal: z.array(z.strictObject({ pathname: text, failure: text.optional() })).max(100),
    unexpectedMutation: z.array(api).max(100),
  });
  const hashes = z.strictObject(Object.fromEntries(sourceFiles.map(file => [file, z.string().regex(/^[a-f0-9]{64}$/)])));
  return z.strictObject({
    sourceSha: z.string().regex(/^[a-f0-9]{40}$/), sourceHashes: hashes,
    base: text.url(), fixtures: text, viewportPolicy: text,
    states: z.array(state).length(18),
    issues: z.array(z.strictObject({ width: number, network, consoleMessages: z.array(z.strictObject({ type: z.enum(["error", "warning"]), text })).max(100), pageErrors: z.array(text).max(100) })).length(3),
    finalSha: z.string().regex(/^[a-f0-9]{40}$/), sourceHashesUnchanged: z.boolean(),
  }).superRefine((receipt, context) => {
    const expected = viewports.flatMap(spec => states.map(name => `${name}:${spec.width}:${spec.height}`));
    const actual = receipt.states.map(value => `${value.state}:${value.width}:${value.height}`);
    if (JSON.stringify(actual) !== JSON.stringify(expected)) context.addIssue({ code: "custom", message: "Missing, reordered or duplicate state/viewport" });
    if (JSON.stringify(receipt.issues.map(value => value.width)) !== JSON.stringify(viewports.map(value => value.width))) context.addIssue({ code: "custom", message: "Viewport network order mismatch" });
    for (const value of receipt.states) {
      if (value.viewport.width !== value.width || value.viewport.height !== value.height) context.addIssue({ code: "custom", message: "Measured viewport mismatch" });
      const keys = ["full", "panel", ...(value.state === "methods" ? ["initialViewport"] : []), ...(value.state === "password" ? ["keyboardFocus"] : [])];
      if (JSON.stringify(Object.keys(value.paths).sort()) !== JSON.stringify(keys.sort()) || (value.state === "password") !== Boolean(value.focusPath)) context.addIssue({ code: "custom", message: "Capture/focus paths mismatch" });
    }
  });
}
