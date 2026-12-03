import {
	LIVE_DEMO_CATEGORIES,
	LIVE_DEMO_PATH,
	type LiveDraft,
} from "../../../shared/schemas/live.schema";

export function isLiveBrowserEndpoint(value: string): boolean {
	if (value === "chrome" || value === "msedge") return true;
	const url = URL.parse(value);
	return Boolean(
		url &&
			["http:", "ws:"].includes(url.protocol) &&
			["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) &&
			!url.username &&
			!url.password,
	);
}

export function createBrowserDemo(options: {
	endpoint: string;
	appUrl: string;
}) {
	const origin = new URL(options.appUrl).origin;
	return async (demoId: string, draft: LiveDraft, signal: AbortSignal) => {
		signal.throwIfAborted();
		const { chromium } = await import("playwright-core");
		signal.throwIfAborted();
		const browser = await chromium.connectOverCDP(options.endpoint, {
			noDefaults: true,
			timeout: 15_000,
		});
		let closing: Promise<void> | undefined;
		const disconnect = () =>
			(closing ??= browser.close().catch(() => undefined));
		signal.addEventListener("abort", disconnect, { once: true });
		try {
			signal.throwIfAborted();
			const targetUrl = new URL(LIVE_DEMO_PATH, origin);
			targetUrl.hash = demoId;
			const pages = browser.contexts().flatMap((context) => context.pages());
			const matchingPages = pages.filter(
				(page) => page.url() === targetUrl.href,
			);
			if (matchingPages.length !== 1) {
				throw new Error("Live 画面から操作先タブを1枚開いてください。");
			}

			const target = matchingPages[0].getByTestId(`live-demo-${demoId}`);
			const timeout = 3_000;
			await target
				.getByLabel("件名", { exact: true })
				.fill(draft.title, { timeout });
			signal.throwIfAborted();
			await target
				.getByLabel("カテゴリ", { exact: true })
				.selectOption(draft.category, { timeout });
			signal.throwIfAborted();
			await target
				.getByRole("button", { name: "下書きを作成", exact: true })
				.click({ timeout });

			const title = await target
				.getByTestId("draft-title")
				.textContent({ timeout });
			const category = await target
				.getByTestId("draft-category")
				.textContent({ timeout });
			if (
				title !== draft.title ||
				category !== LIVE_DEMO_CATEGORIES[draft.category]
			) {
				throw new Error("操作先で下書きの内容を確認できませんでした。");
			}
			return { title, category };
		} finally {
			signal.removeEventListener("abort", disconnect);
			await disconnect();
		}
	};
}
