import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import {
	createMemoryHistory,
	createRootRoute,
	createRouter,
	RouterProvider,
} from "@tanstack/react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as api from "./live-api";
import LiveDemo, { LiveDemoForm } from "./live-demo";
import LiveDomain from "./live-domain";

vi.mock("./live-api");

const demoId = "9ec2ced2-2673-4599-a84f-85421d71b76f";
const answer = { sessionId: demoId, sdp: "v=0\r\nanswer" };
const stopTrack = vi.fn();
const track = { enabled: true, stop: stopTrack };
const microphone = { getTracks: () => [track], getAudioTracks: () => [track] };
const getUserMedia = vi.fn();
let peer: FakePeer;

class FakePeer extends EventTarget {
	readonly channel = new EventTarget();
	readonly close = vi.fn();
	readonly addTrack = vi.fn();
	readonly setRemoteDescription = vi.fn();
	localDescription: { sdp: string } | null = null;
	iceGatheringState = "gathering";
	connectionState = "new";

	constructor() {
		super();
		peer = this;
	}

	createDataChannel = () => Object.assign(this.channel, { close: vi.fn() });

	createOffer = async () => ({ sdp: "v=0\r\noffer" });

	async setLocalDescription(description: { sdp: string }) {
		this.localDescription = description;
	}

	finishIce = () => {
		this.iceGatheringState = "complete";
		this.dispatchEvent(new Event("icegatheringstatechange"));
	};

	sendEvent = (event: unknown) =>
		this.channel.dispatchEvent(
			new MessageEvent("message", { data: JSON.stringify(event) }),
		);
}

beforeEach(() => {
	vi.resetAllMocks();
	vi.stubGlobal("RTCPeerConnection", FakePeer);
	Object.defineProperty(navigator, "mediaDevices", {
		value: { getUserMedia },
		configurable: true,
	});
	getUserMedia.mockResolvedValue(microphone);
	track.enabled = true;
	vi.mocked(api.getLiveConfig).mockResolvedValue({
		enabled: true,
		browserDemoEnabled: true,
	});
	vi.mocked(api.createLiveSession).mockResolvedValue(answer);
	vi.mocked(api.endLiveSession).mockResolvedValue({ ok: true });
	vi.mocked(api.sendLiveMessage).mockResolvedValue({ ok: true });
	vi.mocked(api.readLiveSession).mockResolvedValue({
		busy: false,
		error: null,
		activity: [],
	});
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	Reflect.deleteProperty(navigator, "mediaDevices");
});

async function requestAudio() {
	const button = screen.getByRole("button", { name: "音声を開始" });
	await waitFor(() => expect(button).toBeEnabled());
	fireEvent.click(button);
	await waitFor(() => expect(peer.localDescription).not.toBeNull());
}

async function startAudio() {
	await requestAudio();
	act(peer.finishIce);
	await waitFor(() =>
		expect(peer.setRemoteDescription).toHaveBeenCalledWith({
			type: "answer",
			sdp: answer.sdp,
		}),
	);
	act(() => {
		peer.sendEvent({ type: "session.started" });
	});
}

