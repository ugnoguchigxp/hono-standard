import { describe, expect, it, vi } from "vitest";
import { conversations, retrievalLogs } from "../../db/schema";
import { ChatService } from "./chat.service";

const createDbMock = () => {
	const inserted: Array<{ table: unknown; values: unknown }> = [];
	let messageIndex = 0;

	const tx = {
		query: {
			conversations: {
				findFirst: vi.fn(() => ({ sync: () => null })),
			},
		},
		insert: vi.fn((table: unknown) => ({
			values: vi.fn((values: unknown) => {
				inserted.push({ table, values });
				return {
					returning: () => ({
						get: () => ({
							id: table === conversations
								? "conversation-1"
								: `message-${++messageIndex}`,
						}),
					}),
					run: vi.fn(),
				};
			}),
		})),
		update: vi.fn(() => ({
			set: () => ({
				where: () => ({ run: vi.fn() }),
			}),
		})),
	};
	const db = {
		read: { query: tx.query },
		write: {
			execute: (operation: (db: {
				transaction: (write: (transaction: typeof tx) => unknown) => unknown;
			}) => unknown) => Promise.resolve(operation({ transaction: (write) => write(tx) })),
		},
	};

	return { db, inserted, tx };
};

describe("ChatService", () => {
	it("stores new conversations with the authenticated user id", async () => {
		const { db, inserted } = createDbMock();
		const llmProvider = {
			chatCompletion: vi.fn().mockResolvedValue({
				id: "decision-1",
				content: '{"shouldSearch":false,"answer":"answer"}',
			}),
		};
		const service = new ChatService({
			db: db as never,
			llmProvider,
			evidenceCollector: { collect: vi.fn() } as never,
		});

		const result = await service.run({
			userId: "user-1",
			messages: [{ role: "user", content: "hello" }],
		});

		expect(result.conversationId).toBe("conversation-1");
		expect(inserted).toContainEqual({
			table: conversations,
			values: {
				userId: "user-1",
				title: "hello",
				metadata: {},
			},
		});
		expect(inserted.some((entry) => entry.table === retrievalLogs)).toBe(true);
	});

	it("rejects an existing conversation id outside the authenticated user's scope", async () => {
		const { db, tx } = createDbMock();
		const llmProvider = {
			chatCompletion: vi.fn().mockResolvedValue({
				id: "decision-1",
				content: '{"shouldSearch":false,"answer":"answer"}',
			}),
		};
		const service = new ChatService({
			db: db as never,
			llmProvider,
			evidenceCollector: { collect: vi.fn() } as never,
		});

		await expect(
			service.run({
				userId: "user-1",
				conversationId: "00000000-0000-0000-0000-000000000001",
				messages: [{ role: "user", content: "hello" }],
			}),
		).rejects.toThrow("Conversation not found.");

		expect(llmProvider.chatCompletion).not.toHaveBeenCalled();
		expect(tx.insert).not.toHaveBeenCalledWith(conversations);
	});
});
