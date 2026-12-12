import { RouterProvider } from "@tanstack/react-router";
import { router as defaultRouter } from "./router";

export function App({
	router = defaultRouter,
}: {
	router?: typeof defaultRouter;
} = {}) {
	return <RouterProvider router={router} />;
}
