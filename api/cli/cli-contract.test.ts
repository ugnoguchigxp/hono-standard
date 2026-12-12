import { spawnSync } from "node:child_process";
import type { SpawnSyncReturns } from "node:child_process";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

function makeCliEnv(databaseUrl: string): NodeJS.ProcessEnv {
	return {
		...process.env,
		NODE_ENV: "development",
		DATABASE_URL: databaseUrl,
		JWT_SECRET: "hono-standard-cli-test-secret-32-chars",
		APP_URL: "http://127.0.0.1:5173",
		CORS_ORIGINS: "http://127.0.0.1:5173",
		AUTH_COOKIE_SECURE: "false",
		AUTH_COOKIE_SAME_SITE: "lax",
		SECURITY_HEADERS_MODE: "auto",
	};
}

function runBunScript(
	args: string[],
	databaseUrl: string,
	input?: string,
): SpawnSyncReturns<string> {
	return spawnSync("bun", args, {
		cwd: process.cwd(),
		env: makeCliEnv(databaseUrl),
		input,
		encoding: "utf8",
	});
}

function expectSuccess(result: SpawnSyncReturns<string>): void {
	expect(result.error).toBeUndefined();
	expect(result.stderr).toBe("");
	expect(result.status).toBe(0);
}

function parseLastJsonObject(stdout: string): unknown {
	const jsonStart = stdout.lastIndexOf("{");
	if (jsonStart === -1) {
		throw new Error(`No JSON object found in stdout: ${stdout}`);
	}
	return JSON.parse(stdout.slice(jsonStart));
}

describeWithDatabase("CLI contract", () => {
	const dbName = `hono_cli_${randomUUID().replaceAll("-", "")}`;
	let databaseUrl: string;
	let admin: Client | undefined;

	beforeAll(async () => {
		const url = new URL(testDatabaseUrl ?? "");
		admin = new Client({ connectionString: url.toString() });
		await admin.connect();
		await admin.query(`CREATE DATABASE "${dbName}"`);
		url.pathname = `/${dbName}`;
		databaseUrl = url.toString();
	});

	afterAll(async () => {
		if (!admin) return;
		try {
			if (databaseUrl) await admin.query(`DROP DATABASE "${dbName}"`);
		} finally {
			await admin.end();
		}
	});

	it("applies PostgreSQL migrations and reports idempotent re-runs", () => {
		const firstRun = runBunScript(["api/cli/migrate.ts"], databaseUrl);
		expectSuccess(firstRun);
		expect(parseLastJsonObject(firstRun.stdout)).toMatchObject({
			ok: true,
			total: 5,
			applied: 5,
			skipped: 0,
		});

		const secondRun = runBunScript(["api/cli/migrate.ts"], databaseUrl);
		expectSuccess(secondRun);
		expect(parseLastJsonObject(secondRun.stdout)).toMatchObject({
			ok: true,
			total: 5,
			applied: 0,
			skipped: 5,
		});
	});

	it("creates an admin user from stdin after migrations", () => {
		expectSuccess(runBunScript(["api/cli/migrate.ts"], databaseUrl));

		const result = runBunScript(
			[
				"api/cli/auth-create-admin.ts",
				"--email",
				"admin@example.com",
				"--name",
				"Admin User",
				"--password-stdin",
			],
			databaseUrl,
			"password123456\n",
		);

		expectSuccess(result);
		expect(JSON.parse(result.stdout)).toMatchObject({
			ok: true,
			user: {
				email: "admin@example.com",
				displayName: "Admin User",
				role: "admin",
			},
		});
	});
});
