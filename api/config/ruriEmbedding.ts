export const RURI_EMBEDDING = {
	tokenizer: "cl-nagoya/ruri-v3-30m",
	tokenizerRevision: "24899e5de370b56d179604a007c0d727bf144504",
	model: "onnx-community/ruri-v3-30m-ONNX",
	modelRevision: "1b41a27f31213fc55a9c4653c067770e39406408",
	dtype: "q8",
	dimensions: 256,
} as const;

export const RURI_EMBEDDING_ID = [
	RURI_EMBEDDING.model,
	RURI_EMBEDDING.modelRevision,
	RURI_EMBEDDING.tokenizerRevision,
	RURI_EMBEDDING.dtype,
].join(":");
