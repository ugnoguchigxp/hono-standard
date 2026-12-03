import { useEffect, useRef, useState } from "react";
import type { LiveActivity } from "../../../../shared/schemas/live.schema";
import { endLiveSession, readLiveSession, sendLiveMessage } from "./live-api";
import { connectLiveRtc } from "./rtc";
import type { TranscriptFragment } from "./transcript";

type Phase = "idle" | "connecting" | "live" | "ending";
type ActiveSession = {
	abort: AbortController;
	id?: string;
	microphone?: MediaStream;
	timer?: number;
	startedAt: number;
	ending: boolean;
};

function release(session: ActiveSession) {
	window.clearTimeout(session.timer);
	session.abort.abort();
}

export function useLiveSession() {
	const active = useRef<ActiveSession | null>(null);
	const [id, setId] = useState<string>();
	const [phase, setPhase] = useState<Phase>("idle");
	const [fragments, setFragments] = useState<TranscriptFragment[]>([]);
	const [activity, setActivity] = useState<LiveActivity[]>([]);
	const [error, setError] = useState<string | null>(null);
	const [toolError, setToolError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const [playbackBlocked, setPlaybackBlocked] = useState(false);

	const finish = (session: ActiveSession, message?: string) => {
		if (active.current !== session) return;
		active.current = null;
		release(session);
		if (message && session.id && !session.ending) {
			void endLiveSession(session.id, true).catch(() => undefined);
		}
		setPhase("idle");
		setId(undefined);
		setBusy(false);
		setPlaybackBlocked(false);
		if (message) setError(message);
	};

	useEffect(
		() => () => {
			const session = active.current;
			active.current = null;
			if (!session) return;
			release(session);
			if (session.id && !session.ending) {
				void endLiveSession(session.id, true).catch(() => undefined);
			}
		},
		[],
	);

	useEffect(() => {
		if (!id) return;
		const request = new AbortController();
		let timer: number | undefined;
		const poll = async () => {
			try {
				const snapshot = await readLiveSession(id, request.signal);
				if (request.signal.aborted) return;
				setActivity(snapshot.activity);
				setBusy(snapshot.busy);
				setToolError(snapshot.error);
			} catch {
				if (!request.signal.aborted && !active.current?.ending) {
					setToolError("検索・操作履歴を取得できませんでした。");
				}
			} finally {
				if (!request.signal.aborted) timer = window.setTimeout(poll, 1_500);
			}
		};
		void poll();
		return () => {
			request.abort();
			window.clearTimeout(timer);
		};
	}, [id]);

	const start = async (audio: HTMLAudioElement, demoId?: string) => {
		if (active.current) return;
		const session: ActiveSession = {
			abort: new AbortController(),
			startedAt: performance.now(),
			ending: false,
		};
		active.current = session;
		setPhase("connecting");
		setFragments([]);
		setActivity([]);
		setError(null);
		setToolError(null);
		session.timer = window.setTimeout(() => {
			finish(
				session,
				"音声の接続に時間がかかっています。もう一度お試しください。",
			);
		}, 40_000);

		try {
			session.microphone = await connectLiveRtc({
				audio,
				demoId,
				signal: session.abort.signal,
				onSessionId: (sessionId) => {
					session.id = sessionId;
					if (active.current === session) {
						setId(sessionId);
					} else {
						void endLiveSession(sessionId, true).catch(() => undefined);
					}
				},
				onEvent: (event) => {
					if (event.type === "transcript") {
						setFragments((previous) => [...previous, event.fragment]);
					} else if (event.type === "started") {
						window.clearTimeout(session.timer);
						session.startedAt = performance.now();
						setPhase("live");
					} else {
						finish(session);
					}
				},
				onPlaybackBlocked: () => setPlaybackBlocked(true),
				onDisconnect: () => finish(session, "音声接続が終了しました。"),
			});
		} catch (failure) {
			const message =
				failure instanceof DOMException && failure.name === "NotAllowedError"
					? "ブラウザでマイクの使用を許可してください。"
					: failure instanceof Error
						? failure.message
						: "音声接続を開始できませんでした。";
			finish(session, message);
		}
	};

	const stop = () => {
		const session = active.current;
		if (!session || session.ending) return;
		if (!session.id || phase === "connecting") {
			if (session.id)
				void endLiveSession(session.id, true).catch(() => undefined);
			finish(session);
			return;
		}
		session.ending = true;
		for (const track of session.microphone?.getAudioTracks() ?? [])
			track.enabled = false;
		setPhase("ending");
		session.timer = window.setTimeout(() => {
			finish(session, "音声接続の終了を確認できませんでした。");
		}, 12_000);
		void endLiveSession(session.id).catch(() =>
			finish(session, "音声接続の終了を確認できませんでした。"),
		);
	};

	const send = async (text: string): Promise<boolean> => {
		const session = active.current;
		if (!session?.id || session.ending) return false;
		const time = performance.now() - session.startedAt;
		try {
			await sendLiveMessage(session.id, text, session.abort.signal);
			if (active.current !== session) return false;
			setFragments((previous) => [
				...previous,
				{
					id: crypto.randomUUID(),
					role: "user",
					text,
					start: time,
					end: time,
					typed: true,
				},
			]);
			setBusy(true);
			setError(null);
			return true;
		} catch (failure) {
			if (active.current === session) {
				setError(
					failure instanceof Error
						? failure.message
						: "メッセージを送信できませんでした。",
				);
			}
			return false;
		}
	};

	return {
		phase,
		fragments,
		activity,
		error,
		toolError,
		busy,
		playbackBlocked,
		confirmPlayback: () => setPlaybackBlocked(false),
		start,
		stop,
		send,
	};
}
