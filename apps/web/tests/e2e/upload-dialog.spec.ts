import { expect, test } from "@playwright/test";

test("upload opens a dialog for a PDF or an arXiv link", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Upload" }).first().click();

  await expect(page.getByRole("heading", { name: "Add a paper" })).toBeVisible();
  await expect(page.getByText(/Drop a PDF here/i)).toBeVisible();
  await expect(page.getByLabel(/arXiv link/i)).toBeVisible();
});
