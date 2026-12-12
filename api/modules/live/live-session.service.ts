import { createHash, randomUUID } from "node:crypto";
import { AuthenticationError } from "openai";
import type { SidebandServerEvent } from "openai/resources/live/sideband/sideband";
import { z } from "zod";
import type {
	LiveActivity,
	LiveConfig,
	LiveSessionAnswer,
	LiveSessionRequest,
	LiveSessionSnapshot,
} from "../../../shared/schemas/live.schema";
import { HttpError } from "../../app/http-error";
import type {
	LiveProvider,
	LiveSideband,
} from "../../providers/OpenAiLiveProvider";
import {
	type LiveToolDeps,
	liveToolCallSchema,
	liveToolSpecs,
	runLiveTool,
} from "./live-tools";
import {
	liveBackendInstructions,
	liveConversationInstructions,
} from "./system-context";

const lifetimeMs = 30 * 60_000;
const maxToolsPerSession = 40;
const responseIdSchema = z.object({ id: z.string() });

type PendingResponse = {
	id: string;
	calls: Map<string, z.infer<typeof liveToolCallSchema>>;
};

type LiveSession = {
	id: string;
	userId: string;
	demoId?: string;
	cancel: AbortController;
	channel?: LiveSideband;
	deadline?: ReturnType<typeof setTimeout>;
	pending: Map<string, PendingResponse>;
	seenCalls: Set<string>;
	running: number;
	awaitingResponse: boolean;
	activity: LiveActivity[];
	error: string | null;
};

export class LiveSessionService {
	private readonly sessions = new Map<string, LiveSession>();

	constructor(
		private readonly deps: LiveToolDeps & {
			provider?: LiveProvider;
			responsesModel: string;
		},
	) {}

	getConfig(): LiveConfig {
		return {
			enabled: Boolean(this.deps.provider),
			browserDemoEnabled: Boolean(this.deps.provider && this.deps.browserDemo),
		};
	}

	async start(
		userId: string,
		input: LiveSessionRequest,
		signal: AbortSignal,
	): Promise<LiveSessionAnswer> {
		const provider = this.deps.provider;
		if (!provider)
			throw new HttpError(
				503,
				"OPENAI_API_KEY または OPEN_AI_API_KEY を設定してください。",
			);
		if (this.sessions.has(userId)) {
			throw new HttpError(
				409,
				"このアカウントで Live が接続中です。先に会話を終了してください。",
			);
		}
		const demoId = this.deps.browserDemo ? input.demoId : undefined;
		const session: LiveSession = {
			id: randomUUID(),
			userId,
			demoId,
			cancel: new AbortController(),
			pending: new Map(),
			seenCalls: new Set(),
			running: 0,
			awaitingResponse: false,
			activity: [],
			error: null,
		};
		this.sessions.set(userId, session);
		const browserEnabled = Boolean(demoId);

		try {
			const call = await provider.create(
				{
					session: {
						model: "gpt-live-1.1",
						store: false,
						safety_identifier: createHash("sha256")
							.update(userId)
							.digest("hex"),
						instructions: liveConversationInstructions(browserEnabled),
						client: {
							data_channel: {
								allowed_client_events: [],
								allowed_server_events: [
									{ type: "session.started" },
									{ type: "session.closed" },
									{ type: "session.input_transcript.delta" },
									{ type: "session.output_transcript.delta" },
								],
							},
						},
						delegation: {
							type: "responses",
							responses: {
								model: this.deps.responsesModel,
								instructions: liveBackendInstructions,
								tools: liveToolSpecs(browserEnabled),
								tool_choice: "auto",
								parallel_tool_calls: false,
							},
						},
					},
					transport: { type: "webrtc", sdp: input.sdp },
				},
				signal,
			);
			session.channel = provider.attach(call.session.id, {
				onEvent: (event) => this.handleEvent(session, event),
				onError: (code) => {
					session.awaitingResponse = false;
					session.error =
						code === "responses_validation_failed"
							? "Live の応答モデルを利用できません。LIVE_RESPONSES_MODEL を確認してください。"
							: "Live の応答を続けられませんでした。もう一度お試しください。";
				},
				onClose: () => this.dispose(session),
			});
			await session.channel.ready;
			if (signal.aborted) this.close(session);
			signal.throwIfAborted();
			session.deadline = setTimeout(
				() => this.close(session),
				lifetimeMs,
			).unref();
			return { sessionId: session.id, sdp: call.transport.sdp };
		} catch (error) {
			if (!session.cancel.signal.aborted) this.dispose(session);
			if (
				error instanceof AuthenticationError &&
				error.code === "expired_secret_key"
			) {
				throw new HttpError(
					502,
					"OpenAI API キーの有効期限が切れています。新しいプロジェクト API キーに更新してください。",
				);
			}
			throw new HttpError(
				502,
				"GPT-Live に接続できませんでした。API キーとモデルへのアクセスを確認してください。",
			);
		}
	}

