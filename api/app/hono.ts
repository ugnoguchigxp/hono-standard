import fs from "node:fs/promises";
import path from "node:path";
import { serveStatic } from "hono/bun";
import { csrf } from "hono/csrf";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import type { DbRuntime } from "../db";
import { createDbRuntime } from "../db";
import { SourceRetriever } from "../modules/rag/retriever";
import { AgenticSearchService } from "../modules/agentic-search/agentic-search.service";
import { OpenAiResponsesAdapter } from "../modules/agentic-search/llm/openai-responses-adapter";
import { AgenticSearchRunner } from "../modules/agentic-search/runner";
import { AgenticToolRegistry } from "../modules/agentic-search/tools/registry";
import type { AgenticSearchResult } from "../modules/agentic-search/types";
import { AuthService } from "../modules/auth/auth.service";
import { createBrowserDemo } from "../modules/live/browser-demo";
import { LiveSessionService } from "../modules/live/live-session.service";
import { HttpError } from "./http-error";
import { SearchEvidenceCollector } from "../modules/rag/search-evidence";
import { SettingsRepository } from "../modules/settings/settings.repository";
import { SourceRepository } from "../modules/sources/source.repository";
import {
	createWikiBlobSyncer,
	type WikiBlobSyncer,
} from "../modules/sources/wiki/blob-sync";
import { readPage } from "../modules/sources/wiki/content-repo";
import { requireAdmin, requireAuth } from "../middleware/auth";
import { createRequestLogger } from "../middleware/request-logger";
import { rateLimiter } from "../middleware/rate-limiter";
import { createAzureOpenAiProviderFromAppEnv } from "../providers/azureOpenAiProviderFactory";
import { createOpenAiLiveProvider } from "../providers/OpenAiLiveProvider";
import { RuriEmbeddingProvider } from "../providers/RuriEmbeddingProvider";
import type {
	EmbeddingProvider,
	LlmProvider,
	WebSearchProvider,
} from "../providers/types";
import { createConfiguredWebSearchProvider } from "../providers/webSearchProviderFactory";
import { createAdminUsersRoute } from "../routes/admin-users.route";
import { createAgenticSearchRoute } from "../routes/agentic-search.route";
import { createArtifactsRoute } from "../routes/artifacts.route";
import { createAuthRoute } from "../routes/auth.route";
import { createChatRoute } from "../routes/chat.route";
import { createHealthRoute } from "../routes/health.route";
import { createLiveRoute } from "../routes/live.route";
import { createReadyRoute } from "../routes/ready.route";
import { createSearchRoute } from "../routes/search.route";
import { createSettingsRoute } from "../routes/settings.route";
import { createSourcesRoute } from "../routes/sources.route";
import { readAppEnv, type AppEnv } from "./env";
import {
	createStructuredLogRecord,
	errorLogFields,
	writeStructuredLog,
} from "./structured-log";

type AppRuntime = {
	env: AppEnv;
	dbRuntime: DbRuntime;
	llmProvider: LlmProvider;
	embeddingProvider: EmbeddingProvider;
	webSearchProvider?: WebSearchProvider;
	webSearchProviderName: string | null;
	webSearchUnavailableMessage: string | null;
	sourceRepository: SourceRepository;
	retriever: SourceRetriever;
	evidenceCollector: SearchEvidenceCollector;
	authService: AuthService;
	settingsRepository: SettingsRepository;
	wikiBlobSyncer: WikiBlobSyncer | null;
	agenticSearchService: {
		run(input: {
			query: string;
			userId: string;
			topK: number;
			category?: string;
		}): Promise<AgenticSearchResult>;
	};
};

export type AppDeps = AppRuntime;

function createAgenticLogger(debug: boolean) {
	return (params: {
		level: "info" | "debug" | "warn" | "error";
		event: string;
		data?: Record<string, unknown>;
	}) => {
		if (params.level === "debug" && !debug) return;
		const line = `[agentic-search][${params.level}] ${params.event}${
			params.data ? ` ${JSON.stringify(params.data)}` : ""
		}`;
		if (params.level === "error") {
			console.error(line);
			return;
		}
		console.log(line);
	};
}

