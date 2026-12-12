import { describe, expect, it, vi } from "vitest";
import { renderWebDocument } from "./render-web-document";

describe("SSR documents", () => {
	const template = "<main><!--ssr-outlet--></main>";
	const requestUrl = "http://localhost:5173/showcase?page=2";
	it("renders the path and query into the document", async () => {
		const render = vi.fn(async () => ({ html: "<h1>Components $&</h1>" }));
		await expect(renderWebDocument(template, requestUrl, render)).resolves.toBe(
			"<main><h1>Components $&</h1></main>",
		);
		expect(render).toHaveBeenCalledWith("/showcase?page=2");
	});
	it("leaves an existing document without an outlet as it is", async () => {
		const render = vi.fn();
		await expect(
			renderWebDocument("<main></main>", requestUrl, render),
		).resolves.toBe("<main></main>");
		expect(render).not.toHaveBeenCalled();
	});
	it("keeps the client shell if rendering fails", async () => {
		const render = vi.fn().mockRejectedValue(new Error("Bundle unavailable"));
		await expect(renderWebDocument(template, requestUrl, render)).resolves.toBe(
			template,
		);
	});
});
