import { describe, expect, it, vi } from "vitest";
import { createBrowserDemo, isLiveBrowserEndpoint } from "./browser-demo";

const { connectOverCDP } = vi.hoisted(() => ({ connectOverCDP: vi.fn() }));
vi.mock("playwright-core", () => ({ chromium: { connectOverCDP } }));

const demoId = "9ec2ced2-2673-4599-a84f-85421d71b76f";
const demoUrl = "http://localhost:5173/live/demo#" + demoId;
const demo = createBrowserDemo({ endpoint: "chrome", appUrl: "http://localhost:5173" });
const draft = { title: "設計レビュー用", category: "equipment", equipmentId: "microphone" } as const;

function fixture({
	url = demoUrl,
	resultTitle = draft.title as string,
	resultCategory = "備品貸出",
	resultEquipment = "会議用マイク",
	availability = "available",
	savesDraft = true,
} = {}) {
	const operations: string[] = [];
	const draftFields: Record<string, string> = {
		"draft-title": resultTitle, "draft-category": resultCategory, "draft-equipment": resultEquipment,
	};
	const ledger = [
		{ id: "microphone", name: "会議用マイク", availability },
		{ id: "projector", name: "プロジェクター", availability: "reserved" },
	];
	let revision = 0;
	const close = vi.fn().mockResolvedValue(undefined);
	const otherTab = {
		url: () => "https://example.com/live/demo#" + demoId,
		getByTestId: vi.fn(),
	};
	const target = {
		getAttribute: async () => String(revision),
		getByLabel: (name: string) => ({
			fill: async (title: string) => { operations.push(name + "=" + title); },
			selectOption: async (category: string) => { operations.push(name + "=" + category); },
		}),
		getByRole: (_role: string, options: { name: string }) => ({
			click: async () => {
				operations.push(options.name);
				if (savesDraft) revision += 1;
			},
		}),
		getByTestId: (name: string) => ({
			getAttribute: async () => availability,
			textContent: async () => draftFields[name] ?? null,
			evaluate: async (read: (element: unknown) => unknown) => read({
				querySelectorAll: () => ledger.map((item) => ({
					getAttribute: (attribute: string) =>
						attribute === "data-equipment-id" ? item.id : item.availability,
					querySelector: () => ({ textContent: item.name }),
				})),
			}),
		}),
	};
	const correctTab = { url: () => url, getByTestId: vi.fn().mockReturnValue(target) };
	connectOverCDP.mockResolvedValue({ contexts: () => [{ pages: () => [otherTab, correctTab] }], close });
	return { close, otherTab, correctTab, ledger, operations };
}

