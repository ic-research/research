import { expect, test, type Page } from "@playwright/test";

// The theme preference: applied before paint, shown correctly by the
// Settings toggle without a hydration mismatch, and carried over from the
// pre-rename storage key.

function collectHydrationErrors(page: Page) {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error" && /hydrat/i.test(message.text())) errors.push(message.text());
  });
  return errors;
}

async function seedStorage(page: Page, values: Record<string, string>) {
  await page.addInitScript((entries) => {
    // Only on the first load, so a reload sees what the app itself saved.
    if (sessionStorage.getItem("theme-test-seeded")) return;
    sessionStorage.setItem("theme-test-seeded", "1");
    localStorage.clear();
    for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value);
  }, values);
}

const appearance = (page: Page) => page.getByRole("radiogroup", { name: "Appearance" });
const isDark = (page: Page) => page.evaluate(() => document.documentElement.classList.contains("dark"));

test("a saved light theme is applied and shown as selected, without a hydration error", async ({ page }) => {
  const hydrationErrors = collectHydrationErrors(page);
  await seedStorage(page, { "ic-research-theme": "light" });

  await page.goto("/settings");

  expect(await isDark(page)).toBe(false);
  await expect(appearance(page).getByRole("radio", { name: "Light" })).toHaveAttribute("aria-checked", "true");
  await expect(appearance(page).getByRole("radio", { name: "Dark" })).toHaveAttribute("aria-checked", "false");
  expect(hydrationErrors).toEqual([]);
});

test("with nothing saved, dark is the default", async ({ page }) => {
  await seedStorage(page, {});
  await page.goto("/settings");
  expect(await isDark(page)).toBe(true);
  await expect(appearance(page).getByRole("radio", { name: "Dark" })).toHaveAttribute("aria-checked", "true");
});

test("choosing a theme applies it, saves it, and survives a reload", async ({ page }) => {
  const hydrationErrors = collectHydrationErrors(page);
  await seedStorage(page, {});
  await page.goto("/settings");

  await appearance(page).getByRole("radio", { name: "Light" }).click();
  expect(await isDark(page)).toBe(false);
  await expect(appearance(page).getByRole("radio", { name: "Light" })).toHaveAttribute("aria-checked", "true");
  expect(await page.evaluate(() => localStorage.getItem("ic-research-theme"))).toBe("light");

  await page.reload();
  expect(await isDark(page)).toBe(false);
  await expect(appearance(page).getByRole("radio", { name: "Light" })).toHaveAttribute("aria-checked", "true");
  expect(hydrationErrors).toEqual([]);
});

test("a theme saved under the pre-rename key is carried over once", async ({ page }) => {
  await seedStorage(page, { "efficio-theme": "light" });
  await page.goto("/settings");

  expect(await isDark(page)).toBe(false);
  await expect(appearance(page).getByRole("radio", { name: "Light" })).toHaveAttribute("aria-checked", "true");
  expect(
    await page.evaluate(() => [localStorage.getItem("ic-research-theme"), localStorage.getItem("efficio-theme")]),
  ).toEqual(["light", null]);
});