class UnconfiguredLlmProvider implements LlmProvider {
	constructor(private readonly reason: string) {}

	async chatCompletion(): Promise<never> {
		throw new Error(this.reason);
	}
}

class UnconfiguredAgenticSearchService {
	readonly __unconfigured = true;

	constructor(private readonly reason: string) {}

	async run(): Promise<never> {
		throw new Error(this.reason);
	}
}

declare global {
	var __honoStandardRuntime__: Promise<unknown> | undefined;
}

function isRuntimeShape(value: unknown): value is AppRuntime {
	if (!value || typeof value !== "object") return false;
	const obj = value as Record<string, unknown>;
	const settingsRepo = obj.settingsRepository as
		| Record<string, unknown>
		| undefined;
	const agenticService = obj.agenticSearchService as
		| Record<string, unknown>
		| undefined;
	return (
		Boolean(obj.env) &&
		Boolean(obj.dbRuntime) &&
		Boolean(obj.llmProvider) &&
		Boolean(obj.embeddingProvider) &&
		Object.hasOwn(obj, "webSearchProviderName") &&
		Object.hasOwn(obj, "webSearchUnavailableMessage") &&
		Boolean(obj.sourceRepository) &&
		Boolean(obj.retriever) &&
		Boolean(obj.evidenceCollector) &&
		Boolean(obj.authService) &&
		Boolean(obj.settingsRepository) &&
		Object.hasOwn(obj, "wikiBlobSyncer") &&
		typeof settingsRepo?.getSystemContextForUser === "function" &&
		typeof settingsRepo?.updateSystemContext === "function" &&
		Boolean(obj.agenticSearchService) &&
		typeof agenticService?.run === "function"
	);
}

function isUnconfiguredAgenticService(value: unknown): boolean {
	if (!value || typeof value !== "object") return false;
	const obj = value as Record<string, unknown>;
	return obj.__unconfigured === true;
}

