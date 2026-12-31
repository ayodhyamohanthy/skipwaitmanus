// PERF-explore-critical-css: the base element rules a first paint needs on any document this app serves - the
// universal reset, the :root tokens (with Tailwind v4's @property defaults folded in), html, body, a, the heading
// reset and the list reset. Lifted verbatim from the built stylesheet; shared/companySeoCriticalCss.ts and
// shared/exploreCriticalCss.ts each add the rules their own first paint needs on top.
//
// This file is one half of a copy, and scripts/check-company-critical-css.mjs is what keeps it honest: it compares
// every rule below, and every rule the two route modules add, against the stylesheet `pnpm build` produced.
export const CRITICAL_BASE_CSS = [
  ":root{--spacing:.25rem}",
  ":root{--font-ui:\"Instrument Sans\",sans-serif;--font-label:\"JetBrains Mono\",monospace}",
  ":root{--g-canvas:#fff;--g-surface:#fff;--g-surface-sunken:#fafafa;--g-surface-hover:#f4f4f5;--g-surface-selected:#f4f4f5;--g-scrim:#0a0a0a3d;--g-ink:#0a0a0a;--g-ink-2:#52525b;--g-ink-3:#6b6b73;--g-ink-inverse:#fff;--g-hairline:#ebebeb;--g-control-edge:#8a8a8a;--g-primary:#0a0a0a;--g-primary-hover:#262626;--g-primary-pressed:#404040;--g-on-primary:#fff;--g-on-primary-edge:#fff6;--g-warm-1:#fce9da;--g-warm-2:#f6cfdd;--g-warm-3:#e7d6f4;--g-mark-1:#c9c9c9;--g-mark-2:#8a8a8a;--g-mark-3:#0a0a0a;--g-trust:#1d4ed8;--g-emerald:#047857;--g-amber:#b45309;--g-crimson:#b91c1c;--g-dot:8px;--g-font-sans:\"Instrument Sans\",system-ui,sans-serif;--g-font-mono:\"JetBrains Mono\",ui-monospace,monospace;--g-shadow-popover:0 0 0 1px #00000014,0 1px 1px #00000005,0 4px 8px -4px #0000000a,0 16px 24px -8px #0000000f;--g-shadow-drawer:-1px 0 0 var(--g-hairline),-16px 0 32px -24px #00000029;--g-focus-ring:0 0 0 2px var(--g-surface),0 0 0 4px var(--g-ink);--g-dur-list:0s;--g-dur-hover:.1s;--g-dur-menu:.15s;--g-dur-drawer-in:.2s;--g-dur-drawer-out:.2s;--g-ease-out:cubic-bezier(0,0,.2,1);--g-ease-in:cubic-bezier(.4,0,1,1);--g-rail-w:104px;--g-rail-tile-w:88px;--g-rail-tile-h:56px;--g-topbar-h:56px;--g-bottombar-h:56px;--g-drawer-w:480px;--g-list-w:360px;--g-detail-max:680px;--g-asks-list-w:440px;--g-decision-bar-h:72px;--g-subheader-h-phone:48px;--g-control-h:40px;--g-control-h-phone:48px;--g-touch:44px}",
  "@media(prefers-reduced-motion:reduce){:root{--g-dur-hover:0s;--g-dur-menu:0s;--g-dur-drawer-in:0s;--g-dur-drawer-out:0s}}",
  "*,:before,:after,::backdrop{--tw-translate-x:0;--tw-translate-y:0;--tw-translate-z:0;--tw-rotate-x:initial;--tw-rotate-y:initial;--tw-rotate-z:initial;--tw-skew-x:initial;--tw-skew-y:initial;--tw-space-y-reverse:0;--tw-space-x-reverse:0;--tw-divide-y-reverse:0;--tw-border-style:solid;--tw-leading:initial;--tw-font-weight:initial;--tw-tracking:initial;--tw-ordinal:initial;--tw-slashed-zero:initial;--tw-numeric-figure:initial;--tw-numeric-spacing:initial;--tw-numeric-fraction:initial;--tw-shadow:0 0 #0000;--tw-shadow-color:initial;--tw-shadow-alpha:100%;--tw-inset-shadow:0 0 #0000;--tw-inset-shadow-color:initial;--tw-inset-shadow-alpha:100%;--tw-ring-color:initial;--tw-ring-shadow:0 0 #0000;--tw-inset-ring-color:initial;--tw-inset-ring-shadow:0 0 #0000;--tw-ring-inset:initial;--tw-ring-offset-width:0px;--tw-ring-offset-color:#fff;--tw-ring-offset-shadow:0 0 #0000;--tw-outline-style:solid;--tw-blur:initial;--tw-brightness:initial;--tw-contrast:initial;--tw-grayscale:initial;--tw-hue-rotate:initial;--tw-invert:initial;--tw-opacity:initial;--tw-saturate:initial;--tw-sepia:initial;--tw-drop-shadow:initial;--tw-drop-shadow-color:initial;--tw-drop-shadow-alpha:100%;--tw-drop-shadow-size:initial;--tw-duration:initial;--tw-ease:initial;--tw-content:\"\"}",
  "*,:after,:before,::backdrop{box-sizing:border-box;border:0 solid;margin:0;padding:0}",
  "html{scroll-behavior:smooth;background:var(--g-canvas)}",
  "body{background:var(--g-canvas);min-width:320px;color:var(--g-ink);font-family:var(--g-font-sans);letter-spacing:0;overscroll-behavior-y:contain;margin:0}",
  "a{color:inherit;-webkit-text-decoration:inherit;text-decoration:inherit}",
  "h1,h2,h3,h4,h5,h6{font-size:inherit;font-weight:inherit}",
  "h1,h2{font-family:var(--g-font-sans);font-weight:600}",
  "ol,ul,menu{list-style:none}",
  ".sw-skip-link{z-index:1000;background:var(--g-ink);color:var(--g-ink-inverse);font:600 14px/20px var(--g-font-sans);border-radius:0 0 6px;padding:12px 16px;text-decoration:none;position:fixed;top:0;left:0;transform:translateY(-120%)}",
  ".sw-skip-link:focus,.sw-skip-link:focus-visible{outline:2px solid var(--g-ink);outline-offset:2px;transform:translateY(0)}",
].join("");
