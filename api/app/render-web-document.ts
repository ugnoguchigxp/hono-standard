import path from "node:path";
import { pathToFileURL } from "node:url";

const outlet = "<!--ssr-outlet-->";
const entry = pathToFileURL(path.resolve("dist-server/entry-server.js")).href;
type Renderer = (url: string) => Promise<{ html: string }>;

async function renderBundle(url: string) {
	const { render } = (await import(entry)) as { render: Renderer };
	return render(url);
}

export async function renderWebDocument(
	template: string,
	requestUrl: string,
	render: Renderer = renderBundle,
): Promise<string> {
	if (!template.includes(outlet)) return template;
	try {
		const url = new URL(requestUrl);
		const result = await render(url.pathname + url.search);
		return template.replace(outlet, () => result.html);
	} catch {
		// The client bundle can still render if the server bundle is unavailable.
		return template;
	}
}
