import { expect, test } from "@playwright/test";

test("RAG login unlocks the authenticated workspace", async ({ page }) => {
	await page.goto("/");
	await expect(
		page.getByRole("heading", { name: "Hono Standard" }),
	).toBeVisible();
	await expect(page.getByLabel("Email")).toBeVisible();
	await expect(page.getByLabel("Password")).toBeVisible();

	await page.getByLabel("Email").fill("admin@example.com");
	await page.getByLabel("Password").fill("password123456");
	await page.getByRole("button", { name: /ログイン/ }).click();

	await expect(
		page.getByRole("heading", { name: "Conversations" }),
	).toBeVisible();
	await expect(page.getByText("Admin User (admin)")).toBeVisible();

	await page.getByRole("link", { name: "Settings" }).click();
	await expect(page).toHaveURL(/\/settings$/);
	await expect(page.getByRole("heading", { name: "API Health" })).toBeVisible();
	await expect(
		page.getByRole("heading", { name: "System Context" }),
	).toBeVisible();
	await page.getByLabel("Instruction language").selectOption("en-US");
	await page
		.getByLabel("Agentic Search Prompt")
		.fill("Prefer strict citations.");
	const saveResponse = page.waitForResponse(
		(response) =>
			response.request().method() === "PUT" &&
			new URL(response.url()).pathname === "/api/settings/system-context",
	);
	await page.getByRole("button", { name: "Save" }).click();
	expect((await saveResponse).ok()).toBe(true);
	await page.reload();
	await expect(page.getByLabel("Instruction language")).toHaveValue("en-US");
	await expect(page.getByLabel("Agentic Search Prompt")).toHaveValue(
		"Prefer strict citations.",
	);

	await page.getByRole("link", { name: "Knowledge" }).click();
	await expect(page).toHaveURL(/\/knowledge$/);
	await expect(page.getByRole("heading", { name: "Explorer" })).toBeVisible();

	await page.getByRole("button", { name: "Logout" }).click();
	await expect(
		page.getByRole("heading", { name: "Hono Standard" }),
	).toBeVisible();
});

test("showcase reflows at narrow widths and keeps table scrolling inside its panel", async ({
	page,
}) => {
	for (const width of [320, 390, 721, 768]) {
		await page.setViewportSize({ width, height: 844 });
		await page.goto("/showcase?page=1&pageSize=10");
		await expect(
			page.getByRole("heading", { name: "Component Showcase" }),
		).toBeVisible();
		for (const size of ["Medium", "Large"]) {
			await page.getByRole("button", { name: size, exact: true }).click();
			await expect
				.poll(() => page.evaluate(() => document.documentElement.scrollWidth))
				.toBeLessThanOrEqual(width);
			const table = page.locator(".table-panel");
			await table.scrollIntoViewIfNeeded();
			const bounds = await table.boundingBox();
			expect(bounds).not.toBeNull();
			expect((bounds?.x ?? 0) + (bounds?.width ?? 0)).toBeLessThanOrEqual(
				width,
			);
		}
	}
});

test("Home defers the table library and Showcase restores table state from its URL", async ({
	page,
}) => {
	const tableChunks: string[] = [];
	page.on("response", (response) => {
		const path = new URL(response.url()).pathname;
		if (path.startsWith("/assets/tanstack-table-")) tableChunks.push(path);
	});
	await page.goto("/");
	await expect(
		page.getByRole("heading", { name: "Hono Standard", exact: true }),
	).toBeVisible();
	expect(tableChunks).toEqual([]);

	await page
		.getByRole("navigation", { name: "Primary" })
		.getByRole("link", { name: "Showcase" })
		.click();
	const table = page.getByRole("table", { name: "Component Inventory" });
	await expect(table).toBeVisible();
	expect(tableChunks.length).toBeGreaterThan(0);
	const component = table.getByRole("columnheader", {
		name: "Component",
	});
	await component.getByRole("button").click();
	await expect(component).toHaveAttribute("aria-sort", "ascending");
	await expect(page).toHaveURL(/sortBy=component/);
	await page.getByRole("button", { name: "Next", exact: true }).click();
	await expect(page).toHaveURL(/page=2/);
	const currentPage = page
		.getByRole("navigation", { name: "Table pagination" })
		.getByRole("button", { name: "2", exact: true });
	await expect(currentPage).toHaveAttribute("aria-current", "page");
	const firstRow = table.getByRole("row").nth(1);
	const cells = firstRow.getByRole("cell");
	await expect(cells).toHaveCount(3);
	const content = await cells.allTextContents();
	await page.reload();
	await expect(cells).toHaveText(content);
	await expect(component).toHaveAttribute("aria-sort", "ascending");
	await expect(currentPage).toHaveAttribute("aria-current", "page");
});
