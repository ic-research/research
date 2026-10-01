/** Where the theme preference is kept in localStorage. Shared by
 * ThemeProvider (client) and the no-flash script in app/layout.tsx (server
 * component), so it lives in a plain module: importing a constant from a
 * "use client" file into a server component yields a client reference,
 * not the value. */
export const THEME_STORAGE_KEY = "ic-research-theme";

/** The key from before the rename to IC Research. Read once and moved to
 * THEME_STORAGE_KEY, so a saved theme isn't lost. */
export const LEGACY_THEME_STORAGE_KEY = "efficio-theme";
