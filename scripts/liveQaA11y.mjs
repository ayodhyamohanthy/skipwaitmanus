export const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"];

const IMPACTS = new Set(["minor", "moderate", "serious", "critical"]);
const invalidScan = () => new Error("a11y scan: invalid scan structure or severity");

// Evidence retains selector structure, never attribute values or quoted text.
function safeSelector(selector) {
  if (typeof selector !== "string" || !selector.trim()) throw invalidScan();
  const scrubbed = selector.replace(/\[\s*([-\w:]+)(?:[^\]"']|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')*\]/g, (_attribute, name) => `[${name}]`);
  if (/[\[\]]/.test(scrubbed.replace(/\[[-\w:]+\]/g, ""))) throw invalidScan();
  return scrubbed
    .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '"redacted"')
    .replace(/[^\s\[\]()>,]+@[^\s\[\]()>,]+/g, "redacted")
    .replace(/[#.][\w-]{24,}/g, "[id]")
    .replace(/\\(?:[0-9a-f]{1,6}\s?|.)/gi, "_")
    .replace(/[\u0000-\u001f\u007f]/g, " ");
}

function safeRoute(route) {
  if (typeof route !== "string" || !route.startsWith("/") || route.startsWith("//") || /[\\\u0000-\u001f\u007f]/.test(route)) throw invalidScan();
  const pathname = new URL(route, "https://skipwait.me").pathname;
  return pathname.split("/").map(segment => {
    let decoded;
    try { decoded = decodeURIComponent(segment); } catch { throw invalidScan(); }
    return /[@?&#=\s]|[\w-]{24,}/.test(decoded) ? ":redacted" : segment;
  }).join("/");
}

/** The phone's bottom navigation (client/src/components/goal/GoalShell.tsx), pinned to the bottom of the screen. */
export const BOTTOM_BAR = "[data-goal-bottom-bar]";

// Runs in the page. Scrolls the window only (no focus, click, style change or synthetic event) so the target sits
// in the space above the bottom bar, as a person scrolling to it would, and says whether the page let it get clear.
function scrollClearOfBar({ target, related, bar }) {
  const element = document.querySelector(target);
  const nav = document.querySelector(bar);
  const inBar = selector => { const other = document.querySelector(selector); return Boolean(other && nav?.contains(other)); };
  if (!element || !nav || nav.contains(element) || !related.length || !related.every(inBar)) return { barOnly: false };
  const scrollY = window.scrollY;
  const rect = element.getBoundingClientRect();
  window.scrollTo({ top: scrollY + rect.top + rect.height / 2 - nav.getBoundingClientRect().top / 2, behavior: "instant" });
  const after = element.getBoundingClientRect();
  return { barOnly: true, clear: after.top >= 0 && after.bottom <= nav.getBoundingClientRect().top, scrollY };
}

function restoreScroll(scrollY) {
  window.scrollTo({ top: scrollY, behavior: "instant" });
  return null;
}

const oneSelector = target => Array.isArray(target) && target.length === 1 && typeof target[0] === "string" ? target[0] : null;
const labelOf = selector => { try { return safeSelector(selector); } catch { return "[target]"; } };

// axe's target-size check names the elements obscuring a target as its related nodes; crowding neighbours belong to
// target-offset, and a target that is simply too small has none.
function obscuringSelectors(node) {
  const checks = ["any", "all", "none"].flatMap(kind => Array.isArray(node?.[kind]) ? node[kind] : []);
  return checks.filter(check => check?.id === "target-size")
    .flatMap(check => Array.isArray(check.relatedNodes) ? check.relatedNodes.map(related => oneSelector(related?.target)) : []);
}

async function remeasure(page, target, related, Builder) {
  let measured;
  try { measured = await page.evaluate(scrollClearOfBar, { target, related, bar: BOTTOM_BAR }); } catch { return "could not be re-measured clear of the phone bottom bar"; }
  if (measured?.barOnly !== true) return null;
  try {
    if (measured.clear !== true) return "cannot be scrolled clear of the phone bottom bar";
    const report = await new Builder({ page }).withRules(["target-size"]).analyze();
    const key = JSON.stringify([target]);
    const fails = report.violations.some(violation => violation.id === "target-size" && violation.nodes.some(node => JSON.stringify(node.target) === key));
    return fails ? "still fails once scrolled clear of the phone bottom bar" : "clear";
  } catch { return "could not be re-measured clear of the phone bottom bar"; }
  finally { if (Number.isFinite(measured.scrollY)) await page.evaluate(restoreScroll, measured.scrollY).catch(() => {}); }
}

/**
 * QA-a11y-precision (#2014): axe counts the phone's bottom bar as covering a target that happens to sit at the fold,
 * yet a person scrolls. A target-size node whose only obscuring elements are in that bar is scrolled clear of it and
 * measured again; it is dropped only when axe then passes it. It stays when it still fails, when the page cannot
 * scroll it clear of the bar (missing bottom padding is a real defect) or when anything goes wrong. Every other node,
 * finding and rule is returned untouched, and the window scroll is put back after each measurement.
 */
export async function remeasureBottomBarTargets(page, violations, Builder) {
  const result = { violations: [], cleared: [], kept: [] };
  if (!Array.isArray(violations)) return { ...result, violations };
  for (const violation of violations) {
    if (violation?.id !== "target-size" || !Array.isArray(violation.nodes)) { result.violations.push(violation); continue; }
    const nodes = [];
    for (const node of violation.nodes) {
      const target = oneSelector(node?.target);
      const related = obscuringSelectors(node);
      if (!target || !related.length || related.includes(null)) { nodes.push(node); continue; }
      const verdict = await remeasure(page, target, related, Builder);
      if (verdict === "clear") { result.cleared.push(labelOf(target)); continue; }
      nodes.push(node);
      if (verdict) result.kept.push(`${labelOf(target)}: ${verdict}`);
    }
    if (nodes.length === violation.nodes.length) result.violations.push(violation);
    else if (nodes.length) result.violations.push({ ...violation, nodes });
  }
  return result;
}

export function summarizeScan({ route, width, violations } = {}) {
  const pathname = safeRoute(route);
  if (!Number.isSafeInteger(width) || width <= 0 || !Array.isArray(violations)) throw invalidScan();
  const result = { fails: [], findings: [], violations: [] };
  for (const violation of violations) {
    if (!violation || typeof violation.id !== "string" || !/^[a-z][a-z0-9-]*$/.test(violation.id) || !IMPACTS.has(violation.impact) || !Array.isArray(violation.nodes) || !violation.nodes.length) throw invalidScan();
    const selectors = [];
    const collect = target => {
      if (!Array.isArray(target) || !target.length) throw invalidScan();
      for (const part of target) {
        if (Array.isArray(part)) collect(part);
        else selectors.push(safeSelector(part));
      }
    };
    for (const node of violation.nodes) {
      if (!node || typeof node !== "object") throw invalidScan();
      collect(node.target);
    }
    const projected = { rule: violation.id, impact: violation.impact, selectors: [...new Set(selectors)] };
    result.violations.push(projected);
    const line = `${pathname} | ${width}px | ${projected.rule} (${projected.impact}) | ${projected.selectors.join(" → ")}`;
    result[projected.impact === "serious" || projected.impact === "critical" ? "fails" : "findings"].push(line);
  }
  return result;
}

// Runs in the page. Read-only: no focus(), click(), style changes or synthetic events.
function focusSnapshot() {
  let active = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  const parentOf = element => element.parentElement ?? element.getRootNode().host ?? null;
  const ancestors = element => {
    const elements = [];
    for (let current = element; current; current = parentOf(current)) elements.push(current);
    return elements;
  };
  const inViewport = element => {
    const rect = element.getBoundingClientRect();
    let left = Math.max(rect.left, 0), top = Math.max(rect.top, 0);
    let right = Math.min(rect.right, innerWidth), bottom = Math.min(rect.bottom, innerHeight);
    for (const ancestor of ancestors(element)) {
      const style = getComputedStyle(ancestor);
      if (style.display === "none" || style.visibility !== "visible" || Number(style.opacity) === 0 || style.contentVisibility === "hidden") return false;
      // The native sr-only file input is assessed through its visible label below.
      if (style.clip !== "auto" && style.clip !== "none" || style.clipPath !== "none") return false;
      if (ancestor !== element) {
        const bounds = ancestor.getBoundingClientRect();
        if (/hidden|clip|scroll|auto/.test(style.overflowX)) { left = Math.max(left, bounds.left); right = Math.min(right, bounds.right); }
        if (/hidden|clip|scroll|auto/.test(style.overflowY)) { top = Math.max(top, bounds.top); bottom = Math.min(bottom, bounds.bottom); }
      }
    }
    return right > left && bottom > top;
  };
  const hasColor = color => color !== "transparent" && !/\/\s*0(?:\.0+)?%?\s*\)$/.test(color) && !/^rgba\([^,]+,[^,]+,[^,]+,\s*0(?:\.0+)?\s*\)$/.test(color);
  const hasInk = element => {
    if (!inViewport(element)) return false;
    const style = getComputedStyle(element);
    if (style.outlineStyle !== "none" && style.outlineStyle !== "hidden" && parseFloat(style.outlineWidth) > 0 && hasColor(style.outlineColor)) return true;
    // Split layers, not the commas inside rgb()/color(). Offset shadows aren't rings.
    return style.boxShadow.split(/,(?![^()]*\))/).some(shadow => {
      const color = shadow.match(/(?:rgba?|hsla?|color)\([^)]*\)/)?.[0];
      const lengths = shadow.replace(/(?:rgba?|hsla?|color)\([^)]*\)/g, "").match(/-?\d*\.?\d+px/g)?.map(parseFloat) ?? [];
      return color && hasColor(color) && lengths.length >= 3 && lengths[0] === 0 && lengths[1] === 0 && (lengths[2] > 0 || (lengths[3] ?? 0) > 0);
    });
  };
  const focused = active && active !== document.body && active !== document.documentElement;
  const chain = focused ? ancestors(active) : [];
  const labels = active?.labels ? Array.from(active.labels) : [];
  const proxies = [...chain, ...labels];
  const ink = proxies.find(element => (element.matches(":focus-within") || labels.includes(element)) && hasInk(element));
  // Nonmodal cookie notices and docked drawers do not trap focus; only a modal owns the tab order.
  const dialogs = Array.from(document.querySelectorAll('dialog:modal, [aria-modal="true"]'))
    .filter(element => element.getAttribute("data-state") !== "closed" && element.getAttribute("aria-hidden") !== "true" && inViewport(element));
  // Portalled nested dialogs need not be DOM descendants of the previous modal.
  const stacking = element => Math.max(0, ...ancestors(element).map(ancestor => parseInt(getComputedStyle(ancestor).zIndex, 10) || 0));
  const dialog = dialogs.sort((a, b) => stacking(a) - stacking(b)).at(-1);
  return {
    selector: active?.tagName.toLowerCase() ?? "body",
    visible: Boolean(focused && (inViewport(active) || labels.some(label => inViewport(label) && hasInk(label)))),
    focusVisible: Boolean(ink),
    insideDialog: !dialog || chain.some(element => dialog === element || dialog.contains(element)),
  };
}

function focusProblem(state) {
  if (!state || typeof state.selector !== "string" || typeof state.visible !== "boolean" || typeof state.focusVisible !== "boolean" || typeof state.insideDialog !== "boolean") return "invalid focus snapshot";
  if (!state.insideDialog) return "focus escaped an open dialog or sheet";
  if (!state.visible) return "focus is not visible in the viewport";
  if (!state.focusVisible) return "focus indicator is missing";
  return null;
}

// Issue #3729: reduced motion sets transition-duration: .01ms on every element, which activates the initial
// transition-property: all; the focus ring's box-shadow is still transparent on the first frame after Tab.
// Wait for the focused element's finite animations to finish before measuring the focus snapshot.
async function settleFocusAnimations(page) {
  await page.evaluate(() => {
    const finite = document.getAnimations().filter(animation => {
      const end = animation.effect?.getComputedTiming().endTime;
      return typeof end === "number" && Number.isFinite(end) && animation.playState !== "finished";
    });
    if (!finite.length) return true;
    return Promise.race([
      Promise.all(finite.map(animation => animation.finished.then(() => true, () => true))).then(() => true),
      new Promise(resolve => setTimeout(() => resolve(false), 250)),
    ]);
  }).catch(() => {});
}

// Issue #5455: the goal shell sets `html { scroll-behavior: smooth }`, so a Tab to a control below the fold starts
// an animated scroll that is still in flight when the snapshot is read. At 320 px the referrer conversation's
// "Pass privately" sits below the fold while "Accept & connect" is focused, so the focused control was measured
// off-screen mid-scroll and reported as "focus is not visible in the viewport". Read the focus snapshot until the
// focused control is visibly in the viewport or the short bound runs out (read-only: no scroll, focus or click); a
// focus that never scrolls into view still fails with the same reason after the bound.
export async function focusSnapshotWhenVisible(page, { timeout = 800, interval = 60 } = {}) {
  if (!Number.isSafeInteger(timeout) || timeout < 0 || timeout > 5_000 || !Number.isSafeInteger(interval) || interval < 1) throw new Error("a11y focus wait: invalid timeout");
  const started = Date.now();
  let state = await page.evaluate(focusSnapshot);
  while (state?.visible === false && state?.insideDialog !== false && Date.now() - started < timeout) {
    await new Promise(resolve => setTimeout(resolve, interval));
    state = await page.evaluate(focusSnapshot);
  }
  return state;
}

// Issue #5455: a keyboard step can end while `html { scroll-behavior: smooth }` is still scrolling the page to
// the focused control. axe then reads a moving layout — an element sliding under the sticky header's account
// button is reported as `target-size` ("partially obscured") when it is fully clear at rest. Read the window
// scroll offsets until two reads a moment apart agree (bounded, read-only); a page that reports no numbers is
// not waited on.
export async function settleScroll(page, { timeout = 1000, interval = 50 } = {}) {
  if (!Number.isSafeInteger(timeout) || timeout < 0 || timeout > 5_000 || !Number.isSafeInteger(interval) || interval < 1) throw new Error("a11y scroll settle: invalid timeout");
  const read = async () => {
    const value = await page.evaluate(() => ({ x: window.scrollX, y: window.scrollY }));
    return value && typeof value.x === "number" && typeof value.y === "number" ? `${value.x},${value.y}` : null;
  };
  let last = await read();
  if (last === null) return false;
  const started = Date.now();
  while (Date.now() - started < timeout) {
    await new Promise(resolve => setTimeout(resolve, interval));
    const now = await read();
    if (now === null) return false;
    if (now === last) return true;
    last = now;
  }
  return false;
}

export async function keyboardStep(page, { selector, activate, maxTabs = 120, direction = "Tab" } = {}) {
  const activation = activate === " " ? "Space" : activate;
  const keys = new Set(["Enter", "Space", "Escape", "Tab", "Shift+Tab"]);
  if (typeof selector !== "string" || !selector.trim() || !Number.isSafeInteger(maxTabs) || maxTabs < 1 || maxTabs > 10000 || !["Tab", "Shift+Tab"].includes(direction) || activation !== undefined && !keys.has(activation)) {
    throw new Error("a11y keyboard: invalid selector, traversal limit or key");
  }
  const target = page.locator(selector);
  for (let tabs = 1; tabs <= maxTabs; tabs++) {
    await page.keyboard.press(direction);
    await settleFocusAnimations(page);
    const reason = focusProblem(await focusSnapshotWhenVisible(page));
    if (reason) return { ok: false, reason, tabs };
    const count = await target.count();
    if (count > 1) return { ok: false, reason: "target selector is ambiguous", tabs };
    if (count === 1 && await target.evaluate(element => {
      let active = document.activeElement;
      while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
      for (let current = active; current; current = current.parentElement ?? current.getRootNode().host) {
        if (element === current || element.contains(current)) return true;
      }
      return false;
    })) {
      if (activation !== undefined) {
        await page.keyboard.press(activation);
        if (activation === "Tab" || activation === "Shift+Tab") {
          await settleFocusAnimations(page);
          const reason = focusProblem(await focusSnapshotWhenVisible(page));
          if (reason) return { ok: false, reason, tabs: tabs + 1 };
        }
      }
      return { ok: true, reason: null, tabs: tabs + (activation === "Tab" || activation === "Shift+Tab" ? 1 : 0) };
    }
  }
  return { ok: false, reason: "target not reached within tab limit", tabs: maxTabs };
}

// Runs in the page. Read-only: waits for the element's finite entrance animations (a sliding drawer or sheet)
// to end on their own, never finishing, cancelling or restyling them. Bounded, so a stalled one cannot hang a run.
export async function settleAnimations(locator, { timeout = 3000 } = {}) {
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 30_000) throw new Error("a11y settle: invalid timeout");
  return locator.evaluate((element, limit) => {
    const finite = element.getAnimations({ subtree: true }).filter(animation => {
      const end = animation.effect?.getComputedTiming().endTime;
      return typeof end === "number" && Number.isFinite(end) && animation.playState !== "finished";
    });
    if (!finite.length) return true;
    const done = Promise.all(finite.map(animation => animation.finished.then(() => true, () => true))).then(() => true);
    return Promise.race([done, new Promise(resolve => setTimeout(() => resolve(false), limit))]);
  }, timeout);
}

