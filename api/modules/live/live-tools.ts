import type { FunctionTool } from "openai/resources/live/live";
import { z } from "zod";
import {
	LIVE_DEMO_CATEGORIES,
	type LiveActivity,
	type LiveDraft,
	liveDraftSchema,
} from "../../../shared/schemas/live.schema";
import type { RetrievedFragment } from "../rag/types";

const searchTool = {
	type: "function",
	name: "search_knowledge",
	description:
		"Search the indexed local wiki when a reply needs a fact or procedure from the knowledge base. Send short search keywords in the language of the document. Returns excerpts, page titles and locators.",
	strict: true,
	parameters: {
		type: "object",
		properties: { query: { type: "string" } },
		required: ["query"],
		additionalProperties: false,
	},
} as const satisfies FunctionTool;

const browserTool = {
	type: "function",
	name: "create_demo_draft",
	description:
		"Create a reversible request draft in the user's dedicated demo tab. Call only when the user explicitly asks to create a draft and supplies its subject and category. Categories are equipment (備品貸出), account (アカウント), and other (その他).",
	strict: true,
	parameters: {
		type: "object",
		properties: {
			title: { type: "string" },
			category: { type: "string", enum: Object.keys(LIVE_DEMO_CATEGORIES) },
		},
		required: ["title", "category"],
		additionalProperties: false,
	},
} as const satisfies FunctionTool;

export function liveToolSpecs(browserEnabled: boolean): FunctionTool[] {
	return browserEnabled ? [searchTool, browserTool] : [searchTool];
}

export const liveToolCallSchema = z.object({
	type: z.literal("function_call"),
	call_id: z.string(),
	name: z.string(),
	arguments: z.string(),
});

const searchArgsSchema = z.strictObject({
	query: z.string().trim().min(1).max(200),
});

type RunDraft = (
	demoId: string,
	draft: LiveDraft,
	signal: AbortSignal,
) => Promise<{ title: string; category: string }>;

export type LiveToolDeps = {
	search: (query: string) => Promise<RetrievedFragment[]>;
	browserDemo?: RunDraft;
};

export async function runLiveTool(
	call: z.infer<typeof liveToolCallSchema>,
	deps: LiveToolDeps,
	context: {
		demoId?: string;
		signal: AbortSignal;
		publish(item: LiveActivity): void;
	},
): Promise<unknown> {
	if (call.name !== searchTool.name && call.name !== browserTool.name) {
		return { status: "error", message: "この操作は利用できません。" };
	}
	const kind = call.name === searchTool.name ? "search" : "browser";
	const item = { id: call.call_id, kind } as const;
	const failure =
		kind === "search"
			? "ナレッジを検索できませんでした。"
			: "下書きを確認できませんでした。起動済みの Chrome で操作先タブを1枚開いてください。";
	context.publish({
		...item,
		status: "running",
		summary:
			kind === "search"
				? "登録資料を検索しています"
				: "操作先タブで下書きを作成しています",
	});

	try {
		context.signal.throwIfAborted();
		if (call.arguments.length > 16_000)
			throw new Error("Tool arguments are too large.");
		const args: unknown = JSON.parse(call.arguments);
		if (kind === "search") {
			const { query } = searchArgsSchema.parse(args);
			const sources = (await deps.search(query)).map((fragment) => ({
				id: fragment.id,
				title:
					fragment.heading ||
					fragment.wikiSlug ||
					fragment.sourceUri.split("/").at(-1) ||
					"登録資料",
				locator: fragment.locator,
				href: fragment.wikiRawPath ?? null,
				excerpt: fragment.content.slice(0, 1_400),
			}));
			context.signal.throwIfAborted();
			context.publish({
				...item,
				status: "done",
				summary: sources.length
					? `${sources.length}件の資料箇所を参照`
					: "一致する資料がありませんでした",
				sources: sources.map(({ excerpt, ...source }) => source),
			});
			return { status: sources.length ? "found" : "no_evidence", sources };
		}

		if (!context.demoId || !deps.browserDemo) {
			throw new Error("Browser demo is unavailable.");
		}
		const draft = await deps.browserDemo(
			context.demoId,
			liveDraftSchema.parse(args),
			context.signal,
		);
		context.signal.throwIfAborted();
		context.publish({
			...item,
			status: "done",
			summary: `「${draft.title}」の下書きを作成`,
		});
		return { status: "draft_created", ...draft };
	} catch {
		context.publish({ ...item, status: "error", summary: failure });
		return { status: "error", message: failure };
	}
}
