import { z } from "zod";

export const LIVE_DEMO_PATH = "/live/demo";
const liveDemoCategorySchema = z.enum(["equipment", "account", "other"]);
export const LIVE_DEMO_CATEGORIES = {
	equipment: "備品貸出",
	account: "アカウント",
	other: "その他",
} satisfies Record<z.infer<typeof liveDemoCategorySchema>, string>;

export const liveEquipmentIdSchema = z.enum([
	"microphone",
	"projector",
	"speaker",
]);
export const LIVE_DEMO_EQUIPMENT = {
	microphone: "会議用マイク",
	projector: "プロジェクター",
	speaker: "ポータブルスピーカー",
} satisfies Record<z.infer<typeof liveEquipmentIdSchema>, string>;

export const liveEquipmentAvailabilitySchema = z.enum([
	"available",
	"reserved",
	"maintenance",
]);
export const LIVE_DEMO_AVAILABILITY = {
	available: "貸出可",
	reserved: "予約済み",
	maintenance: "点検中",
} satisfies Record<z.infer<typeof liveEquipmentAvailabilitySchema>, string>;

export const liveLedgerSchema = z
	.array(
		z.object({
			id: liveEquipmentIdSchema,
			name: z.string().trim().min(1).max(100),
			availability: liveEquipmentAvailabilitySchema,
		}),
	)
	.min(1)
	.max(liveEquipmentIdSchema.options.length);

export const liveIdSchema = z.uuid();
export const liveDraftSchema = z
	.strictObject({
		title: z.string().trim().min(1).max(100),
		category: liveDemoCategorySchema,
		equipmentId: liveEquipmentIdSchema.nullish(),
	})
	.refine((draft) => !draft.equipmentId || draft.category === "equipment", {
		message: "備品を指定する場合は「備品貸出」を選択してください。",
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