/**
 * Whether a primary's accessible name is its visible words. Playwright's includeHidden also reads aria-hidden
 * descendants (a decorative arrow) into the name, which a screen reader never hears (#2064), so a control in the
 * accessibility tree is compared by its plain name. Only a control an open modal hid from the tree (aria-hidden on
 * the page behind a sheet, BUG-1948) needs includeHidden, and then its name may carry those on-screen decorations.
 */
async function nameMatches(page, control, role, text, shownText) {
  const named = async options => await control.and(page.getByRole(role, { ...options, exact: true })).count() > 0;
  if (await control.and(page.getByRole(role, {})).count() > 0) return named({ name: text });
  return await named({ name: text, includeHidden: true }) || shownText !== text && await named({ name: shownText, includeHidden: true });
}

/**
 * Whether a primary with no visible words (an icon-only arrow) still has a non-empty accessible name, from an
 * aria-label or screen-reader text. Uses the same role query and hidden-tree fallback as nameMatches; a nameless
 * control is still reported by the caller.
 */
async function hasAccessibleName(page, control, role) {
  const named = async options => await control.and(page.getByRole(role, options)).count() > 0;
  if (await control.and(page.getByRole(role, {})).count() > 0) return named({ name: /\S/ });
  return await named({ name: /\S/, includeHidden: true });
}

