import { createLiveSession } from "./live-api";
import { type LiveRtcEvent, parseLiveRtcEvent } from "./transcript";

function waitForIce(
	peer: RTCPeerConnection,
	signal: AbortSignal,
): Promise<void> {
	signal.throwIfAborted();
	if (peer.iceGatheringState === "complete") return Promise.resolve();

	return new Promise((resolve, reject) => {
		function cleanUp() {
			peer.removeEventListener("icegatheringstatechange", onIceState);
			signal.removeEventListener("abort", onAbort);
		}
		function onAbort() {
			cleanUp();
			reject(signal.reason);
		}
		function onIceState() {
			if (peer.iceGatheringState !== "complete") return;
			cleanUp();
			resolve();
		}
		peer.addEventListener("icegatheringstatechange", onIceState);
		signal.addEventListener("abort", onAbort, { once: true });
		onIceState();
	});
}

export async function connectLiveRtc(options: {
	audio: HTMLAudioElement;
	demoId?: string;
	signal: AbortSignal;
	onSessionId(id: string): void;
	onEvent(event: LiveRtcEvent): void;
	onDisconnect(): void;
	onPlaybackBlocked(): void;
}): Promise<MediaStream> {
	const { audio, signal } = options;
	if (
		!navigator.mediaDevices?.getUserMedia ||
		typeof RTCPeerConnection === "undefined"
	) {
		throw new Error(
			"音声会話には HTTPS または localhost で開いた WebRTC 対応ブラウザが必要です。",
		);
	}
	const peer = new RTCPeerConnection();
	let microphone: MediaStream | undefined;
	const channel = peer.createDataChannel("oai-events");
	signal.addEventListener(
		"abort",
		() => {
			for (const track of microphone?.getTracks() ?? []) track.stop();
			channel.close();
			peer.close();
			audio.srcObject = null;
		},
		{ once: true },
	);
	channel.addEventListener("message", ({ data }) => {
		if (signal.aborted || typeof data !== "string") return;
		const event = parseLiveRtcEvent(data);
		if (event) options.onEvent(event);
	});
	channel.addEventListener("close", () => {
		if (!signal.aborted) options.onDisconnect();
	});
	peer.addEventListener("connectionstatechange", () => {
		if (!signal.aborted && peer.connectionState === "failed")
			options.onDisconnect();
	});
	peer.addEventListener("track", ({ streams, track }) => {
		if (signal.aborted) return;
		audio.srcObject = streams[0] ?? new MediaStream([track]);
		void audio.play().catch(() => {
			if (!signal.aborted) options.onPlaybackBlocked();
		});
	});

	microphone = await navigator.mediaDevices.getUserMedia({
		audio: { echoCancellation: true, noiseSuppression: true },
	});
	if (signal.aborted) {
		for (const track of microphone.getTracks()) track.stop();
		signal.throwIfAborted();
	}
	for (const track of microphone.getAudioTracks())
		peer.addTrack(track, microphone);

	await peer.setLocalDescription(await peer.createOffer());
	await waitForIce(peer, signal);
	const sdp = peer.localDescription?.sdp;
	if (!sdp) throw new Error("音声接続を準備できませんでした。");
	const answer = await createLiveSession(
		{ sdp, demoId: options.demoId },
		signal,
	);
	options.onSessionId(answer.sessionId);
	signal.throwIfAborted();
	await peer.setRemoteDescription({ type: "answer", sdp: answer.sdp });
	return microphone;
}
