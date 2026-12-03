import { createHash } from "node:crypto";
import {
	and,
	asc,
	desc,
	eq,
	gt,
	inArray,
	isNotNull,
	notInArray,
	or,
	sql,
	type SQL,
} from "drizzle-orm";
import { RURI_EMBEDDING_ID } from "../../config/ruriEmbedding";
import type { AppDatabase, AppDatabaseClient } from "../../db";
import type { EmbeddingProvider } from "../../providers/types";
import {
	EMBEDDING_DIMENSIONS,
	sourceFragments,
	sources,
} from "../../db/schema";

export type SourceKind = "wiki";

export type UpsertSourceParams = {
	sourceKind: SourceKind;
	category: string;
	uri: string;
	title?: string;
	body: string;
	contentHash?: string;
	embedFragments?: boolean;
	metadata?: Record<string, unknown>;
};

export type SourceSearchResult = {
	id: string;
	sourceId: string;
	sourceUri: string;
	sourceTitle: string | null;
	sourceCategory: string;
	sourceMetadata: unknown;
	locator: string;
	heading: string | null;
	content: string;
	score: number;
};

export type PendingSourceFragmentEmbedding = {
	id: string;
	sourceId: string;
	sourceUri: string;
	sourceCategory: string;
	sourceMetadata: unknown;
	locator: string;
	content: string;
	createdAt: Date;
};

const pendingEmbedding = sql`(${sourceFragments.embedding} IS NULL OR ${sourceFragments.embeddingModel} IS NOT ${RURI_EMBEDDING_ID})`;

function defaultHash(input: string): string {
	return createHash("sha256").update(input).digest("hex");
}

function finiteOrZero(value: unknown): number {
	const num = Number(value);
	return Number.isFinite(num) ? num : 0;
}

const SEARCH_STOP_WORDS = new Set([
	"a",
	"an",
	"and",
	"are",
	"for",
	"in",
	"is",
	"of",
	"on",
	"or",
	"the",
	"to",
	"with",
	"この",
	"その",
	"あの",
	"これ",
	"それ",
	"について",
	"とは",
	"では",
	"です",
	"ます",
	"する",
	"した",
	"して",
	"ください",
	"教えて",
]);

export function normalizeSearchTerms(query: string): string[] {
	const normalized = query.normalize("NFKC").toLowerCase();
	const tokens =
		normalized.match(
			/(?:--?)?[a-z0-9][a-z0-9._:/@+-]*|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]+/giu,
		) ?? [];
	const result: string[] = [];
	for (const token of tokens) {
		const value = token.trim();
		if (!value || SEARCH_STOP_WORDS.has(value)) continue;
		if (value.length < 2 && !value.startsWith("-")) continue;
		if (!result.includes(value)) {
			result.push(value);
		}
	}
	return result.slice(0, 12);
}

function minimumSearchTermMatches(termCount: number): number {
	if (termCount >= 3) return 2;
	return termCount > 0 ? 1 : 0;
}

function sumSql(parts: SQL<number>[]): SQL<number> {
	return parts.length
		? sql<number>`(${sql.join(parts, sql` + `)})`
		: sql<number>`0`;
}