describe("live browser demo", () => {
	it.each(["chrome", "msedge", "http://localhost:9222", "ws://127.0.0.1:9222/devtools/browser/id", "http://[::1]:9222"])(
		"accepts an explicit Chromium connection %s", (value) => expect(isLiveBrowserEndpoint(value)).toBe(true),
	);
	it.each(["bad", "http://example.com:9222", "file:///tmp/a", "http://user@localhost:9222", "http://:secret@localhost:9222"])(
		"rejects %s", (value) => expect(isLiveBrowserEndpoint(value)).toBe(false),
	);

	it("attaches to the chosen tab and verifies the draft after the DOM operations", async () => {
		const { close, operations, otherTab, correctTab } = fixture();
		await expect(demo.createDraft(demoId, draft, new AbortController().signal)).resolves.toEqual({
			status: "draft_created", title: draft.title, category: "備品貸出", equipment: "会議用マイク",
		});
		expect(connectOverCDP).toHaveBeenCalledWith("chrome", { noDefaults: true, timeout: 15_000 });
		expect(correctTab.getByTestId).toHaveBeenCalledWith("live-demo-" + demoId);
		expect(otherTab.getByTestId).not.toHaveBeenCalled();
		expect(operations).toEqual(["件名=設計レビュー用", "カテゴリ=equipment", "備品=microphone", "下書きを作成"]);
		expect(close).toHaveBeenCalledOnce();
	});

	it("skips other tabs and disconnects after a missing target or mismatched result", async () => {
		const missing = fixture({ url: "http://localhost:5173/live/demo#another-tab" });
		await expect(demo.createDraft(demoId, draft, new AbortController().signal)).rejects.toThrow("操作先タブ");
		expect(missing.operations).toEqual([]);
		expect(missing.close).toHaveBeenCalledOnce();

		const badResult = fixture({ resultTitle: "別の件名" });
		await expect(demo.createDraft(demoId, draft, new AbortController().signal)).rejects.toThrow("確認できません");
		expect(badResult.close).toHaveBeenCalledOnce();
	});

	it("reads the equipment list from the page without changing the form", async () => {
		const { ledger, operations, otherTab, close } = fixture({ availability: "maintenance" });
		await expect(demo.inspect(demoId, new AbortController().signal)).resolves.toEqual(ledger);
		expect(operations).toEqual([]);
		expect(otherTab.getByTestId).not.toHaveBeenCalled();
		expect(close).toHaveBeenCalledOnce();
	});

	it("stops a draft when the selected item has become reserved", async () => {
		const { operations, close } = fixture({ availability: "reserved" });
		await expect(demo.createDraft(demoId, draft, new AbortController().signal)).resolves.toEqual({
			status: "equipment_unavailable", equipment: "会議用マイク", availability: "予約済み",
		});
		expect(operations).toEqual([]);
		expect(close).toHaveBeenCalledOnce();
	});

	it("clears the equipment field when creating a general draft", async () => {
		const { operations } = fixture({ resultCategory: "その他", resultEquipment: "指定なし" });
		await expect(demo.createDraft(demoId, { title: draft.title, category: "other" }, new AbortController().signal)).resolves.toEqual({
			status: "draft_created", title: draft.title, category: "その他", equipment: "指定なし",
		});
		expect(operations).toEqual(["件名=設計レビュー用", "カテゴリ=other", "備品=", "下書きを作成"]);
	});

	it.each([{ savesDraft: false }, { resultCategory: "その他" }, { resultEquipment: "指定なし" }])(
		"rejects an unconfirmed save %o", async (result) => {
			const { close } = fixture(result);
			await expect(demo.createDraft(demoId, draft, new AbortController().signal)).rejects.toThrow("確認できません");
			expect(close).toHaveBeenCalledOnce();
		},
	);

	it("disconnects when the conversation ends during attachment", async () => {
		const { close, otherTab } = fixture();
		const cancel = new AbortController();
		const browser = await connectOverCDP();
		connectOverCDP.mockImplementationOnce(async () => {
			cancel.abort();
			return browser;
		});
		await expect(demo.createDraft(demoId, draft, cancel.signal)).rejects.toThrow();
		expect(close).toHaveBeenCalledOnce();
		expect(otherTab.getByTestId).not.toHaveBeenCalled();
	});

	it("releases the CDP connection before writing any more fields when cancelled", async () => {
		const close = vi.fn().mockRejectedValue(new Error("already disconnected"));
		const cancel = new AbortController();
		const fill = vi.fn(async () => cancel.abort());
		const selectOption = vi.fn();
		const page = {
			url: () => demoUrl,
			getByTestId: () => ({ getAttribute: async () => "0", getByLabel: () => ({ fill, selectOption }) }),
		};
		connectOverCDP.mockResolvedValueOnce({ contexts: () => [{ pages: () => [page] }], close });
		await expect(demo.createDraft(demoId, { title: draft.title, category: draft.category }, cancel.signal)).rejects.toThrow();
		expect(fill).toHaveBeenCalledOnce();
		expect(selectOption).not.toHaveBeenCalled();
		expect(close).toHaveBeenCalledOnce();
	});
});
