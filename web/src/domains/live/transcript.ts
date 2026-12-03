import { z } from "zod";

const transcriptSchema = z.object({
	type: z.enum([
		"session.input_transcript.delta",
		"session.output_transcript.delta",
	]),
	event_id: z.string(),
	delta: z.string(),
	start_ms: z.number(),
	end_ms: z.number(),
});

export type TranscriptFragment = {
	id: string;
	role: "user" | "assistant";
	text: string;
	start: number;
	end: number;
	typed?: true;
};

export type LiveRtcEvent =
	| { type: "started" | "closed" }
	| { type: "transcript"; fragment: TranscriptFragment };

const lifecycleSchema = z.object({
	type: z.enum(["session.started", "session.closed"]),
});

export function parseLiveRtcEvent(value: string): LiveRtcEvent | null {
	try {
		const payload: unknown = JSON.parse(value);
		const lifecycle = lifecycleSchema.safeParse(payload);
		if (lifecycle.success) {
			return {
				type: lifecycle.data.type === "session.started" ? "started" : "closed",
			};
		}
		const transcript = transcriptSchema.safeParse(payload);
		if (!transcript.success) return null;
		const { type, event_id, delta, start_ms, end_ms } = transcript.data;
		return {
			type: "transcript",
			fragment: {
				id: event_id,
				role: type === "session.input_transcript.delta" ? "user" : "assistant",
				text: delta,
				start: start_ms,
				end: end_ms,
			},
		};
	} catch {
		return null;
	}
}

export function groupTranscript(
	fragments: TranscriptFragment[],
): TranscriptFragment[] {
	const turns: TranscriptFragment[] = [];
	const unique = new Map(fragments.map((fragment) => [fragment.id, fragment]));
	for (const fragment of Array.from(unique.values()).sort(
		(a, b) => a.start - b.start,
	)) {
		const last = turns.at(-1);
		if (
			last &&
			!last.typed &&
			!fragment.typed &&
			last.role === fragment.role &&
			fragment.start - last.end < 1_000
		) {
			last.text += fragment.text;
			last.end = Math.max(last.end, fragment.end);
		} else {
			turns.push({ ...fragment });
		}
	}
	return turns;
}