export async function primaryNameProblems(page) {
  const controls = page.locator("[data-g-primary]");
  const problems = [];
  for (let index = 0, count = await controls.count(); index < count; index++) {
    const control = controls.nth(index);
    if (!await control.isVisible()) continue;
    const { text, shownText, role } = await control.evaluate(element => {
      // ariaToo: an aria-hidden part (a decorative arrow) is on screen but outside the name a screen reader hears.
      const hidden = (node, ariaToo) => {
        for (let current = node; current && current !== element; current = current.parentElement) {
          const style = getComputedStyle(current);
          const rect = current.getBoundingClientRect();
          if (ariaToo && current.getAttribute("aria-hidden") === "true" || current.matches("svg, [hidden], .sr-only, .not-sr-only[hidden]") || style.display === "none" || style.visibility !== "visible" || Number(style.opacity) === 0 || style.clip !== "auto" && style.clip !== "none" || style.clipPath !== "none" || rect.width === 0 || rect.height === 0) return true;
        }
        return false;
      };
      const read = ariaToo => {
        if (element instanceof HTMLInputElement) return element.value.replace(/\s+/g, " ").trim();
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        const words = [];
        while (walker.nextNode()) if (!hidden(walker.currentNode.parentElement, ariaToo)) words.push(walker.currentNode.textContent);
        return words.join("").replace(/\s+/g, " ").trim();
      };
      const explicitRole = element.getAttribute("role")?.split(/\s+/)[0];
      return { text: read(true), shownText: read(false), role: explicitRole ?? (element.matches("a[href]") ? "link" : element.matches('button, input[type="submit"], input[type="button"], input[type="reset"]') ? "button" : null) };
    });
    const selector = `[data-g-primary] >> nth=${index}`;
    if (!role) { problems.push(`${selector}: primary accessible name differs from visible action text`); continue; }
    // An icon-only primary has no visible words to compare: accept a non-empty accessible name, flag a nameless one.
    if (!text) {
      if (!await hasAccessibleName(page, control, role)) problems.push(`${selector}: primary accessible name differs from visible action text`);
      continue;
    }
    if (!await nameMatches(page, control, role, text, shownText)) problems.push(`${selector}: primary accessible name differs from visible action text`);
  }
  return problems;
}
