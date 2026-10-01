"use client";

import { createContext, useCallback, useContext, useSyncExternalStore } from "react";

import { LEGACY_THEME_STORAGE_KEY, THEME_STORAGE_KEY } from "@/lib/themeStorage";

export type Theme = "light" | "dark";

interface ThemeContextValue {
  theme: Theme;
  setTheme: (theme: Theme) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

// The `dark` class on <html> is the source of truth. The inline script in
// app/layout.tsx sets it from localStorage before the page paints, and
// setTheme() toggles it, notifying subscribers.
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): Theme {
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

// What the server rendered: it can't see the saved preference, and dark is
// the default (matching the <html> class in layout.tsx).
function getServerSnapshot(): Theme {
  return "dark";
}

/**
 * The current theme, for controls like the Settings toggle.
 *
 * Read through useSyncExternalStore rather than state initialised from
 * localStorage: during hydration React uses the server snapshot ("dark"),
 * so the markup matches what the server sent, then re-renders straight away
 * with the real theme. Reading the saved value in the first client render
 * made the toggle's attributes differ from the server's. React doesn't
 * patch those, so a light-theme user saw "Dark" selected, with a hydration
 * warning.
 */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const theme = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const setTheme = useCallback((next: Theme) => {
    document.documentElement.classList.toggle("dark", next === "dark");
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
      localStorage.removeItem(LEGACY_THEME_STORAGE_KEY);
    } catch {
      /* per-viewer convenience only — losing this on write failure is fine */
    }
    listeners.forEach((listener) => listener());
  }, []);

  return <ThemeContext.Provider value={{ theme, setTheme }}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used within a ThemeProvider");
  return ctx;
}
