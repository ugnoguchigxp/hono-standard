import { Hono } from "hono";
import { expect, it, vi } from "vitest";
import { HttpError } from "../app/http-error";
import { LiveSessionService } from "../modules/live/live-session.service";
import type { LiveProvider } from "../providers/OpenAiLiveProvider";
import { createLiveRoute } from "./live.route";

it("validates and scopes Live signaling, activity, typed input and stop to the caller", async () => {
	const send = vi.fn();
	const provider: LiveProvider = {
		create: async () => ({ session: { id: "live_private_id" }, transport: { type: "webrtc", sdp: "v=0\r\nanswer" } }),
		attach: () => ({ ready: Promise.resolve(), send, close: vi.fn() }),
	};
	const service = new LiveSessionService({ provider, responsesModel: "test-model", search: vi.fn() });
	const app = new Hono()
		.onError((error, c) => error instanceof HttpError
			? c.json({ message: error.message }, error.status as 404)
			: c.text("Unexpected error", 500))
		.use("*", async (c, next) => {
			c.set("authUser", { userId: c.req.header("x-fixture-user") ?? "owner", email: "owner@example.test", role: "member" });
			await next();
		})
		.route("/api/live", createLiveRoute(service));
	const json = (body: unknown) => ({
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});

	const config = await app.request("/api/live/config");
	expect(await config.json()).toEqual({ enabled: true, browserDemoEnabled: false });
	expect(config.headers.get("cache-control")).toBe("no-store");
	expect((await app.request("/api/live/sessions", json({ sdp: "invalid" }))).status).toBe(400);
	const created = await app.request("/api/live/sessions", json({ sdp: "v=0\r\no=offer" }));
	expect(created.status).toBe(201);
	const answer = await created.json();
	expect(answer).toEqual({ sessionId: expect.any(String), sdp: "v=0\r\nanswer" });
	const sessionPath = "/api/live/sessions/" + answer.sessionId;
	expect(await (await app.request(sessionPath)).json()).toEqual({ busy: false, activity: [], error: null });
	expect((await app.request(sessionPath, { headers: { "x-fixture-user": "other" } })).status).toBe(404);
	expect((await app.request(sessionPath + "/messages", json({ text: " " }))).status).toBe(400);
	expect((await app.request(sessionPath + "/messages", json({ text: "  備品貸出期間  " }))).status).toBe(202);
	expect(send.mock.calls).toEqual([
		[{ type: "response.item.create", item: { type: "message", role: "user", content: [{ type: "input_text", text: "備品貸出期間" }] } }],
		[{ type: "response.create" }],
	]);
	expect((await app.request(sessionPath, { method: "DELETE" })).status).toBe(202);
	expect(send).toHaveBeenLastCalledWith({ type: "session.close" });
});
