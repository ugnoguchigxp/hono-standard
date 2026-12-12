import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";

it("upgrades an existing SQLite RAG database without losing its sessions or search index", () => {
	const directory = mkdtempSync(path.join(tmpdir(), "hono-rag-auth-upgrade-"));
	try {
		const result = spawnSync("bun", ["--no-env-file", "-e", upgradeScript, directory], {
			encoding: "utf8",
			timeout: 10_000,
		});
		expect(result.error).toBeUndefined();
		expect(result.status, result.stderr).toBe(0);
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});

const upgradeScript = `
import assert from "node:assert/strict";
import { Database } from "bun:sqlite";
import { copyFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { createDbRuntime } from "./api/db";
import { runMigrations } from "./api/db/migrate";
import { EMBEDDING_DIMENSIONS, refreshTokens, users } from "./api/db/schema";
import { SourceRepository } from "./api/modules/sources/source.repository";

const directory = process.argv[1];
const projectRoot = process.cwd();
const env = { databaseUrl: path.join(directory, "existing.sqlite") };
const migrations = path.join(directory, "drizzle");
await mkdir(migrations);
const copyMigration = (name) => copyFile(
	path.join(projectRoot, "drizzle", name),
	path.join(migrations, name),
);
for (const name of ["0001_auth.sql", "0002_refresh_token_reuse_detection.sql", "0003_rag.sql"]) {
	await copyMigration(name);
}
process.chdir(directory);
assert.equal((await runMigrations(env)).applied, 3);

const email = "existing@example.invalid";
const token = "existing-refresh-fixture";
const now = new Date(1790000000000);
const embedding = [1, ...Array(EMBEDDING_DIMENSIONS - 1).fill(0)];
const provider = { createEmbedding: async () => embedding };
const indexes = (table) => {
	const db = new Database(env.databaseUrl, { readonly: true });
	try {
		return db.query("SELECT name FROM pragma_index_list(?)").all(table).map((row) => row.name);
	} finally {
		db.close();
	}
};
const original = createDbRuntime(env);
let userId;
let sourceId;
try {
	const [user] = await original.client.write.execute((db) =>
		db.insert(users).values({ email, displayName: "Existing", passwordHash: "fixture" }).returning().all(),
	);
	userId = user.id;
	await original.client.write.execute((db) =>
		db.insert(refreshTokens).values({ token, userId, familyId: "fixture-family", createdAt: now, expiresAt: new Date(now.getTime() + 86400000) }).run(),
	);
	const repository = new SourceRepository(original.client, provider);
	sourceId = await repository.upsertSourceDocument({
		sourceKind: "wiki",
		category: "guide",
		uri: path.join(directory, "guide.md"),
		title: "SQLite handbook",
		body: "検索の索引を SQLite に保存します。",
	});
	assert.ok(indexes("users").includes("users_email_idx"));
	assert.ok(indexes("refresh_tokens").includes("refresh_tokens_token_idx"));
} finally {
	await original.close();
}

await copyMigration("0004_dedupe_auth_indexes.sql");
assert.deepEqual(await runMigrations(env), { ok: true, total: 4, applied: 1, skipped: 3 });
assert.deepEqual(await runMigrations(env), { ok: true, total: 4, applied: 0, skipped: 4 });

const upgraded = createDbRuntime(env);
try {
	await upgraded.checkReady();
	assert.ok(!indexes("users").includes("users_email_idx"));
	assert.ok(!indexes("refresh_tokens").includes("refresh_tokens_token_idx"));
	assert.equal((await upgraded.client.read.query.users.findFirst()).id, userId);
	const session = await upgraded.client.read.query.refreshTokens.findFirst();
	assert.equal(session.token, token);
	assert.equal(session.familyId, "fixture-family");
	await assert.rejects(upgraded.client.write.execute((db) =>
		db.insert(users).values({ email, displayName: "Duplicate", passwordHash: "unused" }).run(),
	), /UNIQUE constraint failed/);
	await assert.rejects(upgraded.client.write.execute((db) =>
		db.insert(refreshTokens).values({ token, userId, expiresAt: now }).run(),
	), /UNIQUE constraint failed/);
	const repository = new SourceRepository(upgraded.client, provider);
	assert.equal((await repository.searchSourceContent("検索の索引", 1))[0].sourceId, sourceId);
	assert.equal((await repository.vectorSearchSourceContent(embedding, 1))[0].sourceId, sourceId);
} finally {
	await upgraded.close();
}
`;
