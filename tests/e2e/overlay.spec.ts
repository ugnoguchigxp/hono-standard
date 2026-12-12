import { expect, test } from "@playwright/test";

test("delivers server-rendered Home markup and hydrates without a mismatch", async ({
	page,
}) => {
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	const response = await page.request.get("/");
	expect(response.ok()).toBe(true);
	expect(await response.text()).toMatch(
		/<h1[^>]*>Welcome to Hono Standard<[/]h1>/,
	);
	await page.goto("/");
	await expect(
		page.getByRole("heading", { name: "Welcome to Hono Standard" }),
	).toBeVisible();
	await page
		.getByRole("navigation", { name: "Primary" })
		.getByRole("link", { name: "Home" })
		.click();
	expect(errors).toEqual([]);
});
