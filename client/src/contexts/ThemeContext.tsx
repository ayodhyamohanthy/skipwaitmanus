import React, { createContext, useContext, useLayoutEffect, useState } from "react";
import { usePathname } from "wouter/use-browser-location";

export type Theme = "light" | "dark";

const STORAGE_KEY = "sw-theme";
// Keep this exact policy in sync with client/index.html. /request redirects to /ask.
const DARK_READY_ROUTES = new Set([
  "/",
  "/explore",
  "/ask",
  "/requests",
  "/request",
  "/referrer-home",
  "/referrer",
  "/referrer/impact",
  "/referrer-setup",
  "/plans",
  "/inbox",
  "/alerts",
  "/radar",
]);

interface ThemeContextType {
  theme: Theme;
  toggleTheme?: () => void;
  switchable: boolean;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

interface ThemeProviderProps {
  children: React.ReactNode;
  defaultTheme?: Theme;
  switchable?: boolean;
}

type StoredChoice =
  | { kind: "choice"; theme: Theme }
  | { kind: "none" }
  | { kind: "unavailable" };

function readStoredChoice(): StoredChoice {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === "light" || stored === "dark") return { kind: "choice", theme: stored };
    return { kind: "none" };
  } catch {
    return { kind: "unavailable" };
  }
}

function systemTheme(): Theme {
  try {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  } catch {
    return "light";
  }
}

function initialTheme(useStored: boolean, defaultTheme: Theme): Theme {
  if (!useStored) return defaultTheme;
  const stored = readStoredChoice();
  if (stored.kind === "choice") return stored.theme;
  if (stored.kind === "unavailable") return defaultTheme;
  return systemTheme();
}

function writeStoredTheme(theme: Theme): void {
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // A denied or full storage must not block the in-memory choice.
  }
}

export function ThemeProvider({
  children,
  defaultTheme = "light",
  switchable = false,
}: ThemeProviderProps) {
  const pathname = usePathname();
  const routeSwitchable = switchable && DARK_READY_ROUTES.has(pathname.replace(/([^/])\/$/, "$1"));
  const [preferredTheme, setPreferredTheme] = useState<Theme>(() => initialTheme(switchable, defaultTheme));
  const theme: Theme = routeSwitchable ? preferredTheme : "light";

  useLayoutEffect(() => {
    if (!switchable) return undefined;
    let query: MediaQueryList;
    try {
      query = window.matchMedia("(prefers-color-scheme: dark)");
    } catch {
      return undefined;
    }
    if (typeof query.addEventListener !== "function") return undefined;
    const onChange = (event: MediaQueryListEvent) => {
      if (readStoredChoice().kind !== "none") return;
      setPreferredTheme(event.matches ? "dark" : "light");
    };
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, [switchable]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    const dark = theme === "dark";
    if (root.classList.contains("dark") === dark) return;
    root.classList.add("g-theme-switching");
    root.classList.toggle("dark", dark);
    // Flush the new colours while only goal transitions are suppressed, then
    // restore hover/focus transitions synchronously before the next paint.
    void root.offsetHeight;
    root.classList.remove("g-theme-switching");
  }, [theme]);

  const toggleTheme = routeSwitchable
    ? () => {
        const next: Theme = theme === "light" ? "dark" : "light";
        writeStoredTheme(next);
        setPreferredTheme(next);
      }
    : undefined;

  return (
    <ThemeContext.Provider value={{ theme, toggleTheme, switchable: routeSwitchable }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error("useTheme must be used within ThemeProvider");
  }
  return context;
}

/** For shared goal chrome that also renders without a provider (menus, previews). */
export function useThemeOptional(): ThemeContextType | null {
  return useContext(ThemeContext) ?? null;
}
