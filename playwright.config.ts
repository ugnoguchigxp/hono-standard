import { defineConfig, devices } from "@playwright/test";

const ragApiSpec = "**/rag-sqlite.spec.ts";

export default defineConfig({
	testDir: "tests/e2e",
	testIgnore: ragApiSpec,
	timeout: 30_000,
	expect: {
		timeout: 5_000,
	},
	fullyParallel: false,
	workers: 1,
	retries: 0,
	reporter: [["list"], ["html", { open: "never" }]],
	use: {
		baseURL: "http://127.0.0.1:5174",
		trace: "retain-on-failure",
	},
	projects: [
		{ name: "rag-api", testMatch: ragApiSpec, testIgnore: [] },
		{
			name: "chromium",
			use: { ...devices["Desktop Chrome"] },
		},
		{ name: "firefox", use: { ...devices["Desktop Firefox"] } },
		{ name: "webkit", use: { ...devices["Desktop Safari"] } },
		{ name: "mobile-chromium", use: { ...devices["Pixel 5"] } },
		{ name: "mobile-webkit", use: { ...devices["iPhone 13"] } },
	],
	webServer: {
		command: "bun --no-env-file scripts/e2e-server.ts",
		url: "http://127.0.0.1:5174",
		reuseExistingServer: false,
		gracefulShutdown: { signal: "SIGTERM", timeout: 10_000 },
		timeout: 60_000,
	},
});
