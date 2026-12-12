import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { Client } from "pg";
import { expect, it } from "vitest";
import { readAppEnv } from "../app/env";
import { runMigrations } from "./migrate";

const clusterUrl = process.env.TEST_DATABASE_URL;

it.skipIf(!clusterUrl)(
	"upgrades an existing database and preserves auth uniqueness",
	async () => {
		const admin = new Client({ connectionString: clusterUrl });
		const name = `hono_indexes_${randomUUID().replaceAll("-", "")}`;
		const url = new URL(clusterUrl as string);
		url.pathname = `/${name}`;
		await admin.connect();
		try {
			await admin.query(`CREATE DATABASE "${name}"`);
			const db = new Client({ connectionString: url.toString() });
			try {
				await db.connect();
				const migrations = path.resolve("drizzle");
				const files = (await readdir(migrations))
					.filter((name) => name.endsWith(".sql"))
					.sort();
				const upgrade = files.find((name) =>
					name.endsWith("_dedupe_auth_indexes.sql"),
				);
				if (!upgrade) throw new Error("Missing auth index migration");
				const olderFiles = files.filter(
					(name) => name.localeCompare(upgrade) < 0,
				);
				await db.query(
					"CREATE TABLE hono_standard_schema_migrations (filename text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())",
				);
				for (const filename of olderFiles) {
					await db.query(
						await readFile(path.join(migrations, filename), "utf8"),
					);
					await db.query(
						"INSERT INTO hono_standard_schema_migrations (filename) VALUES ($1)",
						[filename],
					);
				}
				const { rows: users } = await db.query(
					"INSERT INTO users (email, password_hash, display_name) VALUES ('fixture@example.invalid', 'unused', 'Fixture') RETURNING id",
				);
				const userId = users[0]?.id;
				expect(userId).toBeTruthy();
				await db.query(
					"INSERT INTO refresh_tokens (token, user_id, expires_at) VALUES ('fixture', $1, now() + interval '1 day')",
					[userId],
				);
				const indexNames = async () =>
					(
						await db.query(
							"SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename IN ('users', 'refresh_tokens')",
						)
					).rows.map((row) => row.indexname);
				expect(await indexNames()).toEqual(
					expect.arrayContaining([
						"users_email_idx",
						"refresh_tokens_token_idx",
					]),
				);

				const result = await runMigrations(
					readAppEnv({
						...process.env,
						NODE_ENV: "test",
						DATABASE_URL: url.toString(),
					}),
				);
				expect(result.applied).toBeGreaterThanOrEqual(1);
				expect(result.skipped).toBe(olderFiles.length);
				const names = await indexNames();
				expect(names).not.toContain("users_email_idx");
				expect(names).not.toContain("refresh_tokens_token_idx");
				expect((await db.query("SELECT id FROM users")).rows).toEqual([
					{ id: userId },
				]);
				expect(
					(await db.query("SELECT token, user_id FROM refresh_tokens")).rows,
				).toEqual([{ token: "fixture", user_id: userId }]);
				await expect(
					db.query(
						"INSERT INTO users (email, password_hash, display_name) VALUES ('fixture@example.invalid', 'unused', 'Duplicate')",
					),
				).rejects.toMatchObject({ code: "23505" });
				await expect(
					db.query(
						"INSERT INTO refresh_tokens (token, user_id, expires_at) VALUES ('fixture', $1, now() + interval '1 day')",
						[userId],
					),
				).rejects.toMatchObject({ code: "23505" });
			} finally {
				await db.end();
				await admin.query(`DROP DATABASE "${name}"`);
			}
		} finally {
			await admin.end();
		}
	},
	20000,
);