it("shows both speakers, sources, typed messages and the scoped demo link, then releases the mic", async () => {
	vi.mocked(api.readLiveSession).mockResolvedValue({
		busy: false,
		error: null,
		activity: [
			{
				id: "call",
				kind: "search",
				status: "done",
				summary: "2件の資料箇所を参照",
				sources: [
					{
						id: "guide",
						title: "備品貸出ガイド",
						locator: "h2",
						href: "/api/sources/pages/demo/equipment/raw",
					},
					{ id: "other", title: "補足", locator: "h3", href: null },
				],
			},
		],
	});
	const play = vi
		.spyOn(HTMLMediaElement.prototype, "play")
		.mockRejectedValue(new Error("blocked"));
	const { container } = render(<LiveDomain />);
	await requestAudio();
	expect(api.createLiveSession).not.toHaveBeenCalled();
	const link = screen.getByRole("link", { name: "操作先を開く" });
	const url = new URL((link as HTMLAnchorElement).href);
	expect(url.pathname).toBe("/live/demo");
	expect(link).toHaveAttribute("target", "_blank");
	expect(
		screen.getByRole("list", { name: "備品貸出デモで試す質問" }),
	).toHaveTextContent("設計レビュー用");
	act(peer.finishIce);
	await waitFor(() => expect(peer.setRemoteDescription).toHaveBeenCalled());
	expect(api.createLiveSession).toHaveBeenCalledWith(
		{ sdp: "v=0\r\noffer", demoId: url.hash.slice(1) },
		expect.any(AbortSignal),
	);
	act(() => {
		peer.channel.dispatchEvent(new MessageEvent("message", { data: 42 }));
		peer.sendEvent({ type: "other" });
		peer.sendEvent({ type: "session.started" });
		peer.sendEvent({
			type: "session.input_transcript.delta",
			event_id: "user",
			delta: "貸出期間は？",
			start_ms: 1,
			end_ms: 10,
		});
		peer.sendEvent({
			type: "session.output_transcript.delta",
			event_id: "assistant",
			delta: "7日間です。",
			start_ms: 10,
			end_ms: 20,
		});
		peer.dispatchEvent(
			Object.assign(new Event("track"), { streams: [microphone] }),
		);
	});
	expect(play).toHaveBeenCalledOnce();
	expect(screen.getByText("貸出期間は？")).toBeInTheDocument();
	expect(screen.getByText("7日間です。")).toBeInTheDocument();
	expect(
		await screen.findByRole("link", { name: "備品貸出ガイド" }),
	).toHaveAttribute("href", "/api/sources/pages/demo/equipment/raw");
	expect(screen.getByText("補足")).toBeInTheDocument();
	const audio = container.querySelector("audio");
	await waitFor(() => expect(audio).toHaveAttribute("controls"));
	if (!audio) throw new Error("audio is missing");
	fireEvent.playing(audio);
	expect(audio).not.toHaveAttribute("controls");
	fireEvent.scroll(screen.getByRole("log"));

	const input = screen.getByRole("textbox", { name: "メッセージ" });
	fireEvent.change(input, { target: { value: "  ありがとう  " } });
	fireEvent.click(screen.getByRole("button", { name: "送信" }));
	expect(await screen.findByText("ありがとう")).toBeInTheDocument();
	expect(api.sendLiveMessage).toHaveBeenCalledWith(
		demoId,
		"ありがとう",
		expect.any(AbortSignal),
	);
	expect(input).toHaveValue("");
	fireEvent.click(screen.getByRole("button", { name: "音声を終了" }));
	expect(screen.getByText("終了処理中")).toBeInTheDocument();
	expect(track.enabled).toBe(false);
	expect(api.endLiveSession).toHaveBeenCalledWith(demoId);
	act(() => {
		peer.sendEvent({ type: "session.closed" });
	});
	expect(screen.getByText("待機中")).toBeInTheDocument();
	expect(stopTrack).toHaveBeenCalledOnce();
	expect(peer.close).toHaveBeenCalledOnce();
	expect(audio.srcObject).toBeNull();
});

it("shows a missing key and a configuration fetch error", async () => {
	vi.mocked(api.getLiveConfig).mockResolvedValueOnce({
		enabled: false,
		browserDemoEnabled: false,
	});
	const { unmount } = render(<LiveDomain />);
	expect(await screen.findByText(/OPENAI_API_KEY/)).toBeInTheDocument();
	expect(screen.getByRole("button", { name: "音声を開始" })).toBeDisabled();
	expect(
		screen.queryByRole("link", { name: "操作先を開く" }),
	).not.toBeInTheDocument();
	unmount();
	vi.mocked(api.getLiveConfig).mockRejectedValueOnce(
		new Error("configuration"),
	);
	render(<LiveDomain />);
	expect(await screen.findByRole("alert")).toHaveTextContent(
		"設定を取得できません",
	);
});

it("recovers after denied microphone permission and cancels an ICE negotiation", async () => {
	getUserMedia.mockRejectedValueOnce(
		new DOMException("denied", "NotAllowedError"),
	);
	render(<LiveDomain />);
	const button = screen.getByRole("button", { name: "音声を開始" });
	await waitFor(() => expect(button).toBeEnabled());
	fireEvent.click(button);
	expect(await screen.findByRole("alert")).toHaveTextContent(
		"マイクの使用を許可",
	);
	await requestAudio();
	fireEvent.click(screen.getByRole("button", { name: "キャンセル" }));
	expect(screen.getByText("待機中")).toBeInTheDocument();
	expect(stopTrack).toHaveBeenCalledOnce();
	expect(api.createLiveSession).not.toHaveBeenCalled();
});

