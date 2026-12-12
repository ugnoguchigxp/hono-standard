import { createMemoryHistory } from "@tanstack/react-router";
import { renderToString } from "react-dom/server";
import { App, createAppQueryClient } from "./App";
import { createAppRouter } from "./router";

export async function render(url: string) {
	const history = createMemoryHistory({ initialEntries: [url] });
	const router = createAppRouter({ history, isServer: true });
	const current = router.latestLocation;
	// Use validated search defaults before the server router resolves its matches.
	const canonical = router.buildLocation({
		to: current.pathname,
		search: true,
		params: true,
		hash: true,
		_includeValidateSearch: true,
	});
	if (canonical.href !== current.href) history.replace(canonical.href);
	await router.load();
	return {
		html: renderToString(
			<App router={router} queryClient={createAppQueryClient()} />,
		),
	};
}
