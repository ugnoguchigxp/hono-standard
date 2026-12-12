import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const appUrl = "http://127.0.0.1:5174";
const directory = mkdtempSync(path.join(tmpdir(), "hono-rag-e2e-"));
const contentRoot = path.join(directory, "wiki");
const cleanup = () => rmSync(directory, { force: true, recursive: true });

Object.assign(process.env, {
	NODE_ENV: "development",
	HOST: "127.0.0.1",
	PORT: "5174",
	DATABASE_URL: path.join(directory, "rag.sqlite"),
	CONTENT_ROOT: contentRoot,
	WIKI_STORAGE_BACKEND: "local",
	AZURE_OPENAI_ENDPOINT: "",
	AZURE_OPENAI_API_KEY: "",
	OPENAI_API_KEY: "",
	OPEN_AI_API_KEY: "",
	EXA_API_KEY: "",
	BRAVE_SEARCH_API_KEY: "",
	JWT_SECRET: "hono-standard-e2e-jwt-secret-change-this",
	APP_URL: appUrl,
	CORS_ORIGINS: appUrl,
	AUTH_COOKIE_SECURE: "false",
	AUTH_COOKIE_SAME_SITE: "lax",
	SECURITY_HEADERS_MODE: "auto",
});

try {
	const build = spawnSync("bun", ["--no-env-file", "run", "build"], {
		stdio: "inherit",
		env: process.env,
	});
	if (build.error) throw build.error;
	if (build.status !== 0) throw new Error("bun run build failed.");

	const pages = path.join(contentRoot, "pages", "tech");
	mkdirSync(pages, { recursive: true });
	writeFileSync(
		path.join(pages, "sqlite.md"),
		"# SQLite handbook\n\n会話履歴を保存する手順はSQLiteのガイドにあります。\n",
	);

	const { readAppEnv } = await import("../api/app/env");
	const { runMigrations } = await import("../api/db/migrate");
	const { EMBEDDING_DIMENSIONS } = await import("../api/db/schema");
	const { importMarkdownDirectory } = await import(
		"../api/modules/sources/markdown-importer.service"
	);
	const env = readAppEnv();
	await runMigrations(env);

	const { default: app, getAppRuntime } = await import("../api/app/hono");
	const { bindHttpServerSignals, shutdownHttpServer, toHttpServer } =
		await import("../api/app/server");
	const runtime = await getAppRuntime();
	try {
		// Embeddings are shared by the importer and retriever.
		Object.assign(runtime.embeddingProvider, {
			createEmbedding: async () => [
				1,
				...Array(EMBEDDING_DIMENSIONS - 1).fill(0),
			],
		});
		Object.assign(runtime.llmProvider, {
			chatCompletion: async (
				messages: { content: string }[],
				options?: { temperature?: number },
			) => ({
				id: "sqlite-fixture-answer",
				content:
					options?.temperature === 0
						? JSON.stringify({ shouldSearch: true, searchQuery: "会話履歴" })
						: messages[0]?.content.includes("SQLite handbook")
							? 'SQLiteに会話履歴を保存できます。 <artifact type="markdown" title="Notes"># SQLite</artifact>'
							: "No source provided.",
			}),
		});
		await runtime.authService.createAdmin({
			email: "admin@example.com",
			displayName: "Admin User",
			password: "password123456",
		});
		await importMarkdownDirectory({
			contentRoot,
			sourceRepository: runtime.sourceRepository,
		});

		const server = Bun.serve({
			fetch: app.fetch,
			hostname: env.host,
			port: env.port,
		});
		const httpServer = toHttpServer(server, env.port);
		bindHttpServerSignals(httpServer, (signal) =>
			shutdownHttpServer(httpServer, signal, {
				exit: (code) => {
					cleanup();
					process.exit(code);
				},
			}),
		);
		console.log(`E2E server listening on http://${env.host}:${server.port}`);
	} catch (error) {
		await runtime.dbRuntime.close();
		throw error;
	}
} catch (error) {
	cleanup();
	throw error;
}