it("keeps rejected input available for retry and cleans up a dropped transport", async () => {
	vi.mocked(api.sendLiveMessage).mockRejectedValueOnce(
		new Error("応答を処理中です。"),
	);
	vi.mocked(api.readLiveSession).mockRejectedValueOnce(
		new Error("temporarily disconnected"),
	);
	render(<LiveDomain />);
	await startAudio();
	expect(
		await screen.findByText("検索・操作履歴を取得できませんでした。"),
	).toBeInTheDocument();
	const input = screen.getByRole("textbox", { name: "メッセージ" });
	fireEvent.change(input, { target: { value: "確認" } });
	fireEvent.click(screen.getByRole("button", { name: "送信" }));
	expect(await screen.findByText("応答を処理中です。")).toBeInTheDocument();
	expect(input).toHaveValue("確認");

	act(() => {
		peer.connectionState = "failed";
		peer.dispatchEvent(new Event("connectionstatechange"));
	});
	expect(screen.getByText("音声接続が終了しました。")).toBeInTheDocument();
	expect(api.endLiveSession).toHaveBeenCalledWith(demoId, true);
	expect(stopTrack).toHaveBeenCalledOnce();
});

it("cleans up a late microphone grant and ends a running session on navigation", async () => {
	const grant = Promise.withResolvers<typeof microphone>();
	getUserMedia.mockReturnValueOnce(grant.promise);
	const { unmount } = render(<LiveDomain />);
	const button = screen.getByRole("button", { name: "音声を開始" });
	await waitFor(() => expect(button).toBeEnabled());
	fireEvent.click(button);
	fireEvent.click(screen.getByRole("button", { name: "キャンセル" }));
	await act(async () => grant.resolve(microphone));
	expect(stopTrack).toHaveBeenCalledOnce();
	expect(api.createLiveSession).not.toHaveBeenCalled();

	await startAudio();
	unmount();
	expect(api.endLiveSession).toHaveBeenCalledWith(demoId, true);
	expect(stopTrack).toHaveBeenCalledTimes(2);
});

it("creates a draft in the visible form and displays the exact title and category", () => {
	render(<LiveDemoForm demoId={demoId} />);
	expect(screen.getByTestId(`live-demo-${demoId}`)).toBeInTheDocument();
	const title = screen.getByRole("textbox", { name: "件名" });
	const category = screen.getByRole("combobox", { name: "カテゴリ" });
	fireEvent.change(title, { target: { value: "会議用マイク" } });
	fireEvent.change(category, { target: { value: "equipment" } });
	fireEvent.click(screen.getByRole("button", { name: "下書きを作成" }));
	expect(screen.getByRole("status")).toHaveTextContent("下書きができました");
	expect(screen.getByTestId("draft-title")).toHaveTextContent("会議用マイク");
	expect(screen.getByTestId("draft-category")).toHaveTextContent("備品貸出");
	expect(screen.getByTestId("draft-equipment")).toHaveTextContent("指定なし");
});

it("saves the available item with a fresh revision and preserves the draft when a reserved item is selected", () => {
	render(<LiveDemoForm demoId={demoId} />);
	const target = screen.getByTestId(`live-demo-${demoId}`);
	expect(screen.getByRole("table", { name: "備品一覧" })).toBeInTheDocument();
	expect(screen.getByTestId("equipment-microphone")).toHaveTextContent(
		"貸出可",
	);
	expect(screen.getByTestId("equipment-projector")).toHaveTextContent(
		"予約済み",
	);
	expect(target).toHaveAttribute("data-draft-revision", "0");

	const title = screen.getByRole("textbox", { name: "件名" });
	const category = screen.getByRole("combobox", { name: "カテゴリ" });
	const equipment = screen.getByRole("combobox", { name: "備品" });
	const save = screen.getByRole("button", { name: "下書きを作成" });
	fireEvent.change(title, { target: { value: "設計レビュー用" } });
	fireEvent.change(category, { target: { value: "equipment" } });
	fireEvent.change(equipment, { target: { value: "microphone" } });
	fireEvent.click(save);
	expect(screen.getByTestId("draft-equipment")).toHaveTextContent(
		"会議用マイク",
	);
	expect(target).toHaveAttribute("data-draft-revision", "1");

	fireEvent.change(equipment, { target: { value: "projector" } });
	fireEvent.click(save);
	expect(screen.getByRole("alert")).toHaveTextContent("プロジェクター");
	expect(screen.getByRole("alert")).toHaveTextContent("予約済み");
	expect(target).toHaveAttribute("data-draft-revision", "1");
	expect(screen.getByTestId("draft-equipment")).toHaveTextContent(
		"会議用マイク",
	);

	fireEvent.change(category, { target: { value: "account" } });
	fireEvent.click(save);
	expect(screen.getByRole("alert")).toHaveTextContent("備品貸出");
	expect(target).toHaveAttribute("data-draft-revision", "1");

	fireEvent.change(category, { target: { value: "equipment" } });
	fireEvent.change(equipment, { target: { value: "microphone" } });
	fireEvent.click(save);
	expect(screen.queryByRole("alert")).not.toBeInTheDocument();
	expect(target).toHaveAttribute("data-draft-revision", "2");
});