function chunkSourceDocument(params: {
	title?: string | null;
	body: string;
	maxChars?: number;
}): Array<{ locator: string; heading: string | null; content: string }> {
	const maxChars = params.maxChars ?? 2500;
	const lines = params.body.split("\n");
	const chunks: Array<{
		locator: string;
		heading: string | null;
		content: string;
	}> = [];
	let heading = params.title ?? null;
	let buffer: string[] = [];
	let index = 1;

	const flush = () => {
		const content = buffer.join("\n").trim();
		if (!content) return;
		chunks.push({
			locator: `chunk:${String(index).padStart(4, "0")}`,
			heading,
			content,
		});
		index += 1;
		buffer = [];
	};

	for (const line of lines) {
		const headingMatch = line.match(/^(#{1,6})\s+(.+?)\s*$/);
		if (headingMatch && buffer.join("\n").trim().length > 0) {
			flush();
			heading = headingMatch[2]?.trim() || heading;
		}
		buffer.push(line);
		if (buffer.join("\n").length >= maxChars) {
			flush();
		}
	}
	flush();

	if (chunks.length === 0) {
		const content = params.body.trim();
		return content
			? [{ locator: "full", heading: params.title ?? null, content }]
			: [];
	}
	return chunks;
}

export class SourceRepository {
	constructor(
		private readonly db: AppDatabaseClient,
		private readonly embeddingProvider: EmbeddingProvider,
	) {}

	private async tryEmbed(content: string): Promise<number[] | undefined> {
		try {
			return await this.createEmbeddingForContent(content);
		} catch {
			return undefined;
		}
	}

	private ensureEmbeddingShape(embedding: number[]): void {
		if (embedding.length !== EMBEDDING_DIMENSIONS) {
			throw new Error(
				`Embedding dimension mismatch: expected ${EMBEDDING_DIMENSIONS}, got ${embedding.length}`,
			);
		}
		if (
			!embedding.every(
				(value) => typeof value === "number" && Number.isFinite(value),
			)
		) {
			throw new Error("Invalid embedding values.");
		}
	}

	private async refreshSourceEmbeddings(sourceId: string): Promise<void> {
		const pending = await this.db.read
			.select({ id: sourceFragments.id, content: sourceFragments.content })
			.from(sourceFragments)
			.where(and(eq(sourceFragments.sourceId, sourceId), pendingEmbedding));
		for (const fragment of pending) {
			const embedding = await this.tryEmbed(fragment.content);
			if (embedding)
				await this.updateSourceFragmentEmbedding(fragment.id, embedding);
		}
	}

	async upsertSourceDocument(params: UpsertSourceParams): Promise<string> {
		const embedFragments = params.embedFragments ?? true;
		const contentHash =
			params.contentHash ??
			defaultHash(`${params.sourceKind}\n${params.uri}\n${params.body}`);

		const metadata = params.metadata ?? {};
		const updateUnchanged = (db: AppDatabase) =>
			db
				.update(sources)
				.set({
					title: params.title ?? null,
					category: params.category,
					metadata,
					updatedAt: new Date(),
					lastIndexedAt: new Date(),
				})
				.where(
					and(
						eq(sources.uri, params.uri),
						eq(sources.contentHash, contentHash),
					),
				)
				.returning({ id: sources.id })
				.get();

		const existing = await this.db.write.execute(updateUnchanged);
		if (existing) {
			if (embedFragments) await this.refreshSourceEmbeddings(existing.id);
			return existing.id;
		}

		const chunks: Omit<typeof sourceFragments.$inferInsert, "sourceId">[] = [];
		for (const chunk of chunkSourceDocument(params)) {
			const embedding = embedFragments
				? await this.tryEmbed(chunk.content)
				: undefined;
			chunks.push({
				...chunk,
				metadata,
				embedding,
				embeddingModel: embedding ? RURI_EMBEDDING_ID : null,
			});
		}

		const result = await this.db.write.execute((db) =>
			db.transaction(
				(tx) => {
					// Another import may have indexed the same revision while embeddings were pending.
					const unchanged = updateUnchanged(tx);
					if (unchanged) return { id: unchanged.id, reused: true };

					const values = {
						sourceKind: params.sourceKind,
						category: params.category,
						title: params.title ?? null,
						body: params.body,
						contentHash,
						metadata,
						updatedAt: new Date(),
						lastIndexedAt: new Date(),
					};
					const { id } = tx
						.insert(sources)
						.values({ ...values, uri: params.uri })
						.onConflictDoUpdate({ target: sources.uri, set: values })
						.returning({ id: sources.id })
						.get();

					tx.delete(sourceFragments)
						.where(eq(sourceFragments.sourceId, id))
						.run();
					for (const chunk of chunks) {
						tx.insert(sourceFragments)
							.values({ ...chunk, sourceId: id })
							.run();
					}
					return { id, reused: false };
				},
				{ behavior: "immediate" },
			),
		);
		if (result.reused && embedFragments)
			await this.refreshSourceEmbeddings(result.id);
		return result.id;
	}

	async deleteSourceByUri(uri: string): Promise<void> {
		await this.db.write.execute((db) =>
			db.delete(sources).where(eq(sources.uri, uri)).run(),
		);
	}

	async deleteStaleSourcesForRoot(params: {
		rootPath: string;
		keepUris: string[];
	}): Promise<number> {
		const keepSet = [
			...new Set(params.keepUris.map((uri) => uri.trim()).filter(Boolean)),
		];

		const rootUriPrefix = `${params.rootPath}/pages/`;
		const conditions: SQL[] = [
			sql`instr(${sources.uri}, ${rootUriPrefix}) = 1`,
		];
		if (keepSet.length > 0) {
			conditions.push(notInArray(sources.uri, keepSet));
		}

		const deleted = await this.db.write.execute((db) =>
			db
				.delete(sources)
				.where(and(...conditions))
				.returning({ id: sources.id })
				.all(),
		);
		return deleted.length;
	}

	async listCategories(
		sourceKinds: SourceKind[] = ["wiki"],
	): Promise<string[]> {
		const conditions: SQL[] = [];
		if (sourceKinds.length > 0) {
			conditions.push(inArray(sources.sourceKind, sourceKinds));
		}
		const query = this.db.read
			.selectDistinct({
				category: sources.category,
			})
			.from(sources)
			.orderBy(asc(sources.category));
		const rows =
			conditions.length > 0
				? await query.where(and(...conditions))
				: await query;
		return rows
			.map((row) => row.category.trim())
			.filter((category) => category.length > 0);
	}

	async countPendingSourceFragmentEmbeddings(
		sourceKinds: SourceKind[] = ["wiki"],
	): Promise<number> {
		const conditions: SQL[] = [pendingEmbedding];
		if (sourceKinds.length > 0) {
			conditions.push(inArray(sources.sourceKind, sourceKinds));
		}
		const [row] = await this.db.read
			.select({ count: sql<number>`cast(count(*) as integer)` })
			.from(sourceFragments)
			.innerJoin(sources, eq(sources.id, sourceFragments.sourceId))
			.where(and(...conditions))
			.limit(1);
		return row?.count ?? 0;
	}

	async listPendingSourceFragmentEmbeddings(params: {
		limit: number;
		sourceKinds?: SourceKind[];
		after?: { createdAt: Date; id: string };
	}): Promise<PendingSourceFragmentEmbedding[]> {
		const sourceKinds = params.sourceKinds ?? ["wiki"];
		const conditions: SQL[] = [pendingEmbedding];
		if (sourceKinds.length > 0) {
			conditions.push(inArray(sources.sourceKind, sourceKinds));
		}
		if (params.after) {
			conditions.push(
				or(
					gt(sourceFragments.createdAt, params.after.createdAt),
					and(
						eq(sourceFragments.createdAt, params.after.createdAt),
						gt(sourceFragments.id, params.after.id),
					),
				) as SQL,
			);
		}

		const rows = await this.db.read
			.select({
				id: sourceFragments.id,
				sourceId: sourceFragments.sourceId,
				sourceUri: sources.uri,
				sourceTitle: sources.title,
				sourceCategory: sources.category,
				sourceMetadata: sources.metadata,
				locator: sourceFragments.locator,
				content: sourceFragments.content,
				createdAt: sourceFragments.createdAt,
			})
			.from(sourceFragments)
			.innerJoin(sources, eq(sources.id, sourceFragments.sourceId))
			.where(and(...conditions))
			.orderBy(asc(sourceFragments.createdAt), asc(sourceFragments.id))
			.limit(params.limit);

		return rows as PendingSourceFragmentEmbedding[];
	}

	async createEmbeddingForContent(content: string): Promise<number[]> {
		const embedding = await this.embeddingProvider.createEmbedding(
			content,
			"document",
		);
		this.ensureEmbeddingShape(embedding);
		return embedding;
	}

	async updateSourceFragmentEmbedding(
		fragmentId: string,
		embedding: number[],
	): Promise<void> {
		this.ensureEmbeddingShape(embedding);
		await this.db.write.execute((db) =>
			db
				.update(sourceFragments)
				.set({ embedding, embeddingModel: RURI_EMBEDDING_ID })
				.where(eq(sourceFragments.id, fragmentId))
				.run(),
		);
	}

	async vectorSearchSourceContent(
		embedding: number[],
		limit: number,
		sourceKinds?: SourceKind[],
		categories?: string[],
	): Promise<SourceSearchResult[]> {
		this.ensureEmbeddingShape(embedding);
		const embeddingStr = JSON.stringify(embedding);
		const similarity = sql<number>`rag_cosine_similarity(${sourceFragments.embedding}, ${embeddingStr})`;
		const conditions: SQL[] = [
			eq(sourceFragments.embeddingModel, RURI_EMBEDDING_ID),
			isNotNull(sourceFragments.embedding),
		];
		if (sourceKinds && sourceKinds.length > 0) {
			conditions.push(inArray(sources.sourceKind, sourceKinds));
		}
		if (categories && categories.length > 0) {
			conditions.push(inArray(sources.category, categories));
		}

		const rows = await this.db.read
			.select({
				id: sourceFragments.id,
				sourceId: sourceFragments.sourceId,
				sourceUri: sources.uri,
				sourceTitle: sources.title,
				sourceCategory: sources.category,
				sourceMetadata: sources.metadata,
				locator: sourceFragments.locator,
				heading: sourceFragments.heading,
				content: sourceFragments.content,
				score: similarity,
			})
			.from(sourceFragments)
			.innerJoin(sources, eq(sources.id, sourceFragments.sourceId))
			.where(and(...conditions))
			.orderBy(
				desc(similarity),
				desc(sourceFragments.createdAt),
				asc(sourceFragments.id),
			)
			.limit(limit);

		return rows.map((row) => ({ ...row, score: finiteOrZero(row.score) }));
	}

	async searchSourceContent(
		query: string,
		limit: number,
		sourceKinds?: SourceKind[],
		categories?: string[],
	): Promise<SourceSearchResult[]> {
		const trimmedQuery = query.trim();
		if (!trimmedQuery) return [];
		const searchTerms = normalizeSearchTerms(trimmedQuery);
		const minTermMatches = minimumSearchTermMatches(searchTerms.length);
		const fields = [
			[sources.title, 4, 8],
			[sourceFragments.heading, 3, 6],
			[sourceFragments.content, 1, 5],
			[sourceFragments.metadata, 0.5, 1],
		] as const;
		const contains = (field: (typeof fields)[number][0], term: string) =>
			sql<boolean>`instr(lower(coalesce(${field}, '')), lower(${term})) > 0`;
		const exactMatch = or(
			...fields.map(([field]) => contains(field, trimmedQuery)),
		);
		const exactScore = sumSql(
			fields.map(
				([field, , weight]) =>
					sql<number>`CASE WHEN ${contains(field, trimmedQuery)} THEN ${weight} ELSE 0 END`,
			),
		);

		// unicode61 indexes words. Literal matches also cover Japanese substrings and flags.
		const termMatches = sumSql(
			searchTerms.map(
				(term) =>
					sql<number>`CASE WHEN ${or(...fields.map(([field]) => contains(field, term)))}
				THEN 1 ELSE 0 END`,
			),
		);
		const termScore = sumSql(
			searchTerms.flatMap((term) =>
				fields.map(
					([field, weight]) =>
						sql<number>`CASE WHEN ${contains(field, term)} THEN ${weight} ELSE 0 END`,
				),
			),
		);
		const matchQuery = (searchTerms.length ? searchTerms : [trimmedQuery])
			.map((term) => `"${term.replaceAll('"', '""')}"`)
			.join(" AND ");
		const fullTextMatches = this.db.read.$with("rag_text_matches").as(
			this.db.read
				.select({
					rowId: sql<number>`rowid`.as("fragment_rowid"),
					rank: sql<number>`-bm25(source_fragments_fts, 4, 3, 1, 0.5)`.as(
						"text_rank",
					),
				})
				.from(sql`source_fragments_fts`)
				.where(sql`source_fragments_fts MATCH ${matchQuery}`),
		);
		const scoreExpr = sql<number>`(
			coalesce(${fullTextMatches.rank}, 0) * 8 + ${exactScore} + ${termScore}
		)`;
		const conditions = [
			or(
				exactMatch,
				sql`${fullTextMatches.rowId} IS NOT NULL`,
				minTermMatches > 0
					? sql`${termMatches} >= ${minTermMatches}`
					: undefined,
			),
		];
		if (sourceKinds && sourceKinds.length > 0) {
			conditions.push(inArray(sources.sourceKind, sourceKinds));
		}
		if (categories && categories.length > 0) {
			conditions.push(inArray(sources.category, categories));
		}

		const rows = await this.db.read
			.with(fullTextMatches)
			.select({
				id: sourceFragments.id,
				sourceId: sourceFragments.sourceId,
				sourceUri: sources.uri,
				sourceTitle: sources.title,
				sourceCategory: sources.category,
				sourceMetadata: sources.metadata,
				locator: sourceFragments.locator,
				heading: sourceFragments.heading,
				content: sourceFragments.content,
				score: scoreExpr,
			})
			.from(sourceFragments)
			.innerJoin(sources, eq(sources.id, sourceFragments.sourceId))
			.leftJoin(
				fullTextMatches,
				eq(fullTextMatches.rowId, sourceFragments.rowId),
			)
			.where(and(...conditions))
			.orderBy(
				desc(scoreExpr),
				desc(sourceFragments.createdAt),
				asc(sourceFragments.id),
			)
			.limit(limit);

		return rows.map((row) => ({ ...row, score: finiteOrZero(row.score) }));
	}

	async getFragmentById(fragmentId: string) {
		const rows = await this.db.read
			.select({
				id: sourceFragments.id,
				sourceId: sourceFragments.sourceId,
				locator: sourceFragments.locator,
				heading: sourceFragments.heading,
				content: sourceFragments.content,
				metadata: sourceFragments.metadata,
				source: {
					id: sources.id,
					uri: sources.uri,
					title: sources.title,
				},
			})
			.from(sourceFragments)
			.innerJoin(sources, eq(sources.id, sourceFragments.sourceId))
			.where(eq(sourceFragments.id, fragmentId))
			.limit(1);

		return rows[0] ?? null;
	}

	async getSourceById(sourceId: string) {
		const rows = await this.db.read
			.select({
				id: sources.id,
				uri: sources.uri,
				title: sources.title,
				body: sources.body,
				category: sources.category,
				metadata: sources.metadata,
				sourceKind: sources.sourceKind,
			})
			.from(sources)
			.where(eq(sources.id, sourceId))
			.limit(1);
		return rows[0] ?? null;
	}

	async getSourceByUri(uri: string) {
		const rows = await this.db.read
			.select({
				id: sources.id,
				uri: sources.uri,
				title: sources.title,
				body: sources.body,
				category: sources.category,
				metadata: sources.metadata,
				sourceKind: sources.sourceKind,
			})
			.from(sources)
			.where(eq(sources.uri, uri))
			.limit(1);
		return rows[0] ?? null;
	}
}
