import { eq } from "drizzle-orm";
import type { AppDatabase, AppDatabaseClient } from "../../db";
import { userSettings } from "../../db/schema";

const GLOBAL_SYSTEM_CONTEXT_KEY = "__global_system_context__";
const LEGACY_KEYS = ["local", "global", "system"];

export type SystemContextRecord = {
	userId: string;
	systemContext: string;
	instructionLocale: string;
	createdAt: Date;
	updatedAt: Date;
};

export class SettingsRepository {
	constructor(private readonly db: AppDatabaseClient) {}

	private findRecord(db: Pick<AppDatabase, "query">, userId: string) {
		return db.query.userSettings
			.findFirst({
				where: eq(userSettings.userId, userId),
			})
			.sync();
	}

	private async ensureGlobalRecord(): Promise<SystemContextRecord> {
		const existing = this.findRecord(this.db.read, GLOBAL_SYSTEM_CONTEXT_KEY);
		if (existing) return existing;

		return this.db.write.execute((db) =>
			db.transaction(
				(tx) => {
					const global = this.findRecord(tx, GLOBAL_SYSTEM_CONTEXT_KEY);
					if (global) return global;

					const legacy = LEGACY_KEYS.map((key) =>
						this.findRecord(tx, key),
					).find(Boolean);
					return tx
						.insert(userSettings)
						.values({
							userId: GLOBAL_SYSTEM_CONTEXT_KEY,
							systemContext: legacy?.systemContext ?? "",
							instructionLocale: legacy?.instructionLocale ?? "ja-JP",
						})
						.returning()
						.get();
				},
				{ behavior: "immediate" },
			),
		);
	}

	async getSystemContext(): Promise<SystemContextRecord> {
		return await this.ensureGlobalRecord();
	}

	async getSystemContextForUser(userId: string): Promise<SystemContextRecord> {
		const normalizedUserId = userId.trim();
		if (!normalizedUserId) {
			return this.ensureGlobalRecord();
		}
		if (normalizedUserId === GLOBAL_SYSTEM_CONTEXT_KEY) {
			return this.ensureGlobalRecord();
		}
		const userRecord = this.findRecord(this.db.read, normalizedUserId);
		if (userRecord) {
			return userRecord;
		}
		return this.ensureGlobalRecord();
	}

	async updateSystemContext(
		systemContext: string,
		userId?: string,
		instructionLocale?: string,
	): Promise<SystemContextRecord> {
		const normalizedUserId = userId?.trim();
		const targetUserId =
			normalizedUserId && normalizedUserId !== GLOBAL_SYSTEM_CONTEXT_KEY
				? normalizedUserId
				: GLOBAL_SYSTEM_CONTEXT_KEY;
		if (targetUserId === GLOBAL_SYSTEM_CONTEXT_KEY) {
			await this.ensureGlobalRecord();
		}
		const now = new Date();
		return this.db.write.execute((db) =>
			db
				.insert(userSettings)
				.values({
					userId: targetUserId,
					systemContext,
					instructionLocale: instructionLocale ?? "ja-JP",
					updatedAt: now,
				})
				.onConflictDoUpdate({
					target: userSettings.userId,
					set: {
						systemContext,
						...(instructionLocale ? { instructionLocale } : {}),
						updatedAt: now,
					},
				})
				.returning()
				.get(),
		);
	}
}
