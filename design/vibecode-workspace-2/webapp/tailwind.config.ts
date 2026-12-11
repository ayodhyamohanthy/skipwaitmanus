import type { Config } from "tailwindcss";
import tailwindcssAnimate from "tailwindcss-animate";

/**
 * SkipWait goal UI (DESIGN.md in the SkipWait repo): ink on white, hairlines,
 * one black commit, Instrument Sans with JetBrains Mono numerals. The `g-*`
 * names match the product's own tokens so a component moves across unchanged.
 * Values live in src/index.css.
 */
const g = (name: string) => `hsl(var(--g-${name}) / <alpha-value>)`;

export default {
  darkMode: ["class"],
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  prefix: "",
  theme: {
    // Listed in width order so a wider screen always wins. `gdesk` is the goal
    // UI's phone/desktop line (641px); `glap` is where the landing goes two-column.
    screens: {
      sm: "640px",
      gdesk: "641px",
      md: "768px",
      glap: "901px",
      lg: "1024px",
      xl: "1280px",
      "2xl": "1536px",
    },
    container: {
      center: true,
      padding: "2rem",
      screens: {
        "2xl": "1400px",
      },
    },
    extend: {
      colors: {
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
        sidebar: {
          DEFAULT: "hsl(var(--sidebar-background))",
          foreground: "hsl(var(--sidebar-foreground))",
          primary: "hsl(var(--sidebar-primary))",
          "primary-foreground": "hsl(var(--sidebar-primary-foreground))",
          accent: "hsl(var(--sidebar-accent))",
          "accent-foreground": "hsl(var(--sidebar-accent-foreground))",
          border: "hsl(var(--sidebar-border))",
          ring: "hsl(var(--sidebar-ring))",
        },
        g: {
          canvas: g("canvas"),
          surface: g("surface"),
          "surface-sunken": g("surface-sunken"),
          "surface-hover": g("surface-hover"),
          "surface-selected": g("surface-selected"),
          ink: g("ink"),
          "ink-2": g("ink-2"),
          "ink-3": g("ink-3"),
          "ink-inverse": g("ink-inverse"),
          hairline: g("hairline"),
          "control-edge": g("control-edge"),
          "soft-edge": g("soft-edge"),
          primary: g("primary"),
          "primary-hover": g("primary-hover"),
          "primary-pressed": g("primary-pressed"),
          "on-primary": g("on-primary"),
          // On the black story band.
          "inverse-muted": g("inverse-muted"),
          "inverse-hairline": g("inverse-hairline"),
          // Trust blue: only the verified mark. Status hues: only a dot and its text.
          trust: g("trust"),
          emerald: g("emerald"),
          amber: g("amber"),
          crimson: g("crimson"),
        },
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
        "g-keycap": "4px",
        "g-control": "6px",
        "g-tile": "8px",
        "g-popover": "12px",
        // A card on the globe: its corner grows and shrinks with the globe.
        "sw-card": "var(--sw-card-radius)",
      },
      fontFamily: {
        "g-sans": ['"Instrument Sans"', "system-ui", "sans-serif"],
        "g-mono": ['"JetBrains Mono"', "ui-monospace", "monospace"],
      },
      fontSize: {
        // Goal UI type scale (DESIGN.md "Typography").
        "g-display": ["28px", { lineHeight: "36px", letterSpacing: "-0.02em", fontWeight: "700" }],
        "g-heading": ["20px", { lineHeight: "28px", letterSpacing: "-0.01em", fontWeight: "600" }],
        "g-body": ["16px", { lineHeight: "24px", letterSpacing: "0", fontWeight: "400" }],
        "g-label": ["14px", { lineHeight: "20px", letterSpacing: "0.01em", fontWeight: "600" }],
        "g-meta": ["13px", { lineHeight: "20px", letterSpacing: "0.01em", fontWeight: "500" }],
        "g-badge": ["12px", { lineHeight: "16px", letterSpacing: "0.02em", fontWeight: "500" }],
        "g-mono": ["13px", { lineHeight: "20px", letterSpacing: "0", fontWeight: "500" }],
        // Landing scale: the owner-approved Dec 7 concept's own values, phone to desktop.
        "sw-hero-sm": ["clamp(32px, 10.26vw, 54px)", { lineHeight: "1.125", letterSpacing: "-0.045em", fontWeight: "500" }],
        "sw-hero-md": ["clamp(40px, 7.2vw, 62px)", { lineHeight: "1.053", letterSpacing: "-0.0474em", fontWeight: "500" }],
        "sw-hero": ["clamp(45px, 5.28vw, 76px)", { lineHeight: "1.053", letterSpacing: "-0.0474em", fontWeight: "500" }],
        "sw-story": ["clamp(34px, 4.4vw, 56px)", { lineHeight: "1.05", letterSpacing: "-0.038em", fontWeight: "500" }],
        "sw-step": ["19px", { lineHeight: "26px", letterSpacing: "-0.01em", fontWeight: "500" }],
        // The one fear that is set larger than the rest.
        "sw-quote": ["clamp(22px, 2.3vw, 30px)", { lineHeight: "1.2", letterSpacing: "-0.02em", fontWeight: "500" }],
        "sw-input": ["17px", { lineHeight: "24px", letterSpacing: "0", fontWeight: "400" }],
        // The plain BETA tag: letterspaced, never a pill.
        "sw-tag": ["12px", { lineHeight: "16px", letterSpacing: "0.12em", fontWeight: "500" }],
      },
      spacing: {
        "sw-gutter": "var(--sw-gutter)",
        // The 60px bar of the landing concept.
        15: "3.75rem",
      },
      maxWidth: {
        "sw-page": "1296px",
        "sw-read": "720px",
        // The link's own card at the middle of the globe.
        "sw-pick": "76%",
      },
      transitionProperty: {
        "sw-card": "transform, opacity, border-color",
      },
      boxShadow: {
        "g-focus": "var(--g-focus-ring)",
        "g-popover": "var(--g-shadow-popover)",
      },
      transitionTimingFunction: {
        "g-out": "cubic-bezier(0, 0, 0.2, 1)",
        "g-in": "cubic-bezier(0.4, 0, 1, 1)",
        // A quick settle for things a person just moved or pressed.
        "sw-settle": "cubic-bezier(0.22, 1, 0.36, 1)",
      },
      transitionDuration: {
        "g-hover": "var(--g-dur-hover)",
        "g-menu": "var(--g-dur-menu)",
        "g-drawer": "var(--g-dur-drawer)",
      },
      keyframes: {
        "accordion-down": {
          from: { height: "0" },
          to: { height: "var(--radix-accordion-content-height)" },
        },
        "accordion-up": {
          from: { height: "var(--radix-accordion-content-height)" },
          to: { height: "0" },
        },
        "g-rise": {
          from: { opacity: "0", transform: "translateY(10px)" },
          to: { opacity: "1", transform: "none" },
        },
        "g-fade-in": {
          from: { opacity: "0" },
          to: { opacity: "1" },
        },
        "g-settle": {
          from: { opacity: "0", transform: "translateY(4px)" },
          to: { opacity: "1", transform: "none" },
        },
        // Only a start: a card arrives at whatever it should be then, full or stepped back.
        "sw-card-in": {
          from: { opacity: "0", transform: "scale(0.9)" },
        },
      },
      animation: {
        "accordion-down": "accordion-down var(--g-dur-drawer) cubic-bezier(0, 0, 0.2, 1)",
        "accordion-up": "accordion-up var(--g-dur-drawer) cubic-bezier(0.4, 0, 1, 1)",
        "g-rise": "g-rise var(--g-dur-page) cubic-bezier(0, 0, 0.2, 1) both",
        "g-fade-in": "g-fade-in var(--g-dur-menu) cubic-bezier(0, 0, 0.2, 1) both",
        "g-settle": "g-settle var(--g-dur-drawer) cubic-bezier(0, 0, 0.2, 1) both",
        // "backwards": hidden until its turn, then its own hover and dim states apply again.
        "sw-card-in": "sw-card-in var(--g-dur-page) cubic-bezier(0.22, 1, 0.36, 1) backwards",
        // The globe art arrives after first paint and fades in over the outline that held its place.
        "sw-globe-in": "g-fade-in var(--sw-dur-globe) cubic-bezier(0, 0, 0.2, 1) both",
      },
    },
  },
  plugins: [tailwindcssAnimate],
} satisfies Config;
