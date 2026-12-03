import { mkdir } from "node:fs/promises";
import path from "node:path";
import { createDbRuntime } from "../db";
import { importMarkdownDirectory } from "../modules/sources/markdown-importer.service";
import { SourceRepository } from "../modules/sources/source.repository";
import { RuriEmbeddingProvider } from "../providers/RuriEmbeddingProvider";
import { readAppEnv } from "../app/env";

async function main() {
	const env = readAppEnv();
	const dbRuntime = createDbRuntime(env);

	try {
		await dbRuntime.checkReady();
		await mkdir(path.resolve(env.contentRoot, "pages"), { recursive: true });

		const sourceRepository = new SourceRepository(
			dbRuntime.client,
			new RuriEmbeddingProvider(),
		);
		const result = await importMarkdownDirectory({
			contentRoot: env.contentRoot,
			sourceRepository,
		});

		console.log(
			JSON.stringify(
				{
					ok: true,
					contentRoot: env.contentRoot,
					...result,
					pendingFragmentEmbeddings:
						await sourceRepository.countPendingSourceFragmentEmbeddings(),
				},
				null,
				2,
			),
		);
	} finally {
		await dbRuntime.close();
	}
}

await main();
