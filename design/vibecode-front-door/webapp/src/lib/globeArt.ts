// The landing globe is the product's own art (public/brand/landing/globe.svg):
// one drawing holding the dotted earth, two orbit lines, six company logos and
// the card each logo sits on. This module loads it once, checks it, and takes
// it apart, so the page can draw the pieces itself: the earth and the orbits
// as two layers that drift, and each card as a real link a person can press.
//
// The card positions are read from the drawing, never retyped here, so a new
// version of the art needs no change to this file.

export interface GlobeBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface GlobeCardArt extends GlobeBox {
  /** The company the card is for, as the drawing names its logo ("stripe"). */
  slug: string;
  /** Where the logo sits, in the same units as the card. */
  logo: GlobeBox;
}

export interface GlobeArt {
  /** The drawing's own size; every position is a share of these. */
  width: number;
  height: number;
  /** Ready-to-draw markup for each layer. */
  earth: string;
  orbits: string;
  /** The logo symbols the cards point at (`#sw-logo-<slug>`). */
  symbols: string;
  cards: GlobeCardArt[];
}

/** A length on the art as a share of a larger one, for placing things over it at any size. */
export function share(part: number, whole: number): string {
  return `${((part / whole) * 100).toFixed(3)}%`;
}

const SOURCE = "/brand/landing/globe.svg";
const LOGO_PREFIX = "#sw-logo-";

/** Nothing in a picture should run, load or link anywhere. */
const NOT_ALLOWED = "script, foreignObject, iframe, object, embed, image, a, style, audio, video, animate, animateMotion, animateTransform, set";

function isPlainDrawing(root: Element): boolean {
  if (root.querySelector(NOT_ALLOWED)) return false;
  for (const element of [root, ...Array.from(root.querySelectorAll("*"))]) {
    for (const attribute of Array.from(element.attributes)) {
      const name = attribute.name.toLowerCase();
      const value = attribute.value.trim().toLowerCase();
      if (name.startsWith("on")) return false;
      // A reference may only point inside the drawing itself.
      if ((name === "href" || name.endsWith(":href")) && !value.startsWith("#")) return false;
      if (value.includes("javascript:") || /url\(\s*['"]?(?!#)/.test(value)) return false;
    }
  }
  return true;
}

function box(element: Element | null): GlobeBox | null {
  if (!element) return null;
  const read = (name: string) => Number(element.getAttribute(name));
  const value = { x: read("x"), y: read("y"), width: read("width"), height: read("height") };
  const usable = Number.isFinite(value.x) && Number.isFinite(value.y) && value.width > 0 && value.height > 0;
  return usable ? value : null;
}

/** One part of the drawing as its own picture, keeping the drawing's frame so it lines up with the rest. */
function layer(root: Element, part: Element): string {
  const frame = root.cloneNode(false) as Element;
  frame.removeAttribute("class");
  frame.setAttribute("focusable", "false");
  frame.appendChild(part.cloneNode(true));
  return new XMLSerializer().serializeToString(frame);
}

function takeApart(markup: string): GlobeArt | null {
  const parsed = new DOMParser().parseFromString(markup, "image/svg+xml");
  const root = parsed.documentElement;
  if (root.nodeName !== "svg" || parsed.querySelector("parsererror") || !isPlainDrawing(root)) return null;

  const [minX = 0, minY = 0, width = 0, height = 0] = (root.getAttribute("viewBox") ?? "").split(/[\s,]+/).map(Number);
  const earth = root.querySelector(".sw-earth");
  const orbits = root.querySelector(".sw-orbits");
  if (!(width > 0 && height > 0) || !earth || !orbits) return null;

  const serializer = new XMLSerializer();
  const symbols = Array.from(root.querySelectorAll(":scope > defs > symbol"))
    .map((symbol) => serializer.serializeToString(symbol))
    .join("");

  const cards: GlobeCardArt[] = [];
  for (const label of Array.from(root.querySelectorAll(".sw-orbit-label"))) {
    const use = label.querySelector("use");
    const href = use?.getAttribute("href") ?? "";
    const card = box(label.querySelector("rect"));
    const logo = box(use);
    if (!href.startsWith(LOGO_PREFIX) || !card || !logo) continue;
    cards.push({
      slug: href.slice(LOGO_PREFIX.length),
      x: card.x - minX,
      y: card.y - minY,
      width: card.width,
      height: card.height,
      logo: { ...logo, x: logo.x - minX, y: logo.y - minY },
    });
  }

  return { width, height, earth: layer(root, earth), orbits: layer(root, orbits), symbols, cards };
}

let loading: Promise<GlobeArt | null> | null = null;

/** The globe, taken apart. Loaded once per visit; null when it could not be loaded or did not pass the check. */
export function loadGlobeArt(): Promise<GlobeArt | null> {
  loading ??= fetch(SOURCE)
    .then((response) => (response.ok ? response.text() : ""))
    .then((markup) => (markup ? takeApart(markup) : null))
    .catch(() => null)
    .then((art) => {
      // A failed load is tried again the next time the page asks.
      if (!art) loading = null;
      return art;
    });
  return loading;
}
