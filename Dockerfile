FROM oven/bun:1.4.5

WORKDIR /app

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

COPY . .
RUN bun run build

RUN groupadd --gid 10001 appuser \
	&& useradd --uid 10001 --gid appuser --create-home --shell /usr/sbin/nologin appuser \
	&& mkdir -p /data \
	&& chown -R appuser:appuser /app /data

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=5173
ENV DATABASE_URL=/data/sqlite.db
ENV CONTENT_ROOT=/data/wiki-knowledge

EXPOSE 5173

HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
	CMD bun -e "const response = await fetch('http://127.0.0.1:' + (process.env.PORT ?? '5173') + '/api/ready'); if (!response.ok) process.exit(1)"

USER appuser

CMD ["sh", "-c", "bun run db:migrate && exec bun api/app/server.ts"]
