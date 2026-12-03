import { expect, it } from "vitest";
import { groupTranscript, parseLiveRtcEvent, type TranscriptFragment } from "./transcript";

it("parses both speaker streams, preserving provider offsets and exact text", () => {
	const base = { event_id: "event", delta: " text ", start_ms: 10, end_ms: 20 };
	expect(parseLiveRtcEvent(JSON.stringify({ ...base, type: "session.input_transcript.delta" }))).toEqual({
		type: "transcript", fragment: { id: "event", role: "user", text: " text ", start: 10, end: 20 },
	});
	expect(parseLiveRtcEvent(JSON.stringify({ ...base, type: "session.output_transcript.delta" }))).toMatchObject({
		fragment: { role: "assistant" },
	});
	expect(parseLiveRtcEvent('{"type":"session.started"}')).toEqual({ type: "started" });
	expect(parseLiveRtcEvent('{"type":"session.closed"}')).toEqual({ type: "closed" });
	expect(parseLiveRtcEvent('{"type":"session.output_transcript.delta"}')).toBeNull();
	expect(parseLiveRtcEvent("broken JSON")).toBeNull();
});

it("orders partial fragments by time, deduplicates events, and preserves interruptions and typed turns", () => {
	const fragments: TranscriptFragment[] = [
		{ id: "u2", role: "user", text: "ですか", start: 250, end: 320 },
		{ id: "u1", role: "user", text: "何日", start: 100, end: 240 },
		{ id: "a1", role: "assistant", text: "7日", start: 315, end: 400 },
		{ id: "u2", role: "user", text: "ですか", start: 250, end: 320 },
		{ id: "a2", role: "assistant", text: "間です", start: 400, end: 550 },
		{ id: "u3", role: "user", text: "再確認", start: 550, end: 550, typed: true },
		{ id: "u4", role: "user", text: "お願いします", start: 550, end: 600 },
		{ id: "u5", role: "user", text: "続けて", start: 1700, end: 1750 },
		{ id: "u6", role: "user", text: "調べて", start: 1800, end: 1800, typed: true },
	];

	expect(groupTranscript(fragments).map(({ role, text }) => [role, text])).toEqual([
		["user", "何日ですか"],
		["assistant", "7日間です"],
		["user", "再確認"],
		["user", "お願いします"],
		["user", "続けて"],
		["user", "調べて"],
	]);
	expect(fragments[1].text).toBe("何日");
});
