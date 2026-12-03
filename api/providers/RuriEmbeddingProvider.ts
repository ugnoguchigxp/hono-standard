import type { FeatureExtractionPipeline } from "@huggingface/transformers";
import path from "node:path";
import { RURI_EMBEDDING } from "../config/ruriEmbedding";
import type { EmbeddingProvider, EmbeddingPurpose } from "./types";

const prefixes: Record<EmbeddingPurpose, string> = {
	query: "検索クエリ: ",
	document: "検索文書: ",
};

export class RuriEmbeddingProvider implements EmbeddingProvider {
	private extractor?: Promise<FeatureExtractionPipeline>;

	constructor(private readonly cacheDir = path.resolve("data/ruri-models")) {}

	async createEmbedding(
		input: string,
		purpose: EmbeddingPurpose,
	): Promise<number[]> {
		this.extractor ??= this.load(true)
			.catch(() => this.load(false))
			.catch((error) => {
				console.warn(
					"Ruri model could not be loaded. Full-text search is available.",
				);
				setTimeout(() => {
					this.extractor = undefined;
				}, 30_000).unref();
				throw new Error("Ruri model could not be loaded.", { cause: error });
			});
		const extractor = await this.extractor;
		const result = await extractor(prefixes[purpose] + input, {
			pooling: "mean",
			normalize: true,
		});
		if (
			!(result.data instanceof Float32Array) ||
			result.data.length !== RURI_EMBEDDING.dimensions
		) {
			throw new Error("Ruri returned an unexpected embedding shape.");
		}
		return Array.from(result.data);
	}

	private async load(
		localFilesOnly: boolean,
	): Promise<FeatureExtractionPipeline> {
		const { AutoTokenizer, AutoModel, FeatureExtractionPipeline } =
			await import("@huggingface/transformers");
		const cachedFiles = {
			cache_dir: this.cacheDir,
			local_files_only: localFilesOnly,
		};
		// AutoTokenizer probes Hub metadata for a repository ID even in local-only mode.
		const tokenizerPath = localFilesOnly
			? path.resolve(
					this.cacheDir,
					RURI_EMBEDDING.tokenizer,
					RURI_EMBEDDING.tokenizerRevision,
				)
			: RURI_EMBEDDING.tokenizer;
		const tokenizer = await AutoTokenizer.from_pretrained(tokenizerPath, {
			revision: RURI_EMBEDDING.tokenizerRevision,
			...cachedFiles,
		});
		const model = await AutoModel.from_pretrained(RURI_EMBEDDING.model, {
			revision: RURI_EMBEDDING.modelRevision,
			...cachedFiles,
			dtype: RURI_EMBEDDING.dtype,
			device: "cpu",
			session_options: { intraOpNumThreads: 2 },
		});
		return new FeatureExtractionPipeline({
			task: "feature-extraction",
			model,
			tokenizer,
		});
	}
}
