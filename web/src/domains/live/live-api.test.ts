import { expect, it, vi } from "vitest";
import { createLiveSession, endLiveSession, getLiveConfig, readLiveSession, sendLiveMessage } from "./live-api";

it("uses the shared authenticated transport with JSON bodies, abort signals and keepalive on navigation", async () => {
	const fetch = vi.fn(async () => Response.json({ ok: true }));
	vi.stubGlobal("fetch", fetch);
	try {
		const signal = new AbortController().signal;
		await getLiveConfig(signal);
		await createLiveSession({ sdp: "v=0" }, signal);
		await readLiveSession("session", signal);
		await sendLiveMessage("session", "質問", signal);
		await endLiveSession("session");
		await endLiveSession("session", true);
		expect(fetch.mock.calls).toEqual([
			["/api/live/config", expect.objectContaining({ signal, credentials: "include" })],
			["/api/live/sessions", expect.objectContaining({ method: "POST", body: '{"sdp":"v=0"}', signal })],
			["/api/live/sessions/session", expect.objectContaining({ signal })],
			["/api/live/sessions/session/messages", expect.objectContaining({ method: "POST", body: '{"text":"質問"}', signal })],
			["/api/live/sessions/session", expect.objectContaining({ method: "DELETE", keepalive: false })],
			["/api/live/sessions/session", expect.objectContaining({ method: "DELETE", keepalive: true })],
		]);
	} finally {
		vi.unstubAllGlobals();
	}
});
