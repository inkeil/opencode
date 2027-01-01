FROM oven/bun:1.4.4-slim
USER root
WORKDIR /app
RUN mkdir -p /app/deploy /data /run/prism \
    && chown bun:bun /data /run/prism \
    && chmod 0700 /data /run/prism
COPY database.ts schema.ts migrate.ts store.ts server.ts oauth.ts identity.ts cas.ts management.ts builds.ts release.ts provider.ts catalog.ts profile.ts models-dev.json model-test.ts directory.ts billing.ts gateway.ts device.ts skills.ts ./
COPY web/app.js web/console.css web/index.html web/huanghuai.png web/huanghuai-university.png ./web/
COPY client/model-order.ts client/model-response.ts ./client/
USER bun
ENTRYPOINT ["bun", "--no-env-file"]
CMD ["server.ts"]
