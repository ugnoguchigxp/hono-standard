import type { Locator } from "playwright-core";
import {
	LIVE_DEMO_AVAILABILITY,
	LIVE_DEMO_CATEGORIES,
	LIVE_DEMO_EQUIPMENT,
	LIVE_DEMO_PATH,
	type LiveDraft,
	liveEquipmentAvailabilitySchema,
	liveLedgerSchema,
} from "../../../shared/schemas/live.schema";

const actionTimeout = { timeout: 3_000 };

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
	const withTab = async <T>(
		demoId: string,
		signal: AbortSignal,
		runAction: (target: Locator) => Promise<T>,
	): Promise<T> => {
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

			return await runAction(
				matchingPages[0].getByTestId(`live-demo-${demoId}`),
			);
		} finally {
			signal.removeEventListener("abort", disconnect);
			await disconnect();
		}
	};

	return {
		inspect(demoId: string, signal: AbortSignal) {
			return withTab(demoId, signal, async (target) => {
				const rows = await target.getByTestId("equipment-table").evaluate(
					(table) =>
						Array.from(
							table.querySelectorAll("[data-equipment-id]"),
							(row) => ({
								id: row.getAttribute("data-equipment-id"),
								name: row.querySelector("th")?.textContent,
								availability: row.getAttribute("data-availability"),
							}),
						),
					undefined,
					actionTimeout,
				);
				return liveLedgerSchema.parse(rows);
			});
		},
		createDraft(demoId: string, draft: LiveDraft, signal: AbortSignal) {
			return withTab(demoId, signal, async (target) => {
				const equipment = draft.equipmentId
					? LIVE_DEMO_EQUIPMENT[draft.equipmentId]
					: "指定なし";
				if (draft.equipmentId) {
					const availability = liveEquipmentAvailabilitySchema.parse(
						await target
							.getByTestId(`equipment-${draft.equipmentId}`)
							.getAttribute("data-availability", actionTimeout),
					);
					if (availability !== "available") {
						return {
							status: "equipment_unavailable",
							equipment,
							availability: LIVE_DEMO_AVAILABILITY[availability],
						} as const;
					}
				}

				const revisionBefore = await target.getAttribute(
					"data-draft-revision",
					actionTimeout,
				);
				signal.throwIfAborted();
				await target
					.getByLabel("件名", { exact: true })
					.fill(draft.title, actionTimeout);
				signal.throwIfAborted();
				await target
					.getByLabel("カテゴリ", { exact: true })
					.selectOption(draft.category, actionTimeout);
				signal.throwIfAborted();
				await target
					.getByLabel("備品", { exact: true })
					.selectOption(draft.equipmentId ?? "", actionTimeout);
				signal.throwIfAborted();
				await target
					.getByRole("button", { name: "下書きを作成", exact: true })
					.click(actionTimeout);

				const [revision, title, category, selectedEquipment] =
					await Promise.all([
						target.getAttribute("data-draft-revision", actionTimeout),
						target.getByTestId("draft-title").textContent(actionTimeout),
						target.getByTestId("draft-category").textContent(actionTimeout),
						target.getByTestId("draft-equipment").textContent(actionTimeout),
					]);
				if (
					revision === revisionBefore ||
					title !== draft.title ||
					category !== LIVE_DEMO_CATEGORIES[draft.category] ||
					selectedEquipment !== equipment
				) {
					throw new Error("操作先で下書きの内容を確認できませんでした。");
				}
				return { status: "draft_created", title, category, equipment } as const;
			});
		},
	};
}

export type BrowserDemo = ReturnType<typeof createBrowserDemo>;
