"use client";

import { Check, Moon, Sun } from "lucide-react";

import { useTheme } from "@/components/theme/ThemeProvider";

export default function SettingsPage() {
  const { theme, setTheme } = useTheme();

  return (
    <main className="h-full overflow-y-auto p-8">
      <div className="mx-auto max-w-xl">
        <h1 className="mb-6 text-xl font-semibold text-foreground">Settings</h1>

        <section className="rounded-2xl border border-border bg-card p-5">
          <h2 className="mb-1 text-sm font-medium text-foreground">Appearance</h2>
          <p className="mb-4 text-sm text-muted-foreground">
            Choose how Efficio Research looks on this device.
          </p>

          <div className="flex gap-3">
            <ThemeOption
              label="Light"
              icon={<Sun className="h-5 w-5" />}
              active={theme === "light"}
              onClick={() => setTheme("light")}
            />
            <ThemeOption
              label="Dark"
              icon={<Moon className="h-5 w-5" />}
              active={theme === "dark"}
              onClick={() => setTheme("dark")}
            />
          </div>
        </section>

        <p className="mt-4 text-xs text-muted-foreground">More settings will appear here in the future.</p>
      </div>
    </main>
  );
}

function ThemeOption({
  label,
  icon,
  active,
  onClick,
}: {
  label: string;
  icon: React.ReactNode;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex w-32 flex-col items-center gap-2 rounded-xl border px-4 py-4 text-sm font-medium transition-colors ${
        active
          ? "border-primary bg-primary/10 text-foreground"
          : "border-border text-muted-foreground hover:bg-accent hover:text-foreground"
      }`}
    >
      <span className="relative">
        {icon}
        {active && (
          <span className="absolute -right-2 -top-2 rounded-full bg-primary p-0.5 text-primary-foreground">
            <Check className="h-2.5 w-2.5" />
          </span>
        )}
      </span>
      {label}
    </button>
  );
}
