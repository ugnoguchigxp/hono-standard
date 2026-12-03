import type {
	LiveConfig,
	LiveSessionAnswer,
	LiveSessionRequest,
	LiveSessionSnapshot,
} from "../../../../shared/schemas/live.schema";
import { requestJson } from "../../api";

const sessionsPath = "/api/live/sessions";

export const getLiveConfig = (signal: AbortSignal) =>
	requestJson<LiveConfig>("/api/live/config", { signal });

export const createLiveSession = (
	body: LiveSessionRequest,
	signal: AbortSignal,
) =>
	requestJson<LiveSessionAnswer>(sessionsPath, {
		method: "POST",
		body,
		signal,
	});

export const readLiveSession = (sessionId: string, signal: AbortSignal) =>
	requestJson<LiveSessionSnapshot>(`${sessionsPath}/${sessionId}`, { signal });

export const sendLiveMessage = (
	sessionId: string,
	text: string,
	signal: AbortSignal,
) =>
	requestJson<unknown>(`${sessionsPath}/${sessionId}/messages`, {
		method: "POST",
		body: { text },
		signal,
	});

export const endLiveSession = (sessionId: string, keepalive = false) =>
	requestJson<unknown>(`${sessionsPath}/${sessionId}`, {
		method: "DELETE",
		keepalive,
	});
