import { z } from "zod";

export const LIVE_DEMO_PATH = "/live/demo";
const liveDemoCategorySchema = z.enum(["equipment", "account", "other"]);
export const LIVE_DEMO_CATEGORIES = {
	equipment: "備品貸出",
	account: "アカウント",
	other: "その他",
} satisfies Record<z.infer<typeof liveDemoCategorySchema>, string>;

export const liveIdSchema = z.uuid();
export const liveDraftSchema = z.strictObject({
	title: z.string().trim().min(1).max(100),
	category: liveDemoCategorySchema,
});

export const liveSessionRequestSchema = z.strictObject({
	sdp: z.string().min(1).max(65_536).startsWith("v=0"),
	demoId: liveIdSchema.optional(),
});

export const liveMessageSchema = z.strictObject({
	text: z.string().trim().min(1).max(1_000),
});

export type LiveDraft = z.infer<typeof liveDraftSchema>;
export type LiveSessionRequest = z.infer<typeof liveSessionRequestSchema>;
export type LiveSessionAnswer = { sessionId: string; sdp: string };
export type LiveConfig = { enabled: boolean; browserDemoEnabled: boolean };

export type LiveSource = {
	id: string;
	title: string;
	locator: string;
	href: string | null;
};

export type LiveActivity = {
	id: string;
	kind: "search" | "browser";
	status: "running" | "done" | "error";
	summary: string;
	sources?: LiveSource[];
};

export type LiveSessionSnapshot = {
	busy: boolean;
	error: string | null;
	activity: LiveActivity[];
};
