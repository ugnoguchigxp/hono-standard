import { AuthenticationError } from "openai";
import { describe, expect, it, vi } from "vitest";
import type { LiveProvider, LiveSideband } from "../../providers/OpenAiLiveProvider";
import type { BrowserDemo } from "./browser-demo";
import { LiveSessionService } from "./live-session.service";

const demoId = "9ec2ced2-2673-4599-a84f-85421d71b76f";
const input = { sdp: "v=0\r\nm=audio", demoId };
const fragment = {
	id: "equipment", sourceId: "wiki", sourceUri: "/kb/equipment.md", sourceCategory: "demo",
	locator: "h2", heading: "備品貸出期間", content: "受取日を含めて7日間です。",
	combinedScore: 1, wikiRawPath: "/api/sources/pages/demo/equipment/raw",
};
const ledger = [
	{ id: "microphone", name: "会議用マイク", availability: "available" },
	{ id: "projector", name: "プロジェクター", availability: "reserved" },
] satisfies Awaited<ReturnType<BrowserDemo["inspect"]>>;

function fixture(browserEnabled = true) {
	const create = vi.fn<LiveProvider["create"]>().mockResolvedValue({
		session: { id: "live_provider_id" },
		transport: { sdp: "v=0\r\nanswer", type: "webrtc" },
	});
	const send = vi.fn<LiveSideband["send"]>();
	const close = vi.fn();
	const attach = vi.fn<LiveProvider["attach"]>(() => ({ ready: Promise.resolve(), send, close }));
	const search = vi.fn().mockResolvedValue([fragment]);
	const browserDemo = {
		inspect: vi.fn<BrowserDemo["inspect"]>().mockResolvedValue(ledger),
		createDraft: vi.fn<BrowserDemo["createDraft"]>().mockResolvedValue({
			status: "draft_created", title: "会議用マイク", category: "備品貸出", equipment: "指定なし",
		}),
	};
	const service = new LiveSessionService({
		provider: { create, attach }, search, browserDemo: browserEnabled ? browserDemo : undefined, responsesModel: "gpt-5.6-terra",
	});
	const start = (signal = new AbortController().signal) => service.start("user", input, signal);
	const handlers = () => attach.mock.calls[0][1];
	const event = (nested: Record<string, unknown>, delegationId: string | null = "delegation") =>
		handlers().onEvent({ type: "response.event", event: nested, event_id: "event", delegation_id: delegationId });
	const begin = (id = "response") => event({ type: "response.created", response: { id } });
	const done = (id = "response", type = "response.completed") => event({ type, response: { id } });
	const call = (name: string, args: string, id = "call") => event({
		type: "response.output_item.done", item: { type: "function_call", name, call_id: id, arguments: args },
	});
	return { service, start, begin, done, call, event, handlers, create, attach, send, close, search, browserDemo };
}

