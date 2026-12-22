// Follow the official browser skill; the caller scrolls one target into view first.
// Example after loading this function body: await locator.evaluate(measureHitArea).
// Geometry assumes an unscaled, centered, absolutely positioned ::after (.g-hit).
// Its union with the DOMRect is an estimate, not proof of a contiguous hit area.
// Nine interior hit tests check that estimate; multiline targets never auto-pass.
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
  const after = view.getComputedStyle(element, "::after");
  const pseudoWidth = Number.parseFloat(after.width);
  const pseudoHeight = Number.parseFloat(after.height);
  const pseudoPresent = !["", "none", "normal"].includes(after.content) && after.display !== "none";
  const matrix = after.transform.startsWith("matrix(")
    ? after.transform.slice(7, -1).split(",").map(Number) : [];
  const centeredOffset = (value, size) => value === "50%"
    || (value.endsWith("px") && Math.abs(Number.parseFloat(value) - size / 2) <= 1);
  const centeredAfter = pseudoPresent && after.position === "absolute"
    && centeredOffset(after.left, rect.width) && centeredOffset(after.top, rect.height)
    && Number.isFinite(pseudoWidth) && Number.isFinite(pseudoHeight)
    && pseudoWidth > 0 && pseudoHeight > 0 && matrix.length === 6
    && matrix.slice(0, 4).every((value, index) => value === [1, 0, 0, 1][index])
    && Math.abs(matrix[4] + pseudoWidth / 2) < 0.5
    && Math.abs(matrix[5] + pseudoHeight / 2) < 0.5;
  const width = centeredAfter ? Math.max(rect.width, pseudoWidth) : rect.width;
  const height = centeredAfter ? Math.max(rect.height, pseudoHeight) : rect.height;
  const hitRect = box(rect.left + (rect.width - width) / 2, rect.top + (rect.height - height) / 2, width, height);
  const fragments = element.getClientRects().length;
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
  const ownControl = element.closest("a,button,summary") ?? element;
  const samples = [0, 0.5, 1].flatMap((fy, row) => [0, 0.5, 1].map((fx, column) => {
    const x = hitRect.left + Math.min(0.5, width / 2) + fx * Math.max(0, width - 1);
    const y = hitRect.top + Math.min(0.5, height / 2) + fy * Math.max(0, height - 1);
    const inViewport = x >= 0 && x < viewport.width && y >= 0 && y < viewport.height;
    const hit = inViewport ? doc.elementFromPoint(x, y) : null;
    const hitControl = hit?.closest("a,button,summary") ?? null;
    const hitsTarget = Boolean(hit && (element.contains(hit) || hitControl === ownControl));
    return {
      point: `${["top", "middle", "bottom"][row]}-${["left", "center", "right"][column]}`,
      x, y, inViewport, tested: inViewport, hitsTarget,
      overlapOtherControl: Boolean(hitControl && hitControl !== ownControl),
      occludedBy: hit && !hitsTarget ? describe(hitControl ?? hit) : null,
    };
  }));
  return {
    ...describe(element), label: smallText(element.getAttribute("aria-label") || element.textContent || element.getAttribute("title")),
    actualRect, width: rect.width, height: rect.height, hitRect, fragments,
    pseudo: { present: pseudoPresent, centeredAfter, width: after.width, height: after.height,
      left: after.left, top: after.top, transform: after.transform },
    geometryAssumption: "Unscaled centered ::after; multiline union is unverified; nine sampled points are not exhaustive.",
    min44boolean: width >= 44 && height >= 44 && fragments === 1 && !clipped
      && samples.every(sample => sample.inViewport && sample.hitsTarget),
    viewport, horizontalOverflow: Math.max(doc.documentElement.scrollWidth, doc.body?.scrollWidth ?? 0) > viewport.width,
    clipped, overlapOtherControl: samples.some(sample => sample.overlapOtherControl),
    occludedBy: samples.flatMap(sample => sample.occludedBy ? [sample.occludedBy] : []), samples,
  };
}
