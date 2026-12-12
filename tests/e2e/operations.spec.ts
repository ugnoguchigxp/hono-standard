import { expect, test } from "@playwright/test";

test("liveness and database readiness are separate endpoints", async ({
	request,
}) => {
	const health = await request.get("/api/health");
	expect(health.status()).toBe(200);
	expect((await health.json()).status).toBe("ok");
	const ready = await request.get("/api/ready");
	expect(ready.status()).toBe(200);
	expect(ready.headers()["cache-control"]).toBe("no-store");
	expect((await ready.json()).status).toBe("ready");
});

test("stores document vectors and returns the nearest match", async ({
	request,
}) => {
	const embedding = [
		Math.random() + 0.1,
		Math.random() + 0.1,
		Math.random() + 0.1,
	];
	const near = await request.post("/api/documents", {
		data: { content: "Near vector", embedding },
	});
	expect(near.status()).toBe(201);
	const document = await near.json();
	const far = await request.post("/api/documents", {
		data: {
			content: "Opposite vector",
			embedding: embedding.map((part) => -part),
		},
	});
	expect(far.status()).toBe(201);

	const response = await request.post("/api/documents/search", {
		data: { embedding, limit: 1 },
	});
	expect(response.status()).toBe(200);
	const matches = await response.json();
	expect(matches).toHaveLength(1);
	expect(matches[0]).toMatchObject({ id: document.id, content: "Near vector" });
	expect(matches[0].similarity).toBeCloseTo(1);
});
