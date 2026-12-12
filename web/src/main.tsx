import { StrictMode } from "react";
import { createRoot, hydrateRoot, type Root } from "react-dom/client";
import { App } from "./App";
import { router } from "./router";
import "./styles.css";

export function mountApp(doc: Document = document): Root {
	const root = doc.getElementById("root");
	if (!root) {
		throw new Error("Root element not found");
	}

	const app = (
		<StrictMode>
			<App />
		</StrictMode>
	);
	if (root.firstElementChild) return hydrateRoot(root, app);
	const reactRoot = createRoot(root);
	reactRoot.render(app);
	return reactRoot;
}

if (document.getElementById("root")?.firstElementChild) {
	// Public routes have no loader data to transfer. Reuse the server's match tree
	// without introducing the client-only Suspense boundary during hydration.
	router.ssr = { manifest: undefined };
	await router.load();
}

export const webRoot = mountApp();
