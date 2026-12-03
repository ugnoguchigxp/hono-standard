import OpenAI from "openai";
import type {
	LiveCreateParams,
	LiveCreateResponse,
} from "openai/resources/live/live";
import type {
	SidebandClientEvent,
	SidebandServerEvent,
} from "openai/resources/live/sideband/sideband";
import { SidebandWS } from "openai/resources/live/sideband/ws";

export type LiveSideband = {
	ready: Promise<void>;
	send(event: SidebandClientEvent): void;
	close(): void;
};

export type LiveProvider = {
	create(
		params: LiveCreateParams,
		signal: AbortSignal,
	): Promise<LiveCreateResponse>;
	attach(
		sessionId: string,
		handlers: {
			onEvent(event: SidebandServerEvent): void;
			onError(code?: string | null): void;
			onClose(): void;
		},
	): LiveSideband;
};

export function createOpenAiLiveProvider(apiKey: string): LiveProvider {
	const client = new OpenAI({
		apiKey,
		baseURL: "https://api.openai.com/v1",
		maxRetries: 0,
		timeout: 20_000,
	});

	return {
		create: (params, signal) => client.live.create(params, { signal }),
		attach(sessionId, handlers) {
			const socket = new SidebandWS(
				client,
				{ session_id: sessionId },
				{
					handshakeTimeout: 8_000,
					maxPayload: 2 * 1024 * 1024,
				},
			);
			const { promise: ready, resolve, reject } = Promise.withResolvers<void>();
			socket.socket.once("open", resolve);
			socket.on("event", handlers.onEvent);
			socket.on("error", (error) => {
				if (error.error) handlers.onError(error.error.error.code);
			});
			socket.on("close", () => {
				reject(new Error("Live sideband connection closed."));
				handlers.onClose();
			});

			return {
				ready,
				send: (event) => socket.send(event),
				close: () => socket.close(),
			};
		},
	};
}