async function createRuntime(): Promise<AppRuntime> {
	const env = readAppEnv();
	const dbRuntime = createDbRuntime(env);
	const wikiBlobSyncer = createWikiBlobSyncer(env);
	await wikiBlobSyncer?.pull({ force: true });

	let llmProvider: LlmProvider;
	try {
		llmProvider = createAzureOpenAiProviderFromAppEnv(env);
	} catch (error) {
		llmProvider = new UnconfiguredLlmProvider(
			error instanceof Error
				? error.message
				: "Azure OpenAI is not configured in environment variables.",
		);
	}

	const embeddingProvider = new RuriEmbeddingProvider();
	const sourceRepository = new SourceRepository(
		dbRuntime.client,
		embeddingProvider,
	);
	const retriever = new SourceRetriever(sourceRepository, embeddingProvider);
	const configuredWebSearch = createConfiguredWebSearchProvider(env);
	const evidenceCollector = new SearchEvidenceCollector({
		retriever,
		webSearchProvider: configuredWebSearch.provider,
	});
	const authService = new AuthService(dbRuntime.client, env);
	const settingsRepository = new SettingsRepository(dbRuntime.client);

	const agenticLogger = createAgenticLogger(env.openAiAgenticSearchDebug);
	const agenticDisabledReason = !env.openAiApiKey
		? "Agentic search requires OPENAI_API_KEY or OPEN_AI_API_KEY. For Azure, set AZURE_OPENAI_API_KEY and AZURE_OPENAI_ENDPOINT."
		: env.openAiCredentialSource === "azure" && !env.openAiBaseUrl
			? "AZURE_OPENAI_ENDPOINT (or OPENAI_BASE_URL) is required when using AZURE_OPENAI_API_KEY for Agentic search."
			: null;
	const openAiApiKey = env.openAiApiKey;

	const agenticSearchService = !agenticDisabledReason
		? (() => {
				if (!openAiApiKey) {
					throw new Error("openAiApiKey is required for Agentic search.");
				}
				const llmAdapter = new OpenAiResponsesAdapter({
					apiKey: openAiApiKey,
					baseUrl: env.openAiBaseUrl,
					apiVersion: env.openAiApiVersion,
					model: env.openAiAgenticSearchModel,
					debug: env.openAiAgenticSearchDebug,
					log: agenticLogger,
				});
				const llmDiagnostics = llmAdapter.getDiagnostics();
				agenticLogger({
					level: "info",
					event: "runtime.adapter_config",
					data: {
						...llmDiagnostics,
						credentialSource: env.openAiCredentialSource,
					},
				});
				const toolRegistry = new AgenticToolRegistry({
					sourceRepository,
					createEmbedding: (input) =>
						embeddingProvider.createEmbedding(input, "query"),
					readWikiPage: async (slug) => {
						await wikiBlobSyncer?.pull();
						return readPage(env.contentRoot, slug);
					},
					evidenceCollector,
					webSearchProvider: configuredWebSearch.provider,
					webSearchUnavailableMessage:
						configuredWebSearch.unavailableMessage ?? undefined,
					maxContextChars: env.openAiAgenticSearchMaxContextChars,
				});
				const runner = new AgenticSearchRunner({
					llmAdapter,
					toolRegistry,
					options: {
						maxToolCalls: env.openAiAgenticSearchMaxToolCalls,
						maxFetchCalls: env.openAiAgenticSearchMaxFetchCalls,
						maxContextChars: env.openAiAgenticSearchMaxContextChars,
					},
					debug: env.openAiAgenticSearchDebug,
					log: agenticLogger,
				});
				return new AgenticSearchService({
					settingsRepository,
					runner,
					debug: env.openAiAgenticSearchDebug,
					log: agenticLogger,
				});
			})()
		: new UnconfiguredAgenticSearchService(agenticDisabledReason);

	return {
		env,
		dbRuntime,
		llmProvider,
		embeddingProvider,
		webSearchProvider: configuredWebSearch.provider,
		webSearchProviderName: configuredWebSearch.providerName,
		webSearchUnavailableMessage: configuredWebSearch.unavailableMessage,
		sourceRepository,
		retriever,
		evidenceCollector,
		authService,
		settingsRepository,
		wikiBlobSyncer,
		agenticSearchService,
	};
}

export async function getAppRuntime(): Promise<AppRuntime> {
	if (!globalThis.__honoStandardRuntime__) {
		globalThis.__honoStandardRuntime__ = createRuntime().catch((error) => {
			globalThis.__honoStandardRuntime__ = undefined;
			throw error;
		});
	}
	let runtimeValue = await globalThis.__honoStandardRuntime__;
	if (!isRuntimeShape(runtimeValue)) {
		globalThis.__honoStandardRuntime__ = createRuntime().catch((error) => {
			globalThis.__honoStandardRuntime__ = undefined;
			throw error;
		});
		runtimeValue = await globalThis.__honoStandardRuntime__;
	}
	if (!isRuntimeShape(runtimeValue)) {
		throw new Error("App runtime bootstrap failed: invalid runtime shape.");
	}
	if (
		isUnconfiguredAgenticService(runtimeValue.agenticSearchService) &&
		readAppEnv().openAiApiKey
	) {
		globalThis.__honoStandardRuntime__ = createRuntime().catch((error) => {
			globalThis.__honoStandardRuntime__ = undefined;
			throw error;
		});
		const refreshed = await globalThis.__honoStandardRuntime__;
		if (!isRuntimeShape(refreshed)) {
			throw new Error("App runtime bootstrap failed after refresh.");
		}
		return refreshed;
	}
	return runtimeValue;
}

const runtime = await getAppRuntime();
const app = new Hono();
const distWebRoot = path.resolve(process.cwd(), "dist-web");
const distWebIndex = path.resolve(distWebRoot, "index.html");
const useHttpsSecurityHeaders =
	runtime.env.securityHeadersMode === "https" ||
	(runtime.env.securityHeadersMode === "auto" && runtime.env.secureCookie);
