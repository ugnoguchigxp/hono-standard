import type { FunctionTool } from "openai/resources/live/live";
import { z } from "zod";
import {
	LIVE_DEMO_CATEGORIES,
	type LiveActivity,
	liveDraftSchema,
	liveEquipmentIdSchema,
} from "../../../shared/schemas/live.schema";
import type { RetrievedFragment } from "../rag/types";
import type { BrowserDemo } from "./browser-demo";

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

const ledgerTool = {
	type: "function",
	name: "inspect_demo_ledger",
	description:
		"Read the current equipment names, IDs and availability from the loan ledger in the user's demo tab. Use for current availability and to identify equipment before creating a linked draft.",
	strict: true,
	parameters: {
		type: "object",
		properties: {},
		required: [],
		additionalProperties: false,
	},
} as const satisfies FunctionTool;

const draftTool = {
	type: "function",
	name: "create_demo_draft",
	description:
		"Create a reversible request draft in the user's demo tab after an explicit request. Use an equipment ID from the ledger for a specific loan, with category equipment (備品貸出). Use null for equipmentId for a general request without a selected item.",
	strict: true,
	parameters: {
		type: "object",
		properties: {
			title: { type: "string" },
			category: { type: "string", enum: Object.keys(LIVE_DEMO_CATEGORIES) },
			equipmentId: {
				anyOf: [
					{ type: "string", enum: liveEquipmentIdSchema.options },
					{ type: "null" },
				],
			},
		},
		required: ["title", "category", "equipmentId"],
		additionalProperties: false,
	},
} as const satisfies FunctionTool;

export function liveToolSpecs(browserEnabled: boolean): FunctionTool[] {
	return browserEnabled ? [searchTool, ledgerTool, draftTool] : [searchTool];
}

const toolActivity = new Map<
	string,
	{
		kind: LiveActivity["kind"];
		running: string;
		failure: string;
	}
>([
	[
		searchTool.name,
		{
			kind: "search",
			running: "登録資料を検索しています",
			failure: "ナレッジを検索できませんでした。",
		},
	],
	[
		ledgerTool.name,
		{
			kind: "browser",
			running: "操作先タブで備品の空きを確認しています",
			failure:
				"台帳を読めませんでした。起動済みの Chrome で操作先タブを1枚開いてください。",
		},
	],
	[
		draftTool.name,
		{
			kind: "browser",
			running: "操作先タブで下書きを作成しています",
			failure:
				"下書きを確認できませんでした。起動済みの Chrome で操作先タブを1枚開いてください。",
		},
	],
]);

export const liveToolCallSchema = z.object({
	type: z.literal("function_call"),
	call_id: z.string(),
	name: z.string(),
	arguments: z.string(),
});

const searchArgsSchema = z.strictObject({
	query: z.string().trim().min(1).max(200),
});
const ledgerArgsSchema = z.strictObject({});

export type LiveToolDeps = {
	search: (query: string) => Promise<RetrievedFragment[]>;
	browserDemo?: BrowserDemo;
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
	const activity = toolActivity.get(call.name);
	if (!activity) {
		return { status: "error", message: "この操作は利用できません。" };
	}
	const { kind, failure } = activity;
	const item = { id: call.call_id, kind } as const;
	context.publish({
		...item,
		status: "running",
		summary: activity.running,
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
		if (call.name === ledgerTool.name) {
			ledgerArgsSchema.parse(args);
			const items = await deps.browserDemo.inspect(
				context.demoId,
				context.signal,
			);
			context.signal.throwIfAborted();
			context.publish({
				...item,
				status: "done",
				summary: "台帳で備品の空きを確認",
			});
			return { status: "ledger_read", items };
		}
		const draft = await deps.browserDemo.createDraft(
			context.demoId,
			liveDraftSchema.parse(args),
			context.signal,
		);
		context.signal.throwIfAborted();
		if (draft.status === "equipment_unavailable") {
			const summary = `「${draft.equipment}」は${draft.availability}です。下書きの作成を見送りました。`;
			context.publish({ ...item, status: "error", summary });
			return { ...draft, message: summary };
		}
		context.publish({
			...item,
			status: "done",
			summary: `「${draft.title}」の下書きを作成`,
		});
		return draft;
	} catch {
		context.publish({ ...item, status: "error", summary: failure });
		return { status: "error", message: failure };
	}
}
