import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { getAppRuntime } from "../api/app/hono";

type AppDeps = Awaited<ReturnType<typeof getAppRuntime>>;

export type LoadWorkload = {
	name: string;
	request: (baseUrl: string, worker: number) => Promise<Response>;
};

export async function withLoadServer<T>(
	run: (runtime: AppDeps, baseUrl: string) => Promise<T>,
): Promise<T> {
	const clusterUrl = process.env.DATABASE_URL;
	if (!clusterUrl)
		throw new Error("Set DATABASE_URL to a test PostgreSQL service");

	const admin = new Client({ connectionString: clusterUrl });
	const databaseName = `hono_load_${randomUUID().replaceAll("-", "")}`;
	const databaseUrl = new URL(clusterUrl);
	databaseUrl.pathname = `/${databaseName}`;
	await admin.connect();
	let created = false;
	const contentRoot = mkdtempSync(path.join(tmpdir(), "hono-rag-load-"));
	try {
		await admin.query(`CREATE DATABASE "${databaseName}"`);
		created = true;
		Object.assign(process.env, {
			NODE_ENV: "production",
			HOST: "127.0.0.1",
			PORT: "5173",
			DATABASE_URL: databaseUrl.toString(),
			CONTENT_ROOT: contentRoot,
			WIKI_STORAGE_BACKEND: "local",
			JWT_SECRET: "hono-standard-isolated-load-check-secret-2026",
			APP_URL: "http://127.0.0.1",
			CORS_ORIGINS: "http://127.0.0.1",
			AUTH_COOKIE_SECURE: "false",
			AUTH_COOKIE_SAME_SITE: "lax",
			SECURITY_HEADERS_MODE: "http",
		});
		const { readAppEnv } = await import("../api/app/env");
		const { runMigrations } = await import("../api/db/migrate");
		await runMigrations(readAppEnv());
		const { default: app, getAppRuntime } = await import("../api/app/hono");
		const runtime = await getAppRuntime();
		try {
			const server = Bun.serve({
				fetch: app.fetch,
				hostname: "127.0.0.1",
				port: 0,
			});
			const baseUrl = `http://127.0.0.1:${server.port}`;
			runtime.env.appUrl = baseUrl;
			runtime.env.corsOrigins = [baseUrl];
			try {
				return await run(runtime, baseUrl);
			} finally {
				await server.stop(true);
			}
		} finally {
			await runtime.dbRuntime.close();
		}
	} finally {
		try {
			if (created) await admin.query(`DROP DATABASE "${databaseName}"`);
		} finally {
			try {
				await admin.end();
			} finally {
				rmSync(contentRoot, { recursive: true, force: true });
			}
		}
	}
}

export async function warmLoadWorkloads(
	workloads: LoadWorkload[],
	baseUrl: string,
	concurrency: number,
) {
	for (const workload of workloads) {
		for (let worker = 0; worker < concurrency; worker++) {
			const response = await workload.request(baseUrl, worker);
			await response.arrayBuffer();
			if (!response.ok)
				throw new Error(`Warmup failed: ${workload.name} (${response.status})`);
		}
	}
}

export function latencyPercentile(sorted: number[], fraction: number) {
	return Number(
		(sorted[Math.ceil(sorted.length * fraction) - 1] ?? 0).toFixed(2),
	);
}
