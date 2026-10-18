import type { Metadata } from "next";
import { Inter, JetBrains_Mono, Source_Serif_4 } from "next/font/google";
import "./globals.css";

import { Navbar } from "@/components/layout/Navbar";
import { Sidebar } from "@/components/layout/Sidebar";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import { ToastProvider } from "@/components/toast/ToastProvider";
import { LEGACY_THEME_STORAGE_KEY, THEME_STORAGE_KEY } from "@/lib/themeStorage";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });
const sourceSerif = Source_Serif_4({ subsets: ["latin"], variable: "--font-source-serif" });
const jetbrains = JetBrains_Mono({ subsets: ["latin"], variable: "--font-jetbrains" });

export const metadata: Metadata = {
  title: "IC Research",
  description: "Read, chat, and take notes on research papers with AI assistance.",
};

// Applies the saved theme to <html> before the page paints, so there's no
// flash of the wrong theme while React hydrates. Dark is the default when
// nothing is stored yet, matching the reference design. A theme saved under
// the pre-rename key is moved to the current one, once.
const NO_FLASH_THEME_SCRIPT = `
(function () {
  try {
    var stored = localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)});
    if (stored === null) {
      var legacy = localStorage.getItem(${JSON.stringify(LEGACY_THEME_STORAGE_KEY)});
      if (legacy !== null) {
        stored = legacy;
        localStorage.setItem(${JSON.stringify(THEME_STORAGE_KEY)}, legacy);
        localStorage.removeItem(${JSON.stringify(LEGACY_THEME_STORAGE_KEY)});
      }
    }
    if (stored === "light") {
      document.documentElement.classList.remove("dark");
    } else {
      document.documentElement.classList.add("dark");
    }
  } catch (e) {}
})();
`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`dark ${inter.variable} ${sourceSerif.variable} ${jetbrains.variable}`}
      // The inline script below intentionally mutates this element's class
      // before hydration to avoid a theme flash — React's hydration diff
      // would otherwise warn about a class mismatch it can't (and shouldn't)
      // "fix," since the script's DOM state is the correct one.
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: NO_FLASH_THEME_SCRIPT }} />
      </head>
      <body className="bg-background font-sans text-foreground antialiased">
        <ThemeProvider>
          <ToastProvider>
            <div className="print-flow flex h-screen flex-col">
              <Navbar />
              <div className="print-flow flex flex-1 overflow-hidden">
                <Sidebar />
                <div className="print-flow flex-1 overflow-hidden">{children}</div>
              </div>
            </div>
          </ToastProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