it("reads the tab identifier from the router and asks unbound tabs to open from Live", async () => {
	const root = createRootRoute({ component: LiveDemo });
	const router = createRouter({
		routeTree: root,
		history: createMemoryHistory({ initialEntries: [`/#${demoId}`] }),
	});
	const view = render(<RouterProvider router={router} />);
	expect(await screen.findByTestId(`live-demo-${demoId}`)).toBeInTheDocument();
	view.rerender(<LiveDemoForm demoId="unbound" />);
	const form = screen.getByRole("textbox", { name: "件名" }).closest("form");
	if (!form) throw new Error("expected the draft form");
	fireEvent.submit(form);
	expect(screen.getByRole("status")).toHaveTextContent("操作先を開く");
	expect(screen.queryByTestId("draft-title")).not.toBeInTheDocument();
});

it("explains when the browser lacks microphone support or cannot produce an offer", async () => {
	Reflect.deleteProperty(navigator, "mediaDevices");
	render(<LiveDomain />);
	const button = screen.getByRole("button", { name: "音声を開始" });
	await waitFor(() => expect(button).toBeEnabled());
	fireEvent.click(button);
	expect(await screen.findByRole("alert")).toHaveTextContent(
		"WebRTC 対応ブラウザ",
	);

	Object.defineProperty(navigator, "mediaDevices", {
		value: { getUserMedia },
		configurable: true,
	});
	await requestAudio();
	peer.localDescription = null;
	act(peer.finishIce);
	expect(await screen.findByRole("alert")).toHaveTextContent(
		"音声接続を準備できません",
	);
	expect(api.createLiveSession).not.toHaveBeenCalled();
});

it.each(["resolves", "rejects"] as const)(
	"aborts configuration when navigation wins and the request %s later",
	async (outcome) => {
		const config =
			Promise.withResolvers<Awaited<ReturnType<typeof api.getLiveConfig>>>();
		vi.mocked(api.getLiveConfig).mockReturnValueOnce(config.promise);
		const { unmount } = render(<LiveDomain />);
		const signal = vi.mocked(api.getLiveConfig).mock.calls[0][0];
		unmount();
		expect(signal.aborted).toBe(true);
		await act(async () => {
			if (outcome === "resolves")
				config.resolve({ enabled: true, browserDemoEnabled: true });
			else config.reject(new Error("late error"));
		});
	},
);

it("cancels after WebRTC signaling and discards an activity result that arrives after stop", async () => {
	class FastPeer extends FakePeer {
		override iceGatheringState = "complete";
	}
	vi.stubGlobal("RTCPeerConnection", FastPeer);
	vi.mocked(api.getLiveConfig).mockResolvedValue({
		enabled: true,
		browserDemoEnabled: false,
	});
	const activity =
		Promise.withResolvers<Awaited<ReturnType<typeof api.readLiveSession>>>();
	vi.mocked(api.readLiveSession).mockReturnValueOnce(activity.promise);
	const { container } = render(<LiveDomain />);
	await requestAudio();
	await waitFor(() => expect(peer.setRemoteDescription).toHaveBeenCalled());
	expect(
		vi.mocked(api.createLiveSession).mock.calls[0][0].demoId,
	).toBeUndefined();
	fireEvent.click(screen.getByRole("button", { name: "キャンセル" }));
	expect(api.endLiveSession).toHaveBeenCalledWith(demoId, true);
	const pollSignal = vi.mocked(api.readLiveSession).mock.calls[0][1];
	expect(pollSignal.aborted).toBe(true);
	await act(async () =>
		activity.resolve({
			busy: false,
			error: null,
			activity: [
				{ id: "late", kind: "browser", status: "done", summary: "遅れて到着" },
			],
		}),
	);
	expect(screen.queryByText("遅れて到着")).not.toBeInTheDocument();
	act(() => {
		peer.channel.dispatchEvent(new Event("close"));
		peer.sendEvent({ type: "session.started" });
		peer.dispatchEvent(
			Object.assign(new Event("track"), { streams: [microphone] }),
		);
	});
	expect(container.querySelector("audio")?.srcObject).toBeNull();
	expect(stopTrack).toHaveBeenCalledOnce();
});

