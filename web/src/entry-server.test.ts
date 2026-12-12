import { expect, it } from "vitest";
import { render } from "./entry-server";

it("preloads routes independently and renders their markup without inline scripts", async () => {
	const [home, login, showcase] = await Promise.all([
		render("/"),
		render("/login"),
		render("/showcase?sortBy=component&sortDir=asc"),
	]);
	expect(home.html).toContain("Welcome to Hono Standard");
	expect(login.html).toContain("Loading session...");
	expect(login.html).not.toContain("Welcome to Hono Standard");
	expect(showcase.html).toContain("Component Inventory");
	expect(showcase.html).toContain('aria-sort="ascending"');
	expect(showcase.html).not.toContain("<script");
});
