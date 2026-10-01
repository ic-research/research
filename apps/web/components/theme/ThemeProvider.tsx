"use client";

import { createContext, useContext, useState } from "react";

import { LEGACY_THEME_STORAGE_KEY, THEME_STORAGE_KEY } from "@/lib/themeStorage";

export type Theme = "light" | "dark";

interface ThemeContextValue {
  theme: Theme;
  setTheme: (theme: Theme) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function readInitialTheme(): Theme {
  if (typeof window === "undefined") return "dark"; // SSR: matches the <html> default in layout.tsx
  try {
    // The no-flash script in layout.tsx normally moves a legacy value over
    // first; reading the old key here too covers the case it didn't run.
    const stored = localStorage.getItem(THEME_STORAGE_KEY) ?? localStorage.getItem(LEGACY_THEME_STORAGE_KEY);
    return stored === "light" || stored === "dark" ? stored : "dark";
  } catch {
    return "dark"; // localStorage unavailable (e.g. private mode)
  }
}

/**
 * Client-side source of truth for the current theme, kept in sync with the
 * `dark` class on <html> (toggled here, and pre-set by the inline script in
 * app/layout.tsx before hydration to avoid a flash of the wrong theme).
 * Reading localStorage in the lazy useState initializer — rather than an
 * effect — means the client's first render is already correct, no extra
 * re-render/flicker once JS takes over. Dark is the default when nothing is
 * stored yet, matching the reference design.
 */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(readInitialTheme);

  function setTheme(next: Theme) {
    setThemeState(next);
    document.documentElement.classList.toggle("dark", next === "dark");
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
      localStorage.removeItem(LEGACY_THEME_STORAGE_KEY);
    } catch {
      /* per-viewer convenience only — losing this on write failure is fine */
    }
  }

  return <ThemeContext.Provider value={{ theme, setTheme }}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used within a ThemeProvider");
  return ctx;
}
