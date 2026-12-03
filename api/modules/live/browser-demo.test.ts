import { describe, expect, it, vi } from "vitest";
import { createBrowserDemo, isLiveBrowserEndpoint } from "./browser-demo";

const { connectOverCDP } = vi.hoisted(() => ({ connectOverCDP: vi.fn() }));
vi.mock("playwright-core", () => ({ chromium: { connectOverCDP } }));

const demoId = "9ec2ced2-2673-4599-a84f-85421d71b76f";
const demoUrl = "http://localhost:5173/live/demo#" + demoId;
const runDemo = createBrowserDemo({ endpoint: "chrome", appUrl: "http://localhost:5173" });
const draft = { title: "会議用マイク", category: "equipment" } as const;

function fixture(url = demoUrl, resultTitle = draft.title as string) {
	const operations: string[] = [];
	const close = vi.fn().mockResolvedValue(undefined);
	const otherTab = {
		url: () => "https://example.com/live/demo#" + demoId,
		getByTestId: vi.fn(),
	};
	const target = {
		getByLabel: (name: string) => ({
			fill: async (title: string) => { operations.push(name + "=" + title); },
			selectOption: async (category: string) => { operations.push(name + "=" + category); },
		}),
		getByRole: (_role: string, options: { name: string }) => ({
			click: async () => { operations.push(options.name); },
		}),
		getByTestId: (name: string) => ({
			textContent: async () => name === "draft-title" ? resultTitle : "備品貸出",
		}),
	};
	const correctTab = { url: () => url, getByTestId: vi.fn().mockReturnValue(target) };
	connectOverCDP.mockResolvedValue({ contexts: () => [{ pages: () => [otherTab, correctTab] }], close });
	return { close, otherTab, correctTab, operations };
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
		await expect(runDemo(demoId, draft, new AbortController().signal)).resolves.toEqual({ title: draft.title, category: "備品貸出" });
		expect(connectOverCDP).toHaveBeenCalledWith("chrome", { noDefaults: true, timeout: 15_000 });
		expect(correctTab.getByTestId).toHaveBeenCalledWith("live-demo-" + demoId);
		expect(otherTab.getByTestId).not.toHaveBeenCalled();
		expect(operations).toEqual(["件名=会議用マイク", "カテゴリ=equipment", "下書きを作成"]);
		expect(close).toHaveBeenCalledOnce();
	});

	it("skips other tabs and disconnects after a missing target or mismatched result", async () => {
		const missing = fixture("http://localhost:5173/live/demo#another-tab");
		await expect(runDemo(demoId, draft, new AbortController().signal)).rejects.toThrow("操作先タブ");
		expect(missing.operations).toEqual([]);
		expect(missing.close).toHaveBeenCalledOnce();

		const badResult = fixture(demoUrl, "別の件名");
		await expect(runDemo(demoId, draft, new AbortController().signal)).rejects.toThrow("確認できません");
		expect(badResult.close).toHaveBeenCalledOnce();
	});

	it("disconnects when the conversation ends during attachment", async () => {
		const { close, otherTab } = fixture();
		const cancel = new AbortController();
		const browser = await connectOverCDP();
		connectOverCDP.mockImplementationOnce(async () => {
			cancel.abort();
			return browser;
		});
		await expect(runDemo(demoId, draft, cancel.signal)).rejects.toThrow();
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
			getByTestId: () => ({ getByLabel: () => ({ fill, selectOption }) }),
		};
		connectOverCDP.mockResolvedValueOnce({ contexts: () => [{ pages: () => [page] }], close });
		await expect(runDemo(demoId, draft, cancel.signal)).rejects.toThrow();
		expect(fill).toHaveBeenCalledOnce();
		expect(selectOption).not.toHaveBeenCalled();
		expect(close).toHaveBeenCalledOnce();
	});
});
