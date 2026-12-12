import { expect, it } from "vitest";
import { render } from "./entry-server";

it("renders the public Home route in the authless template", async () => {
	const { html } = await render("/");
	expect(html).toContain("Welcome to Hono Standard");
});