const secureHeaderOptions = useHttpsSecurityHeaders
	? { contentSecurityPolicy: undefined }
	: {
			contentSecurityPolicy: undefined,
			crossOriginOpenerPolicy: false,
			originAgentCluster: false,
			strictTransportSecurity: false,
		};

app.use("*", createRequestLogger());
app.use("*", secureHeaders(secureHeaderOptions));
app.use(
	"/api/*",
	cors({
		origin: (origin) => {
			if (!origin) return undefined;
			if (runtime.env.corsOrigins.includes(origin)) return origin;
			return null;
		},
		credentials: true,
		allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
		allowHeaders: ["Content-Type", "Authorization"],
	}),
);
app.use(
	"/api/*",
	rateLimiter({
		windowMs: 60 * 1000,
		limit: 200,
		trustProxy: runtime.env.trustProxy,
	}),
);
app.use(
	"/api/auth/login",
	rateLimiter({
		windowMs: 60 * 1000,
		limit: 10,
		trustProxy: runtime.env.trustProxy,
	}),
);
app.use(
	"/api/auth/refresh",
	rateLimiter({
		windowMs: 60 * 1000,
		limit: 20,
		trustProxy: runtime.env.trustProxy,
	}),
);
app.use("/api/*", csrf());
app.onError(async (error, c) => {
	const dbError = error as { code?: string; message?: string };
	if (
		dbError.code === "42703" &&
		typeof dbError.message === "string" &&
		dbError.message.includes("category")
	) {
		writeStructuredLog(
			createStructuredLogRecord("error", "request_error", {
				requestId: c.get("requestId"),
				status: 500,
				...errorLogFields(error),
			}),
		);
		return c.json(
			{
				message:
					'Database schema is outdated. Run "bun run db:migrate" and retry.',
			},
			500,
		);
	}
	if (error instanceof HttpError) {
		if (error.status >= 500) {
			writeStructuredLog(
				createStructuredLogRecord("error", "request_error", {
					requestId: c.get("requestId"),
					status: error.status,
					...errorLogFields(error),
				}),
			);
		}
		return c.json(
			{ message: error.message },
			error.status as 400 | 401 | 403 | 404 | 409 | 429 | 500,
		);
	}
	if (error instanceof HTTPException) {
		const response = error.getResponse();
		if (response.status >= 500) {
			writeStructuredLog(
				createStructuredLogRecord("error", "request_error", {
					requestId: c.get("requestId"),
					status: response.status,
					...errorLogFields(error),
				}),
			);
		}
		const message =
			(await response
				.clone()
				.text()
				.catch(() => "")) ||
			error.message ||
			response.statusText ||
			"Request failed";
		return c.json(
			{ message },
			error.status as 400 | 401 | 403 | 404 | 409 | 429 | 500,
		);
	}
	if (error instanceof Error && error.message === "Unauthorized") {
		return c.json({ message: "Unauthorized" }, 401);
	}
	if (error instanceof Error && error.message === "Forbidden") {
		return c.json({ message: "Forbidden" }, 403);
	}
	writeStructuredLog(
		createStructuredLogRecord("error", "request_error", {
			requestId: c.get("requestId"),
			status: 500,
			...errorLogFields(error),
		}),
	);
	const message =
		runtime.env.nodeEnv === "production"
			? "Internal server error"
			: error instanceof Error
				? error.message
				: "Internal server error";
	return c.json(
		{
			message,
		},
		500,
	);
});

