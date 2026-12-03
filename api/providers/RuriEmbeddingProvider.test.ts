import path from "node:path";
import { beforeEach, expect, it, vi } from "vitest";
import { RURI_EMBEDDING } from "../config/ruriEmbedding";
import { RuriEmbeddingProvider } from "./RuriEmbeddingProvider";

const sdk = vi.hoisted(() => ({
	model: vi.fn(),
	tokenizer: vi.fn(),
	extract: vi.fn(),
}));

vi.mock("@huggingface/transformers", () => ({
	AutoModel: { from_pretrained: sdk.model },
	AutoTokenizer: { from_pretrained: sdk.tokenizer },
	FeatureExtractionPipeline: function () {
		return sdk.extract;
	},
}));

const vector = Float32Array.of(1, ...Array(255).fill(0));
beforeEach(() => {
	vi.resetAllMocks();
	sdk.extract.mockResolvedValue({ data: vector });
});

it("shares the pinned CPU model and applies the two Ruri retrieval prefixes", async () => {
	const provider = new RuriEmbeddingProvider("fixture-model-cache");
	const results = await Promise.all([
		provider.createEmbedding("返却日は？", "query"),
		provider.createEmbedding("貸出期間は7日間です。", "document"),
	]);

	expect(sdk.model).toHaveBeenCalledExactlyOnceWith(RURI_EMBEDDING.model, {
		revision: RURI_EMBEDDING.modelRevision,
		cache_dir: "fixture-model-cache",
		local_files_only: true,
		dtype: "q8",
		device: "cpu",
		session_options: { intraOpNumThreads: 2 },
	});
	expect(sdk.tokenizer).toHaveBeenCalledExactlyOnceWith(path.resolve(
		"fixture-model-cache", RURI_EMBEDDING.tokenizer, RURI_EMBEDDING.tokenizerRevision,
	), {
		revision: RURI_EMBEDDING.tokenizerRevision, cache_dir: "fixture-model-cache", local_files_only: true,
	});
	expect(sdk.extract.mock.calls).toEqual([
		["検索クエリ: 返却日は？", { pooling: "mean", normalize: true }],
		["検索文書: 貸出期間は7日間です。", { pooling: "mean", normalize: true }],
	]);
	expect(results).toEqual([Array.from(vector), Array.from(vector)]);
});

it("downloads only after a cache miss", async () => {
	sdk.tokenizer.mockRejectedValueOnce(new Error("tokenizer cache miss"));
	const provider = new RuriEmbeddingProvider("fixture-model-cache");
	await expect(provider.createEmbedding("貸出", "query")).resolves.toEqual(Array.from(vector));
	expect(sdk.tokenizer).toHaveBeenCalledTimes(2);
	expect(sdk.tokenizer).toHaveBeenLastCalledWith(RURI_EMBEDDING.tokenizer, expect.objectContaining({
		local_files_only: false,
	}));
	expect(sdk.model).toHaveBeenCalledExactlyOnceWith(RURI_EMBEDDING.model, expect.objectContaining({
		local_files_only: false,
	}));
});
