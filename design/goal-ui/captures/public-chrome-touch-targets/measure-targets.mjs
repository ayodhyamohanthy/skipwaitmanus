// Runs inside locator.evaluate after scrolling the target into view. Keep this
// function self-contained: Playwright does not serialize module-scope helpers.
export function measureHitArea(element) {
  const doc = element.ownerDocument;
  const view = doc.defaultView;
  if (!view) throw new Error("A live document is required for hit-area measurements.");
  const smallText = value => (value ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
  // Strip query strings/fragments: evidence must not retain tokens or personal URLs.
  const href = node => node.getAttribute("href")?.split(/[?#]/)[0].slice(0, 160) ?? null;
  const describe = node => ({
    tag: node.tagName.toLowerCase(), role: node.getAttribute("role"),
    href: href(node), text: smallText(node.textContent),
  });
  const box = (left, top, width, height) => ({
    x: left, y: top, left, top, right: left + width, bottom: top + height, width, height,
  });
  const rect = element.getBoundingClientRect();
  const actualRect = box(rect.left, rect.top, rect.width, rect.height);
  const parts = [...element.getClientRects()];
  const fragments = parts.length;
  const style = view.getComputedStyle(element);
  // Absolutely positioned .g-hit uses the padding box. In particular, a button's
  // two 1px borders are NOT part of the 100%-wide, 44px-high rectangle.
  const borderX = parseFloat(style.borderLeftWidth), borderY = parseFloat(style.borderTopWidth);
  const innerWidth = rect.width - borderX - parseFloat(style.borderRightWidth);
  const innerHeight = rect.height - borderY - parseFloat(style.borderBottomWidth);
  const after = view.getComputedStyle(element, "::after");
  const pseudoWidth = Number.parseFloat(after.width);
  const pseudoHeight = Number.parseFloat(after.height);
  const pseudoPresent = !["", "none", "normal"].includes(after.content) && after.display !== "none";
  const matrix = after.transform.startsWith("matrix(")
    ? after.transform.slice(7, -1).split(",").map(Number) : [];
  const centeredOffset = (value, size) => value === "50%"
    || (value.endsWith("px") && Math.abs(Number.parseFloat(value) - size / 2) < 0.02);
  const centeredAfter = fragments === 1 && pseudoPresent && after.position === "absolute"
    && style.position === "relative" && after.pointerEvents !== "none"
    && centeredOffset(after.left, innerWidth) && centeredOffset(after.top, innerHeight)
    && Number.isFinite(pseudoWidth) && Number.isFinite(pseudoHeight)
    && pseudoWidth > 0 && pseudoHeight > 0 && matrix.length === 6
    && matrix.slice(0, 4).every((value, index) => value === [1, 0, 0, 1][index])
    && Math.abs(matrix[4] + pseudoWidth / 2) < 0.5
    && Math.abs(matrix[5] + pseudoHeight / 2) < 0.5;
  // Use one rectangle, never the bounding union of two crossing rectangles or
  // wrapped lines. For a fragmented inline, report the first piece and fail.
  const part = parts[0] ?? rect;
  const hitRect = centeredAfter
    ? box(rect.left + borderX + (innerWidth - pseudoWidth) / 2,
      rect.top + borderY + (innerHeight - pseudoHeight) / 2, pseudoWidth, pseudoHeight)
    : box(part.left, part.top, part.width, part.height);
  const { width, height } = hitRect;
  const viewport = { width: doc.documentElement.clientWidth, height: view.innerHeight };
  let clipped = hitRect.left < 0 || hitRect.top < 0
    || hitRect.right > viewport.width || hitRect.bottom > viewport.height;
  // Rectangular overflow clipping only; hit tests also expose masks/overlays.
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const style = view.getComputedStyle(parent);
    const bounds = parent.getBoundingClientRect();
    const left = bounds.left + parent.clientLeft, top = bounds.top + parent.clientTop;
    if (style.overflowX !== "visible" && (hitRect.left < left || hitRect.right > left + parent.clientWidth)) clipped = true;
    if (style.overflowY !== "visible" && (hitRect.top < top || hitRect.bottom > top + parent.clientHeight)) clipped = true;
  }
  const controls = "a[href],button,summary,input,select,textarea,[role=button]";
  const ownControl = element.closest(controls) ?? element;
  // A topmost target can steal a neighbour's taps and still pass elementFromPoint.
  // Check intersections with other controls, including ones under the pseudo.
  const overlaps = [...doc.querySelectorAll(controls)].filter(other => {
    if (other === ownControl || !other.checkVisibility()) return false;
    return [...other.getClientRects()].some(r => r.width && r.height && r.left < hitRect.right
      && r.right > hitRect.left && r.top < hitRect.bottom && r.bottom > hitRect.top);
  }).map(describe);
  const samples = [0, 0.5, 1].flatMap((fy, row) => [0, 0.5, 1].map((fx, column) => {
    const x = hitRect.left + Math.min(0.5, width / 2) + fx * Math.max(0, width - 1);
    const y = hitRect.top + Math.min(0.5, height / 2) + fy * Math.max(0, height - 1);
    const inViewport = x >= 0 && x < viewport.width && y >= 0 && y < viewport.height;
    const hit = inViewport ? doc.elementFromPoint(x, y) : null;
    const hitControl = hit?.closest(controls) ?? null;
    const hitsTarget = Boolean(hit && (element.contains(hit) || hitControl === ownControl));
    return {
      point: `${["top", "middle", "bottom"][row]}-${["left", "center", "right"][column]}`,
      x, y, inViewport, tested: inViewport, hitsTarget,
      overlapOtherControl: Boolean(hitControl && hitControl !== ownControl),
      occludedBy: hit && !hitsTarget ? describe(hitControl ?? hit) : null,
    };
  }));
  // Test every CSS pixel centre of the required square independently of the
  // estimated rectangle. This catches missing rows at the bottom of the page.
  const phone = viewport.width < 641;
  let misses = 0, neighborHits = 0;
  if (phone) {
    const left = rect.left + rect.width / 2 - 22, top = rect.top + rect.height / 2 - 22;
    for (let y = 0.5; y < 44; y++) for (let x = 0.5; x < 44; x++) {
      const hit = doc.elementFromPoint(left + x, top + y);
      if (element.contains(hit)) continue;
      misses++;
      if (hit?.closest(controls)) neighborHits++;
    }
  }
  const overlapOtherControl = overlaps.length > 0 || neighborHits > 0 || samples.some(s => s.overlapOtherControl);
  const documentBox = r => [r.left + view.scrollX, r.top + view.scrollY, r.width, r.height];
  const range = doc.createRange();
  range.selectNodeContents(element);
  return {
    ...describe(element), label: smallText(element.getAttribute("aria-label") || element.textContent || element.getAttribute("title")),
    actualRect, width: rect.width, height: rect.height, hitRect, fragments,
    geometry: { boxes: parts.map(documentBox), hit: documentBox(hitRect), text: [...range.getClientRects()].map(documentBox) },
    center44: phone ? { tested: 44 * 44, misses, neighborHits } : null,
    pseudo: { present: pseudoPresent, centeredAfter, width: after.width, height: after.height,
      left: after.left, top: after.top, transform: after.transform },
    min44boolean: width >= 44 && height >= 44 && fragments === 1 && !clipped && !overlapOtherControl && !misses
      && samples.every(sample => sample.inViewport && sample.hitsTarget),
    viewport, horizontalOverflow: Math.max(doc.documentElement.scrollWidth, doc.body?.scrollWidth ?? 0) > viewport.width,
    clipped, overlapOtherControl, overlaps,
    occludedBy: samples.flatMap(sample => sample.occludedBy ? [sample.occludedBy] : []), samples,
  };
}
