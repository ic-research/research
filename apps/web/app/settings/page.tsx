"use client";

import { Moon, Sun } from "lucide-react";

import { ProviderSettingsForm } from "@/components/settings/ProviderSettingsForm";
import { SegmentedControl } from "@/components/settings/SegmentedControl";
import { useTheme } from "@/components/theme/ThemeProvider";

export default function SettingsPage() {
  const { theme, setTheme } = useTheme();

  return (
    <main className="h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl px-8 py-8">
        <header className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-border pb-6">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-foreground">Settings</h1>
            <p className="mt-1 text-sm text-muted-foreground">Look, models, and keys for this desk.</p>
          </div>
          <div className="flex flex-col items-end gap-2">
            <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Appearance</p>
            <SegmentedControl
              ariaLabel="Appearance"
              value={theme}
              onChange={(value) => setTheme(value === "light" ? "light" : "dark")}
              options={[
                { id: "light", label: "Light", icon: <Sun className="h-3.5 w-3.5" /> },
                { id: "dark", label: "Dark", icon: <Moon className="h-3.5 w-3.5" /> },
              ]}
            />
          </div>
        </header>

        <ProviderSettingsForm />
      </div>
    </main>
  );
}
