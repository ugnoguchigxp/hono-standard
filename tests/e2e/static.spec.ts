import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

test("serves a prebuilt Showcase and restores alternate query state", async ({
	page,
}) => {
	const staticDocument = await readFile("dist-ssg/showcase/index.html", "utf8");
	expect(staticDocument).toContain("Component Inventory");
	expect(staticDocument).not.toContain("<script>");
	await page.route(
		(url) => url.pathname === "/showcase",
		(route) =>
			route.fulfill({ contentType: "text/html", body: staticDocument }),
	);
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));

	await page.goto("/showcase");
	const table = page.getByRole("table", { name: "Component Inventory" });
	await expect(table).toBeVisible();
	await expect(page.locator(".table-panel")).toHaveCount(1);

	await page.goto("/showcase?page=2&pageSize=10&sortBy=component&sortDir=desc");
	await expect(
		table.getByRole("columnheader", { name: "Component" }),
	).toHaveAttribute("aria-sort", "descending");
	await expect(
		page
			.getByRole("navigation", { name: "Table pagination" })
			.getByRole("button", { name: "2", exact: true }),
	).toHaveAttribute("aria-current", "page");
	expect(errors).toEqual([]);
});
