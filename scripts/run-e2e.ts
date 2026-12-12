import { spawnSync } from "node:child_process";
import path from "node:path";
import config from "../playwright.config";

const args = Bun.argv.slice(2);
const hasProject = args.some(
	(arg) => arg === "--project" || arg.startsWith("--project="),
);
const interactive = args.some((arg) =>
	["--ui", "--debug", "--list", "--help", "--version"].includes(arg),
);

function run(extra: string[], env = process.env): void {
	const result = spawnSync(
		"bun",
		["x", "playwright", "test", ...extra, ...args],
		{
			stdio: "inherit",
			env,
		},
	);
	if (result.error) throw result.error;
	if (result.status !== 0) process.exitCode = result.status ?? 1;
}

if (hasProject || interactive) {
	run([]);
} else {
	// Each browser gets a fresh server, database, and API rate-limit window.
	for (const { name } of config.projects ?? []) {
		if (!name) throw new Error("E2E browser project is missing its name");
		run(["--project", name, "--output", path.join("test-results", name)], {
			...process.env,
			PLAYWRIGHT_HTML_OUTPUT_DIR: path.join("playwright-report", name),
		});
	}
}
