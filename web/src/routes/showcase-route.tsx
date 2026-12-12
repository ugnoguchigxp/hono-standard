import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { parseShowcaseTableSearch } from "../showcase-table-search";
import { rootRoute } from "./root-route";

export const showcaseRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/showcase",
	validateSearch: parseShowcaseTableSearch,
	component: lazyRouteComponent(
		() => import("../views/showcase-view"),
		"ShowcaseView",
	),
	pendingComponent: () => (
		<main className="page-shell" aria-busy="true">
			<p>Loading showcase…</p>
		</main>
	),
});
