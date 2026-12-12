import { createRouter } from "@tanstack/react-router";
import { homeRoute } from "./routes/home-route";
import { rootRoute } from "./routes/root-route";

const routeTree = rootRoute.addChildren([homeRoute]);
type RouterOptions = Parameters<typeof createRouter>[0];

export function createAppRouter(
	options: Pick<RouterOptions, "history" | "isServer"> = {},
) {
	return createRouter({ routeTree, ...options });
}

export const router = createAppRouter();

declare module "@tanstack/react-router" {
	interface Register {
		router: typeof router;
	}
}
