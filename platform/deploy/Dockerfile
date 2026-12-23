FROM oven/bun:1.4.4-slim
USER root
WORKDIR /app
RUN mkdir -p /app/deploy /data /run/prism \
    && chown bun:bun /data /run/prism \
    && chmod 0700 /data /run/prism
COPY database.ts schema.ts migrate.ts store.ts server.ts provider.ts catalog.ts directory.ts billing.ts gateway.ts device.ts ./
COPY app.js catalog.js directory.js billing.js style.css catalog.css directory.css billing.css index.html ./
USER bun
ENTRYPOINT ["bun", "--no-env-file"]
CMD ["server.ts"]
