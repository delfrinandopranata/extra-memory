FROM oven/bun:1.4-debian
RUN groupadd --system --gid 1001 memory \
 && useradd --system --uid 1001 --gid memory --no-create-home --shell /usr/sbin/nologin memory
WORKDIR /app
COPY main.ts xm.ts redact.ts db.ts transfer.ts ./
EXPOSE 8082
USER memory
CMD ["bun", "run", "main.ts"]
