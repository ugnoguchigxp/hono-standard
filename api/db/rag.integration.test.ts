import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";

it("extends an existing SQLite DB and keeps RAG searches consistent across writes and backups", () => {
	const directory = mkdtempSync(path.join(tmpdir(), "hono-rag-db-"));
	try {
		const result = spawnSync("bun", ["--no-env-file", "-e", SCRIPT], {
			env: { ...process.env, RAG_TEST_DIRECTORY: directory },
			encoding: "utf8",
			timeout: 10_000,
		});
		expect(result.error).toBeUndefined();
		expect(result.status, result.stderr).toBe(0);
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});

const SCRIPT = `
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { eq, sql } from "drizzle-orm";
import { RURI_EMBEDDING_ID } from "./api/config/ruriEmbedding";
import { createDbRuntime } from "./api/db";
import { runMigrations } from "./api/db/migrate";
import { EMBEDDING_DIMENSIONS, sourceFragments, sources, users } from "./api/db/schema";
import { SourceRepository } from "./api/modules/sources/source.repository";
import { backupDatabase, restoreDatabase } from "./scripts/db-snapshot";

const directory = process.env.RAG_TEST_DIRECTORY;
const projectRoot = process.cwd();
const env = { databaseUrl: path.join(directory, "rag.sqlite") };
const root = path.join(directory, "wiki_percent%_");
const page = {
	sourceKind: "wiki", category: "tech", uri: root + "/pages/current.md",
	title: "Initial title", body: "A résumé describes 会話履歴の保存方法.",
};
await mkdir(path.join(directory, "drizzle"));
for (const filename of ["0001_auth.sql", "0002_refresh_token_reuse_detection.sql"]) {
	await copyFile(path.join(projectRoot, "drizzle", filename), path.join(directory, "drizzle", filename));
}
process.chdir(directory);
await runMigrations(env);
const baseline = createDbRuntime(env);
const [{ id: userId }] = await baseline.client.write.execute((db) =>
	db.insert(users).values({ email: "existing@example.com", passwordHash: "fixture", displayName: "Existing" })
		.returning({ id: users.id }).all()
);
await copyFile(path.join(projectRoot, "drizzle", "0003_rag.sql"), "drizzle/0003_rag.sql");
assert.equal((await runMigrations(env)).applied, 1);
const sourceHash = createHash("sha256").update([page.sourceKind, page.uri, page.body].join("\\n")).digest("hex");
const { id: legacySourceId } = await baseline.client.write.execute((db) =>
	db.insert(sources).values({ ...page, contentHash: sourceHash }).returning({ id: sources.id }).get()
);
const legacyEmbedding = [1, ...Array(1535).fill(0)];
const legacyFragmentId = "legacy-wiki-fragment";
await baseline.client.write.execute((db) => db.run(sql\`
	INSERT INTO source_fragments (id, source_id, locator, heading, content, embedding, created_at)
	VALUES (\${legacyFragmentId}, \${legacySourceId}, 'chunk:0001', \${page.title},
		\${page.body}, \${JSON.stringify(legacyEmbedding)}, \${Date.now()})
\`));
await baseline.close();
process.chdir(projectRoot);

assert.equal((await runMigrations(env)).applied, 1);
const runtime = createDbRuntime(env);
const unitVector = (index) => Array.from({ length: EMBEDDING_DIMENSIONS }, (_, i) => Number(i === index));
let embeddingAvailable = false;
const embedded = [];
const provider = { createEmbedding: async (content, purpose) => {
	embedded.push({ content, purpose });
	if (!embeddingAvailable) throw new Error("Fixture embedding model not ready");
	return unitVector(content.includes("résumé") ? 0 : 1);
} };
const repository = new SourceRepository(runtime.client, provider);

try {
	await runtime.checkReady();
	assert.equal((await runtime.client.read.query.users.findFirst()).id, userId);
	const legacyFragment = () => runtime.client.read.query.sourceFragments.findFirst({
		where: eq(sourceFragments.id, legacyFragmentId),
	});
	assert.equal((await repository.searchSourceContent("履歴", 5))[0].id, legacyFragmentId);
	assert.deepEqual(await repository.vectorSearchSourceContent(unitVector(0), 5), []);
	assert.equal(await repository.countPendingSourceFragmentEmbeddings(), 1);
	assert.equal((await repository.listPendingSourceFragmentEmbeddings({ limit: 1 }))[0].id, legacyFragmentId);
	assert.equal(await repository.upsertSourceDocument(page), legacySourceId);
	assert.deepEqual((await legacyFragment()).embedding, legacyEmbedding);
	assert.equal(await repository.countPendingSourceFragmentEmbeddings(), 1);

	embeddingAvailable = true;
	assert.equal(await repository.upsertSourceDocument(page), legacySourceId);
	assert.equal((await legacyFragment()).embeddingModel, RURI_EMBEDDING_ID);
	assert.equal((await legacyFragment()).embedding.length, 256);
	assert.equal(await repository.countPendingSourceFragmentEmbeddings(), 0);
	assert.equal((await repository.vectorSearchSourceContent(unitVector(0), 5))[0].id, legacyFragmentId);
	assert.deepEqual(embedded, [{ content: page.body, purpose: "document" }, { content: page.body, purpose: "document" }]);
	const shortLived = { sourceKind: "wiki", category: "other", uri: root + "/pages/other.md", body: "obsolete" };
	await repository.upsertSourceDocument(shortLived);
	const sourceId = await repository.upsertSourceDocument(page);
	assert.equal(sourceId, legacySourceId);
	assert.equal(embedded.length, 3, "already current vectors should be reused");
	const [fts] = await repository.searchSourceContent("resume", 5);
	assert.equal(fts.sourceId, sourceId);
	assert.equal((await repository.searchSourceContent("履歴", 5))[0].id, fts.id);
	assert.equal((await repository.searchSourceContent("resume", 5, ["wiki"], ["other"])).length, 0);
	assert.equal((await repository.searchSourceContent("%_", 5)).length, 0);
	assert.equal((await repository.vectorSearchSourceContent(unitVector(0), 1))[0].score, 1);
	assert.equal((await repository.vectorSearchSourceContent(unitVector(1), 1))[0].sourceUri, shortLived.uri);

	assert.equal(await repository.upsertSourceDocument({ ...page, title: "SQLite guide", embedFragments: false }), sourceId);
	assert.equal((await repository.searchSourceContent("SQLite guide", 5))[0].id, fts.id);
	assert.equal((await repository.vectorSearchSourceContent(unitVector(0), 1))[0].id, fts.id);

	await runtime.client.write.execute((db) => db.run(sql\`
		CREATE TRIGGER simulate_rag_error BEFORE INSERT ON source_fragments
		BEGIN SELECT RAISE(ABORT, 'fixture failure'); END
	\`));
	await assert.rejects(repository.upsertSourceDocument({ ...page, body: "new revision" }), /fixture failure/);
	assert.equal((await repository.getSourceById(sourceId)).body, page.body);
	assert.equal((await repository.searchSourceContent("resume", 5))[0].id, fts.id);
	await runtime.client.write.execute((db) => db.run(sql\`DROP TRIGGER simulate_rag_error\`));

	assert.equal(await repository.deleteStaleSourcesForRoot({ rootPath: root, keepUris: [page.uri] }), 1);
	assert.deepEqual(await repository.searchSourceContent("obsolete", 5), []);
	assert.equal(await repository.getSourceByUri(shortLived.uri), null);

	const backup = path.join(directory, "backup.sqlite");
	const restored = path.join(directory, "restored.sqlite");
	await backupDatabase(env.databaseUrl, backup);
	await restoreDatabase(backup, restored);
	const restoredRuntime = createDbRuntime({ databaseUrl: restored });
	try {
		await restoredRuntime.checkReady();
		const restoredRepository = new SourceRepository(restoredRuntime.client, provider);
		assert.equal((await restoredRepository.searchSourceContent("resume", 5))[0].id, fts.id);
		assert.equal((await restoredRepository.vectorSearchSourceContent(unitVector(0), 1))[0].id, fts.id);
	} finally {
		await restoredRuntime.close();
	}
} finally {
	await runtime.close();
}
`;