app.route("/api/health", createHealthRoute());
app.route(
	"/api/ready",
	createReadyRoute(() => runtime.dbRuntime.checkReady()),
);
app.use(
	"/api/auth/me",
	requireAuth({
		env: runtime.env,
		authService: runtime.authService,
	}),
);
app.route(
	"/api/auth",
	createAuthRoute({
		authService: runtime.authService,
		env: runtime.env,
	}),
);
app.use(
	"/api/settings/*",
	requireAuth({
		env: runtime.env,
		authService: runtime.authService,
	}),
);
app.use(
	"/api/settings",
	requireAuth({
		env: runtime.env,
		authService: runtime.authService,
	}),
);
app.use(
	"/api/sources/*",
	requireAuth({
		env: runtime.env,
		authService: runtime.authService,
	}),
);
app.use(
	"/api/search/*",
	requireAuth({
		env: runtime.env,
		authService: runtime.authService,
	}),
);
app.use(
	"/api/search",
	requireAuth({
		env: runtime.env,
		authService: runtime.authService,
	}),
);
app.use(
	"/api/agentic-search/*",
	requireAuth({
		env: runtime.env,
		authService: runtime.authService,
	}),
);
app.use(
	"/api/agentic-search",
	requireAuth({
		env: runtime.env,
		authService: runtime.authService,
	}),
);
app.use(
	"/api/chat/*",
	requireAuth({
		env: runtime.env,
		authService: runtime.authService,
	}),
);
app.use(
	"/api/chat",
	requireAuth({
		env: runtime.env,
		authService: runtime.authService,
	}),
);
app.use(
	"/api/live/*",
	requireAuth({
		env: runtime.env,
		authService: runtime.authService,
	}),
);
app.use(
	"/api/artifacts/*",
	requireAuth({
		env: runtime.env,
		authService: runtime.authService,
	}),
);
app.use(
	"/api/artifacts",
	requireAuth({
		env: runtime.env,
		authService: runtime.authService,
	}),
);
app.use(
	"/api/admin/*",
	requireAuth({
		env: runtime.env,
		authService: runtime.authService,
	}),
);
app.use("/api/admin/*", requireAdmin());
app.route(
	"/api/admin",
	createAdminUsersRoute({
		authService: runtime.authService,
	}),
);
app.route(
	"/api/sources",
	createSourcesRoute({
		contentRoot: runtime.env.contentRoot,
		sourceRepository: runtime.sourceRepository,
		wikiBlobSyncer: runtime.wikiBlobSyncer,
	}),
);
app.route(
	"/api/search",
	createSearchRoute({
		retriever: runtime.retriever,
		webSearchProvider: runtime.webSearchProvider,
		webSearchProviderName: runtime.webSearchProviderName,
		webSearchUnavailableMessage: runtime.webSearchUnavailableMessage,
	}),
);
app.route(
	"/api/settings",
	createSettingsRoute({
		settingsRepository: runtime.settingsRepository,
	}),
);
app.route(
	"/api/agentic-search",
	createAgenticSearchRoute({
		service: runtime.agenticSearchService,
	}),
);
app.route(
	"/api/chat",
	createChatRoute({
		db: runtime.dbRuntime.client,
		llmProvider: runtime.llmProvider,
		evidenceCollector: runtime.evidenceCollector,
		settingsRepository: runtime.settingsRepository,
	}),
);
const liveApp = app.route(
	"/api/live",
	createLiveRoute(
		new LiveSessionService({
			provider:
				runtime.env.openAiCredentialSource === "openai" &&
				runtime.env.openAiApiKey
					? createOpenAiLiveProvider(runtime.env.openAiApiKey)
					: undefined,
			responsesModel: runtime.env.liveResponsesModel ?? "gpt-5.6-terra",
			search: (query) =>
				runtime.retriever.retrieve(query, {
					topK: 4,
					enableTrigramFallback: true,
				}),
			browserDemo: runtime.env.liveBrowserCdp
				? createBrowserDemo({
						endpoint: runtime.env.liveBrowserCdp,
						appUrl: runtime.env.appUrl,
					})
				: undefined,
		}),
	),
);
app.route(
	"/api/artifacts",
	createArtifactsRoute({
		db: runtime.dbRuntime.client,
	}),
);

app.use("/assets/*", serveStatic({ root: "./dist-web" }));
app.use("/favicon.ico", serveStatic({ root: "./dist-web" }));
app.get("*", async (c) => {
	if (c.req.path.startsWith("/api/")) {
		return c.notFound();
	}
	try {
		const html = await fs.readFile(distWebIndex, "utf8");
		return c.html(html);
	} catch {
		return c.text(
			"Frontend is not built. Run `bun run build:web` or `bun run dev`.",
			404,
		);
	}
});

export default app;
export type AppType = typeof liveApp;