	getSnapshot(userId: string, sessionId: string): LiveSessionSnapshot {
		const session = this.find(userId, sessionId);
		return {
			busy: this.isBusy(session),
			error: session.error,
			activity: session.activity,
		};
	}

	sendMessage(userId: string, sessionId: string, text: string): void {
		const session = this.find(userId, sessionId);
		if (session.cancel.signal.aborted || this.isBusy(session)) {
			throw new HttpError(
				409,
				"応答を処理中です。少し待ってから送信してください。",
			);
		}
		session.error = null;
		session.channel?.send({
			type: "response.item.create",
			item: {
				type: "message",
				role: "user",
				content: [{ type: "input_text", text }],
			},
		});
		this.requestResponse(session);
	}

	stop(userId: string, sessionId: string): void {
		this.close(this.find(userId, sessionId));
	}

	private find(userId: string, sessionId: string): LiveSession {
		const session = this.sessions.get(userId);
		if (!session || session.id !== sessionId) {
			throw new HttpError(404, "Live セッションが見つかりません。");
		}
		return session;
	}

	private isBusy(session: LiveSession): boolean {
		return (
			session.awaitingResponse ||
			session.pending.size > 0 ||
			session.running > 0
		);
	}

	private requestResponse(session: LiveSession): void {
		session.awaitingResponse = true;
		session.channel?.send({ type: "response.create" });
	}

	private close(session: LiveSession): void {
		if (session.cancel.signal.aborted) return;
		session.cancel.abort();
		clearTimeout(session.deadline);
		session.deadline = setTimeout(() => this.dispose(session), 12_000).unref();
		session.channel?.send({ type: "session.close" });
	}

	private dispose(session: LiveSession): void {
		if (this.sessions.get(session.userId) !== session) return;
		this.sessions.delete(session.userId);
		session.cancel.abort();
		clearTimeout(session.deadline);
		session.channel?.close();
	}

	private handleEvent(session: LiveSession, event: SidebandServerEvent): void {
		if (event.type === "session.closed") {
			this.dispose(session);
			return;
		}
		if (session.cancel.signal.aborted || event.type !== "response.event")
			return;
		const key = event.delegation_id ?? "";
		const responseEvent = event.event;
		if (responseEvent.type === "response.created") {
			const response = responseIdSchema.safeParse(responseEvent.response);
			if (response.success) {
				session.awaitingResponse = false;
				session.error = null;
				session.pending.set(key, { id: response.data.id, calls: new Map() });
			}
			return;
		}
		const pending = session.pending.get(key);
		if (!pending) return;

		if (responseEvent.type === "response.output_item.done") {
			const call = liveToolCallSchema.safeParse(responseEvent.item);
			if (call.success && !session.seenCalls.has(call.data.call_id)) {
				pending.calls.set(call.data.call_id, call.data);
			}
			return;
		}

		if (
			responseEvent.type === "response.completed" ||
			responseEvent.type === "response.failed" ||
			responseEvent.type === "response.incomplete"
		) {
			const response = responseIdSchema.safeParse(responseEvent.response);
			if (!response.success || response.data.id !== pending.id) return;
			session.pending.delete(key);
			if (responseEvent.type !== "response.completed") {
				session.error = "Live の応答が途中で終了しました。";
			} else if (pending.calls.size) {
				void this.completeTools(session, pending);
			}
		}
	}

	private async completeTools(
		session: LiveSession,
		pending: PendingResponse,
	): Promise<void> {
		session.running += 1;
		try {
			for (const [id, call] of pending.calls) {
				if (session.cancel.signal.aborted) return;
				if (session.seenCalls.has(id)) continue;
				if (session.seenCalls.size >= maxToolsPerSession) {
					session.error =
						"操作の上限に達しました。新しい会話を開始してください。";
					this.close(session);
					return;
				}
				session.seenCalls.add(id);
				const output = await runLiveTool(call, this.deps, {
					demoId: session.demoId,
					signal: session.cancel.signal,
					publish: (activity) => {
						if (session.cancel.signal.aborted) return;
						session.activity = [
							...session.activity.filter((item) => item.id !== id),
							activity,
						];
					},
				});
				if (session.cancel.signal.aborted) return;
				session.channel?.send({
					type: "response.item.create",
					item: {
						type: "function_call_output",
						call_id: id,
						output: JSON.stringify(output),
					},
				});
			}
			this.requestResponse(session);
		} finally {
			session.running -= 1;
		}
	}
}
