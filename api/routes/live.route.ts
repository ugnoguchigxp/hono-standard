import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import {
	liveIdSchema,
	liveMessageSchema,
	liveSessionRequestSchema,
} from "../../shared/schemas/live.schema";
import { getAuthContextUser } from "../modules/auth/context";
import type { LiveSessionService } from "../modules/live/live-session.service";

const sessionParams = z.object({ sessionId: liveIdSchema });

export function createLiveRoute(service: LiveSessionService) {
	return new Hono()
		.use("*", async (c, next) => {
			c.header("Cache-Control", "no-store");
			await next();
		})
		.get("/config", (c) => c.json(service.getConfig()))
		.post(
			"/sessions",
			bodyLimit({ maxSize: 262_144 }),
			zValidator("json", liveSessionRequestSchema),
			async (c) => {
				const { userId } = getAuthContextUser(c);
				const answer = await service.start(
					userId,
					c.req.valid("json"),
					c.req.raw.signal,
				);
				return c.json(answer, 201);
			},
		)
		.get("/sessions/:sessionId", zValidator("param", sessionParams), (c) => {
			const { userId } = getAuthContextUser(c);
			return c.json(
				service.getSnapshot(userId, c.req.valid("param").sessionId),
			);
		})
		.post(
			"/sessions/:sessionId/messages",
			zValidator("param", sessionParams),
			zValidator("json", liveMessageSchema),
			(c) => {
				const { userId } = getAuthContextUser(c);
				service.sendMessage(
					userId,
					c.req.valid("param").sessionId,
					c.req.valid("json").text,
				);
				return c.json({ ok: true }, 202);
			},
		)
		.delete("/sessions/:sessionId", zValidator("param", sessionParams), (c) => {
			const { userId } = getAuthContextUser(c);
			service.stop(userId, c.req.valid("param").sessionId);
			return c.json({ ok: true }, 202);
		});
}
