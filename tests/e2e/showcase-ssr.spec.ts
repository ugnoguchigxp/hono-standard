import { expect, test } from "@playwright/test";

test("hydrates the code-split Showcase under the existing CSP", async ({
	page,
}) => {
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	const url = "/showcase?page=1&pageSize=10";
	const response = await page.request.get(url);
	expect(response.ok()).toBe(true);
	const html = await response.text();
	expect(html).toContain("Component Inventory");
	expect(html).not.toContain("<script>");
	await page.goto(url);
	const table = page.getByRole("table", { name: "Component Inventory" });
	const component = table.getByRole("columnheader", { name: "Component" });
	await component.getByRole("button").click();
	await expect(component).toHaveAttribute("aria-sort", "ascending");
	await expect(page.locator(".table-panel")).toHaveCount(1);
	expect(errors).toEqual([]);
});
