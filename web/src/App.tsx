import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { router as defaultRouter } from "./router";
import { ShowcaseSettingsProvider } from "./showcase-settings-context";

export function createAppQueryClient() {
	return new QueryClient({
		defaultOptions: {
			queries: {
				retry: false,
			},
		},
	});
}

const defaultQueryClient = createAppQueryClient();

export function App({
	queryClient = defaultQueryClient,
	router = defaultRouter,
}: {
	queryClient?: QueryClient;
	router?: typeof defaultRouter;
} = {}) {
	return (
		<QueryClientProvider client={queryClient}>
			<ShowcaseSettingsProvider>
				<RouterProvider router={router} />
			</ShowcaseSettingsProvider>
		</QueryClientProvider>
	);
}