describe("GPT-Live session", () => {
	it("keeps casual audio and a completed answer without tools out of SQLite", async () => {
		const f = fixture(false);
		const session = await f.start();
		expect(f.service.getConfig()).toEqual({ enabled: true, browserDemoEnabled: false });
		expect(f.create.mock.calls[0][0].session).toMatchObject({
			model: "gpt-live-1.1", store: false,
			safety_identifier: expect.stringMatching(/^[a-f0-9]{64}$/),
			client: { data_channel: { allowed_client_events: [] } },
			delegation: { type: "responses", responses: { tool_choice: "auto", tools: [{ name: "search_knowledge" }] } },
		});
		f.handlers().onEvent({
			type: "session.input_transcript.delta", event_id: "speech", delta: "こんにちは", start_ms: 0, end_ms: 100,
		});
		f.event({ type: "response.created" });
		f.begin();
		f.event({ type: "response.output_item.done", item: { type: "message", role: "assistant" } });
		f.event({ type: "response.output_text.delta", delta: "こんにちは" });
		f.done("different-response");
		expect(f.service.getSnapshot("user", session.sessionId).busy).toBe(true);
		f.done();
		expect(f.service.getSnapshot("user", session.sessionId)).toEqual({ busy: false, error: null, activity: [] });
		expect(f.send).not.toHaveBeenCalled();
		expect(f.search).not.toHaveBeenCalled();
		f.handlers().onClose();
		expect(f.close).toHaveBeenCalledOnce();
	});

	it("continues once with actual excerpts, links and the original call ID", async () => {
		const f = fixture();
		const session = await f.start();
		f.begin();
		f.call("search_knowledge", '{"query":"備品貸出期間"}');
		f.call("search_knowledge", '{"query":"備品貸出期間"}');
		expect(f.search).not.toHaveBeenCalled();
		f.done();
		f.done();
		await vi.waitFor(() => expect(f.send).toHaveBeenCalledTimes(2));

		const [result] = f.send.mock.calls[0];
		expect(result).toMatchObject({
			type: "response.item.create", item: { type: "function_call_output", call_id: "call" },
		});
		if (result.type !== "response.item.create" || result.item.type !== "function_call_output") throw new Error("Expected a tool result");
		expect(JSON.parse(result.item.output as string)).toEqual({
			status: "found", sources: [{ id: "equipment", title: fragment.heading, locator: "h2", href: fragment.wikiRawPath, excerpt: fragment.content }],
		});
		expect(f.send).toHaveBeenLastCalledWith({ type: "response.create" });
		expect(f.search).toHaveBeenCalledExactlyOnceWith("備品貸出期間");
		f.begin("continuation");
		f.call("search_knowledge", '{"query":"備品貸出期間"}');
		f.done("continuation");
		expect(f.send).toHaveBeenCalledTimes(2);
		expect(f.service.getSnapshot("user", session.sessionId)).toMatchObject({
			busy: false,
			activity: [{ kind: "search", status: "done", sources: [{ href: fragment.wikiRawPath }] }],
		});
		f.handlers().onClose();
	});

	it("passes validated draft fields and handles empty or failed search and out-of-scope tool requests", async () => {
		const f = fixture();
		const session = await f.start();
		expect(f.service.getConfig().browserDemoEnabled).toBe(true);
		f.search.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error("search error"));
		f.begin();
		f.call("create_demo_draft", '{"title":" 会議用マイク ","category":"equipment"}', "draft");
		f.call("search_knowledge", '{"query":"no evidence"}', "empty");
		f.call("search_knowledge", '{"query":"error"}', "failed");
		f.call("create_demo_draft", '{"title":"会議用マイク","category":"equipment","url":"https://example.com"}', "extra");
		f.call("browser_script", '{"script":"unrecognized tool"}', "unknown");
		f.done();
		await vi.waitFor(() => expect(f.send).toHaveBeenCalledTimes(6));
		expect(f.browserDemo.createDraft).toHaveBeenCalledExactlyOnceWith(demoId, { title: "会議用マイク", category: "equipment" }, expect.any(AbortSignal));
		const outputs = f.send.mock.calls.slice(0, -1).map(([outbound]) =>
			outbound.type === "response.item.create" && outbound.item.type === "function_call_output"
				? JSON.parse(outbound.item.output as string).status : "",
		);
		expect(outputs).toEqual(["draft_created", "no_evidence", "error", "error", "error"]);
		expect(f.service.getSnapshot("user", session.sessionId).activity.map(({ id, status }) => [id, status])).toEqual([
			["draft", "done"], ["empty", "done"], ["failed", "error"], ["extra", "error"],
		]);
		f.handlers().onClose();
	});

	it("rejects browser actions when the tool is unavailable and marks interrupted responses", async () => {
		const f = fixture(false);
		const session = await f.start();
		f.begin();
		f.call("create_demo_draft", '{"title":"会議用マイク","category":"equipment"}', "disabled");
		f.done();
		await vi.waitFor(() => expect(f.send).toHaveBeenCalledTimes(2));
		expect(f.browserDemo.createDraft).not.toHaveBeenCalled();
		f.begin("failed");
		f.call("search_knowledge", '{"query":"do not execute"}');
		f.done("failed", "response.failed");
		expect(f.search).not.toHaveBeenCalled();
		expect(f.service.getSnapshot("user", session.sessionId)).toMatchObject({ busy: false, error: "Live の応答が途中で終了しました。" });
		f.handlers().onClose();
	});

	it("returns current ledger data separately from the wiki and reports a rejected draft", async () => {
		const f = fixture();
		const { sessionId } = await f.start();
		expect(f.create.mock.calls[0][0].session).toMatchObject({
			delegation: { responses: { tools: [
				{ name: "search_knowledge" },
				{ name: "inspect_demo_ledger" },
				{ name: "create_demo_draft" },
			] } },
		});
		f.begin("inspect");
		f.call("inspect_demo_ledger", "{}", "read-ledger");
		f.done("inspect");
		await vi.waitFor(() => expect(f.send).toHaveBeenCalledTimes(2));
		expect(f.browserDemo.inspect).toHaveBeenCalledExactlyOnceWith(demoId, expect.any(AbortSignal));
		expect(f.browserDemo.createDraft).not.toHaveBeenCalled();
		expect(f.search).not.toHaveBeenCalled();
		expect(f.send).toHaveBeenNthCalledWith(1, {
			type: "response.item.create",
			item: {
				type: "function_call_output", call_id: "read-ledger",
				output: JSON.stringify({ status: "ledger_read", items: ledger }),
			},
		});

		f.browserDemo.createDraft.mockResolvedValueOnce({
			status: "equipment_unavailable", equipment: "プロジェクター", availability: "予約済み",
		});
		f.begin("draft");
		f.call("create_demo_draft", '{"title":"設計レビュー用","category":"equipment","equipmentId":"projector"}', "reject-draft");
		f.done("draft");
		await vi.waitFor(() => expect(f.send).toHaveBeenCalledTimes(4));
		expect(f.service.getSnapshot("user", sessionId).activity).toEqual([
			{ id: "read-ledger", kind: "browser", status: "done", summary: "台帳で備品の空きを確認" },
			{ id: "reject-draft", kind: "browser", status: "error", summary: "「プロジェクター」は予約済みです。下書きの作成を見送りました。" },
		]);
		f.handlers().onClose();
	});

	it("protects session ownership, rejects concurrent sends, and cancels a pending tool on stop", async () => {
		const f = fixture();
		const { sessionId } = await f.start();
		await expect(f.start()).rejects.toMatchObject({ status: 409 });
		expect(() => f.service.getSnapshot("someone-else", sessionId)).toThrow("見つかりません");
		expect(() => f.service.stop("user", "wrong-id")).toThrow("見つかりません");

		f.service.sendMessage("user", sessionId, "こんにちは");
		expect(f.send).toHaveBeenNthCalledWith(1, {
			type: "response.item.create", item: { type: "message", role: "user", content: [{ type: "input_text", text: "こんにちは" }] },
		});
		expect(() => f.service.sendMessage("user", sessionId, "まだですか")).toThrow("処理中");
		f.handlers().onError("responses_validation_failed");
		expect(f.service.getSnapshot("user", sessionId).error).toContain("LIVE_RESPONSES_MODEL");
		f.handlers().onError("other");
		expect(f.service.getSnapshot("user", sessionId).error).toContain("続けられません");

		const search = Promise.withResolvers<typeof fragment[]>();
		f.search.mockReturnValueOnce(search.promise);
		f.begin();
		f.call("search_knowledge", '{"query":"備品貸出期間"}');
		f.done();
		f.service.stop("user", sessionId);
		f.service.stop("user", sessionId);
		f.begin("late");
		expect(() => f.service.sendMessage("user", sessionId, "まだですか")).toThrow("処理中");
		search.resolve([fragment]);
		await search.promise;
		expect(f.send.mock.calls.map(([value]) => value.type)).toEqual(["response.item.create", "response.create", "session.close"]);
		f.handlers().onClose();
		f.handlers().onClose();
		expect(f.close).toHaveBeenCalledOnce();
	});

	it("reports an expired OpenAI key without exposing upstream error details", async () => {
		const f = fixture();
		f.create.mockRejectedValueOnce(new AuthenticationError(401, {
			code: "expired_secret_key", message: "Internal provider details",
		}, undefined, new Headers()));
		await expect(f.start()).rejects.toMatchObject({
			status: 502,
			message: "OpenAI API キーの有効期限が切れています。新しいプロジェクト API キーに更新してください。",
		});
		expect(f.attach).not.toHaveBeenCalled();
		const { sessionId } = await f.start();
		f.service.stop("user", sessionId);
		expect(f.send).toHaveBeenCalledWith({ type: "session.close" });
		f.handlers().onClose();
		expect(f.close).toHaveBeenCalledOnce();
	});

	it("exposes disabled configuration and recovers after an upstream start fails", async () => {
		const f = fixture();
		const disabled = new LiveSessionService({ responsesModel: "test", search: f.search });
		expect(disabled.getConfig()).toEqual({ enabled: false, browserDemoEnabled: false });
		await expect(disabled.start("user", input, new AbortController().signal)).rejects.toMatchObject({ status: 503 });
		f.create.mockRejectedValueOnce(new Error("provider unavailable"));
		await expect(f.start()).rejects.toMatchObject({ status: 502 });
		const cancel = new AbortController();
		const start = f.start(cancel.signal);
		cancel.abort();
		await expect(start).rejects.toMatchObject({ status: 502 });
		expect(f.send).toHaveBeenCalledWith({ type: "session.close" });
		f.handlers().onClose();
		await expect(f.start()).resolves.toHaveProperty("sessionId");
		f.attach.mock.calls[1][1].onClose();
	});

	it("returns tool errors for oversized input and finishes a typed turn with no delegation ID", async () => {
		const f = fixture();
		const { sessionId } = await f.start();
		f.search.mockResolvedValueOnce([
			{ ...fragment, id: "slug", heading: null, wikiSlug: "demo/guide", wikiRawPath: null },
			{ ...fragment, id: "filename", heading: null, wikiRawPath: null },
			{ ...fragment, id: "untitled", heading: null, sourceUri: "" },
		]);
		f.service.sendMessage("user", sessionId, "資料を見せて");
		f.event({ type: "response.created", response: { id: "typed" } }, null);
		f.event({ type: "response.output_item.done", item: {
			type: "function_call", call_id: "typed-search", name: "search_knowledge", arguments: '{"query":"貸出"}',
		} }, null);
		f.event({ type: "response.completed", response: { id: "typed" } }, null);
		await vi.waitFor(() => expect(f.send).toHaveBeenCalledTimes(4));
		expect(f.service.getSnapshot("user", sessionId).activity[0].sources?.map(({ title }) => title))
			.toEqual(["demo/guide", "equipment.md", "登録資料"]);

		f.begin();
		f.call("search_knowledge", " ".repeat(16_001));
		f.done();
		await vi.waitFor(() => expect(f.send).toHaveBeenCalledTimes(6));
		expect(f.search).toHaveBeenCalledOnce();
		expect(f.service.getSnapshot("user", sessionId).activity[1]).toMatchObject({ status: "error" });
		f.handlers().onClose();
	});

	it("disposes the sideband when its session closes and forces cleanup after the expiry deadline", async () => {
		vi.useFakeTimers();
		try {
			const f = fixture();
			const session = await f.start();
			f.handlers().onEvent({ type: "session.closed" } as Parameters<ReturnType<typeof f.handlers>["onEvent"]>[0]);
			expect(() => f.service.getSnapshot("user", session.sessionId)).toThrow("見つかりません");
			expect(f.close).toHaveBeenCalledOnce();

			const next = await f.start();
			await vi.advanceTimersByTimeAsync(30 * 60_000);
			expect(f.send).toHaveBeenLastCalledWith({ type: "session.close" });
			await vi.advanceTimersByTimeAsync(12_000);
			expect(f.close).toHaveBeenCalledTimes(2);
			expect(() => f.service.getSnapshot("user", next.sessionId)).toThrow("見つかりません");
		} finally {
			vi.useRealTimers();
		}
	});

	it("ends the session if the model keeps requesting actions", async () => {
		const f = fixture();
		const { sessionId } = await f.start();
		f.begin();
		for (let index = 0; index < 41; index += 1) f.call("unavailable", "{}", "call-" + index);
		f.done();
		await vi.waitFor(() => expect(f.send).toHaveBeenCalledTimes(41));
		expect(f.send).toHaveBeenLastCalledWith({ type: "session.close" });
		expect(f.service.getSnapshot("user", sessionId).error).toContain("操作の上限");
		f.handlers().onClose();
	});
});
