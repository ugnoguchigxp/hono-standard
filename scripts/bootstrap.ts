import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";

const defaultDatabaseUrl = "data/sqlite.db";
const urlWithAuthorityPattern = /^[a-z][a-z0-9+.-]*:\/\//i;
const knownTemplateDatabaseDefaults = new Set([
	"data/sqlite.db",
	"sqlite.db",
	"file:sqlite.db",
	"postgres://postgres:postgres@localhost:5432/hono_standard",
]);

type BootstrapPaths = {
	cwd: string;
	envPath: string;
	envExamplePath: string;
	nodeModulesPath: string;
};

type DotenvEntry =
	| { type: "assignment"; key: string; value: string; raw: string }
	| { type: "raw"; raw: string };

function resolveBootstrapPaths(cwd = process.cwd()): BootstrapPaths {
	return {
		cwd,
		envPath: path.resolve(cwd, ".env"),
		envExamplePath: path.resolve(cwd, ".env.example"),
		nodeModulesPath: path.resolve(cwd, "node_modules"),
	};
}

function runCommand(
	cwd: string,
	command: string,
	args: string[],
	env = process.env,
): void {
	const result = spawnSync(command, args, {
		cwd,
		env,
		stdio: "inherit",
	});
	if (result.error) throw result.error;
	if (result.status !== 0) {
		throw new Error(`${command} ${args.join(" ")} failed.`);
	}
}

function parseDotenv(text: string): DotenvEntry[] {
	return text.split(/\r?\n/).map((raw) => {
		const trimmed = raw.trim();
		if (!trimmed || trimmed.startsWith("#")) return { type: "raw", raw };

		const assignment = /^\s*(?:export\s+)?([\w]+)\s*=/.exec(raw);
		if (!assignment) return { type: "raw", raw };
		const key = assignment[1];

		return {
			type: "assignment",
			key,
			value: parseEnv(raw)[key] ?? "",
			raw,
		};
	});
}

function serializeDotenv(entries: DotenvEntry[], newline: string): string {
	const lines = entries.map((entry) => entry.raw);

	while (lines.length > 0 && lines[lines.length - 1] === "") {
		lines.pop();
	}

	return `${lines.join(newline)}${newline}`;
}

function readDefaultDatabaseUrl(cwd: string): string {
	const { envExamplePath } = resolveBootstrapPaths(cwd);
	if (!fs.existsSync(envExamplePath)) return defaultDatabaseUrl;
	const defaultEntry = parseDotenv(
		fs.readFileSync(envExamplePath, "utf8"),
	).find(
		(entry): entry is Extract<DotenvEntry, { type: "assignment" }> =>
			entry.type === "assignment" && entry.key === "DATABASE_URL",
	);
	return defaultEntry?.value ?? defaultDatabaseUrl;
}

function shouldNormalizeToSqliteDefault(
	currentDatabaseUrl: string,
	defaultDatabaseUrlForVariant: string,
): boolean {
	if (defaultDatabaseUrlForVariant !== defaultDatabaseUrl) return false;
	return (
		urlWithAuthorityPattern.test(currentDatabaseUrl) ||
		currentDatabaseUrl === "sqlite.db"
	);
}

function shouldUseVariantDatabaseDefault(
	currentDatabaseUrl: string,
	defaultDatabaseUrlForVariant: string,
): boolean {
	if (currentDatabaseUrl === defaultDatabaseUrlForVariant) return false;
	if (
		knownTemplateDatabaseDefaults.has(currentDatabaseUrl) &&
		knownTemplateDatabaseDefaults.has(defaultDatabaseUrlForVariant)
	) {
		return true;
	}
	return shouldNormalizeToSqliteDefault(
		currentDatabaseUrl,
		defaultDatabaseUrlForVariant,
	);
}

export function ensureEnvFile(cwd = process.cwd()): string {
	const { envPath, envExamplePath } = resolveBootstrapPaths(cwd);
	if (!fs.existsSync(envPath)) {
		fs.copyFileSync(envExamplePath, envPath);
		console.log("created .env from .env.example");
	}

	const currentText = fs.readFileSync(envPath, "utf8");
	const entries = parseDotenv(currentText);
	const defaultDatabaseUrlForVariant = readDefaultDatabaseUrl(cwd);
	const databaseEntry = entries.find(
		(entry): entry is Extract<DotenvEntry, { type: "assignment" }> =>
			entry.type === "assignment" && entry.key === "DATABASE_URL",
	);

	let databaseUrl = databaseEntry?.value ?? defaultDatabaseUrlForVariant;
	if (!databaseEntry) {
		entries.push({
			type: "assignment",
			key: "DATABASE_URL",
			value: databaseUrl,
			raw: `DATABASE_URL=${JSON.stringify(databaseUrl)}`,
		});
	} else if (
		shouldUseVariantDatabaseDefault(
			databaseEntry.value,
			defaultDatabaseUrlForVariant,
		)
	) {
		databaseUrl = defaultDatabaseUrlForVariant;
		databaseEntry.value = databaseUrl;
		databaseEntry.raw = `DATABASE_URL=${databaseUrl}`;
	} else {
		return databaseUrl;
	}

	const nextText = serializeDotenv(
		entries,
		currentText.includes("\r\n") ? "\r\n" : "\n",
	);
	if (nextText !== currentText) {
		fs.writeFileSync(envPath, nextText);
		console.log("updated .env for this database variant");
	}

	return databaseUrl;
}

function ensureDependencies(paths: BootstrapPaths): void {
	const { cwd, nodeModulesPath } = paths;
	if (fs.existsSync(nodeModulesPath)) return;

	console.log("installing dependencies");
	runCommand(cwd, "bun", ["install", "--frozen-lockfile"]);
}

export function main(cwd = process.cwd()): void {
	const paths = resolveBootstrapPaths(cwd);
	const databaseUrl = ensureEnvFile(cwd);
	ensureDependencies(paths);
	runCommand(cwd, "bun", ["run", "db:migrate"], {
		...process.env,
		DATABASE_URL: databaseUrl,
	});
	console.log("bootstrap complete");
}

if (import.meta.main) {
	main();
}
