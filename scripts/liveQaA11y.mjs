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

export async function keyboardStep(page, { selector, activate, maxTabs = 120, direction = "Tab" } = {}) {
  const activation = activate === " " ? "Space" : activate;
  const keys = new Set(["Enter", "Space", "Escape", "Tab", "Shift+Tab"]);
  if (typeof selector !== "string" || !selector.trim() || !Number.isSafeInteger(maxTabs) || maxTabs < 1 || maxTabs > 10000 || !["Tab", "Shift+Tab"].includes(direction) || activation !== undefined && !keys.has(activation)) {
    throw new Error("a11y keyboard: invalid selector, traversal limit or key");
  }
  const target = page.locator(selector);
  for (let tabs = 1; tabs <= maxTabs; tabs++) {
    await page.keyboard.press(direction);
    const reason = focusProblem(await page.evaluate(focusSnapshot));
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
          const reason = focusProblem(await page.evaluate(focusSnapshot));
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

export async function primaryNameProblems(page) {
  const controls = page.locator("[data-g-primary]");
  const problems = [];
  for (let index = 0, count = await controls.count(); index < count; index++) {
    const control = controls.nth(index);
    if (!await control.isVisible()) continue;
    const { text, role } = await control.evaluate(element => {
      const hidden = node => {
        for (let current = node; current && current !== element; current = current.parentElement) {
          const style = getComputedStyle(current);
          const rect = current.getBoundingClientRect();
          if (current.getAttribute("aria-hidden") === "true" || current.matches("svg, [hidden], .sr-only, .not-sr-only[hidden]") || style.display === "none" || style.visibility !== "visible" || Number(style.opacity) === 0 || style.clip !== "auto" && style.clip !== "none" || style.clipPath !== "none" || rect.width === 0 || rect.height === 0) return true;
        }
        return false;
      };
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      const words = [];
      while (walker.nextNode()) if (!hidden(walker.currentNode.parentElement)) words.push(walker.currentNode.textContent);
      const text = element instanceof HTMLInputElement ? element.value : words.join("");
      const explicitRole = element.getAttribute("role")?.split(/\s+/)[0];
      return { text: text.replace(/\s+/g, " ").trim(), role: explicitRole ?? (element.matches("a[href]") ? "link" : element.matches('button, input[type="submit"], input[type="button"], input[type="reset"]') ? "button" : null) };
    });
    const selector = `[data-g-primary] >> nth=${index}`;
    // An open modal hides the page behind it from assistive tech (aria-hidden), but the control keeps its own
    // name: includeHidden still compares that name with the visible text instead of reporting no name at all.
    if (!text || !role || !await control.and(page.getByRole(role, { name: text, exact: true, includeHidden: true })).count()) problems.push(`${selector}: primary accessible name differs from visible action text`);
  }
  return problems;
}
