import { expect, test } from "@playwright/test";

test("searches indexed Markdown and persists a grounded RAG turn in SQLite", async ({
	request,
	baseURL,
}) => {
	const headers = { Origin: baseURL ?? "" };
	const login = await request.post("/api/auth/login", {
		headers,
		data: { email: "admin@example.com", password: "password123456" },
	});
	expect(login.status()).toBe(200);

	const query = "会話履歴";
	const search = await request.post("/api/search", {
		headers,
		data: { query, category: "tech" },
	});
	expect(search.status()).toBe(200);
	const results = await search.json();
	expect(results.textResults[0].sourceUri).toMatch(/sqlite\.md$/);
	expect(results.vectorResults[0].vectorScore).toBeCloseTo(1);
	const fragmentId = results.textResults[0].id;

	const chat = await request.post("/api/chat", {
		headers,
		data: { messages: [{ role: "user", content: query }], category: "tech" },
	});
	expect(chat.status()).toBe(200);
	const turn = await chat.json();
	expect(turn.text).toBe("SQLiteに会話履歴を保存できます。");
	expect(turn.citations).toHaveLength(1);
	expect(turn.retrieved[0].id).toBe(fragmentId);

	const conversationUrl = `/api/chat/conversations/${turn.conversationId}`;
	const history = await request.get(`${conversationUrl}/messages`);
	expect(history.status()).toBe(200);
	const conversation = await history.json();
	expect(conversation.items.map((message: { role: string }) => message.role))
		.toEqual(["user", "assistant"]);
	const storedArtifact = conversation.items[1].artifacts[0];
	expect(storedArtifact).toMatchObject({ id: turn.artifacts[0].id, type: "markdown", title: "Notes", version: 1 });

	const retrievalLogs = await request.get(`${conversationUrl}/retrieval-logs`);
	expect(retrievalLogs.status()).toBe(200);
	expect((await retrievalLogs.json()).items[0]).toMatchObject({
		query,
		fragmentIds: [fragmentId],
	});

	const artifact = await request.put(`/api/artifacts/${storedArtifact.id}`, {
		headers,
		data: { title: "Updated notes", content: "# Updated" },
	});
	expect(artifact.status()).toBe(200);
	expect(await artifact.json()).toMatchObject({ title: "Updated notes", version: 2 });
});