it("stops an upstream session whose negotiation reply arrives after cancellation", async () => {
	const response = Promise.withResolvers<typeof answer>();
	vi.mocked(api.createLiveSession).mockReturnValueOnce(response.promise);
	render(<LiveDomain />);
	await requestAudio();
	act(peer.finishIce);
	await waitFor(() => expect(api.createLiveSession).toHaveBeenCalledOnce());
	fireEvent.click(screen.getByRole("button", { name: "キャンセル" }));
	await act(async () => response.resolve(answer));
	expect(api.endLiveSession).toHaveBeenCalledWith(demoId, true);
	expect(peer.setRemoteDescription).not.toHaveBeenCalled();
});

it.each(["rejects", "expires"] as const)(
	"releases the microphone when session finalization %s",
	async (outcome) => {
		render(<LiveDomain />);
		await startAudio();
		vi.useFakeTimers();
		try {
			if (outcome === "rejects")
				vi.mocked(api.endLiveSession).mockRejectedValueOnce(
					new Error("unavailable"),
				);
			fireEvent.click(screen.getByRole("button", { name: "音声を終了" }));
			await act(async () =>
				vi.advanceTimersByTimeAsync(outcome === "expires" ? 12_000 : 0),
			);
			expect(screen.getByRole("alert")).toHaveTextContent(
				"終了を確認できません",
			);
			expect(stopTrack).toHaveBeenCalledOnce();
		} finally {
			vi.useRealTimers();
		}
	},
);

it("handles a channel close while playback and a message are pending", async () => {
	const playback = Promise.withResolvers<void>();
	const message = Promise.withResolvers<{ ok: boolean }>();
	vi.mocked(api.sendLiveMessage).mockReturnValueOnce(message.promise);
	const stream = vi.fn();
	vi.stubGlobal(
		"MediaStream",
		class {
			constructor(tracks: unknown[]) {
				stream(tracks);
			}
		},
	);
	vi.spyOn(HTMLMediaElement.prototype, "play").mockReturnValueOnce(
		playback.promise,
	);
	const { container } = render(<LiveDomain />);
	await startAudio();
	const input = screen.getByRole("textbox", { name: "メッセージ" });
	const form = input.closest("form");
	if (!form) throw new Error("expected the message form");
	fireEvent.submit(form);
	expect(api.sendLiveMessage).not.toHaveBeenCalled();
	fireEvent.change(input, { target: { value: "遅い応答" } });
	fireEvent.submit(form);
	act(() => {
		peer.dispatchEvent(new Event("connectionstatechange"));
		peer.dispatchEvent(
			Object.assign(new Event("track"), { streams: [], track }),
		);
		peer.channel.dispatchEvent(new Event("close"));
	});
	await act(async () => {
		playback.reject(new Error("late playback error"));
		message.resolve({ ok: true });
	});
	expect(stream).toHaveBeenCalledWith([track]);
	expect(container.querySelector("audio")).not.toHaveAttribute("controls");
	expect(screen.queryByText("遅い応答")).not.toBeInTheDocument();
	expect(stopTrack).toHaveBeenCalledOnce();
});

it("times out a startup whose microphone promise does not resolve", async () => {
	const grant = Promise.withResolvers<typeof microphone>();
	getUserMedia.mockReturnValueOnce(grant.promise);
	render(<LiveDomain />);
	const start = screen.getByRole("button", { name: "音声を開始" });
	await waitFor(() => expect(start).toBeEnabled());
	vi.useFakeTimers();
	try {
		fireEvent.click(start);
		await act(async () => vi.advanceTimersByTimeAsync(40_000));
		expect(screen.getByRole("alert")).toHaveTextContent(
			"接続に時間がかかっています",
		);
		await act(async () => grant.resolve(microphone));
		expect(stopTrack).toHaveBeenCalledOnce();
	} finally {
		vi.useRealTimers();
	}
});
