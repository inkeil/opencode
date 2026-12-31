FROM oven/bun:1.4.4-slim AS compiler
USER root
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates curl nsis \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /opt

# Windows and Docker consume the same translated and patched desktop.
FROM compiler AS runtime
RUN mkdir -p tools
RUN curl -fsSL --retry 3 -o bun.tgz https://registry.npmjs.org/@oven/bun-windows-x64/-/bun-windows-x64-1.4.4.tgz \
    && echo '2fa598bc6c8d20440929f9c18b6363c15323274dc0fc5031e33ea209e687121c  bun.tgz' | sha256sum -c - \
    && tar -xzf bun.tgz -C tools --strip-components=2 package/bin/bun.exe && rm bun.tgz \
    && curl -fsSL --retry 3 -o tools/BUN-LICENSE.md https://raw.githubusercontent.com/oven-sh/bun/bun-v1.4.4/LICENSE.md \
    && echo '362fe32c954ec829240bd7429c53d705eef08c6bfa45ffc2d02005f857cba4dd  tools/BUN-LICENSE.md' | sha256sum -c -
COPY platform/client/native/windows/ast-grep.ts /app/platform/client/native/windows/ast-grep.ts
RUN bun --no-env-file /app/platform/client/native/windows/ast-grep.ts --download /opt/tools

FROM runtime AS builder
COPY packages/desktop/apps/desktop/assets/icon-dev/icon.ico tools/prism.ico
COPY package.json /app/package.json
COPY platform/release.ts /app/platform/release.ts
COPY platform/deploy/builder.ts /app/platform/deploy/builder.ts
COPY platform/client /app/platform/client
# Native templates are built once, outside this signing image.
RUN cp /app/platform/client/native/windows/prebuilt/prism-launcher.exe /app/platform/client/native/windows/prebuilt/stamp.js tools/ \
    && cp /app/platform/client/native/windows/prebuilt/browse.exe /app/platform/client/native/windows/prebuilt/BROWSE-LICENSE tools/ \
    && bun --no-env-file /app/platform/client/native/windows/browse.ts --verify /opt/tools \
    && ln -s /app/platform/client/native/windows/prebuilt/workspace /opt/tools/desktop \
    && cd /opt/tools/desktop && bun --no-env-file -e 'const pkg=await Bun.file("/app/package.json").json(), files=await Bun.file("prism-workspace.json").json(); if(pkg.version!==(await Bun.file("opencode-cli.version").text()).trim() || pkg.packageManager!=="bun@"+Bun.version) throw Error("Update the pinned desktop and Bun payloads first"); for (const f of ["opencode-cli.exe","opencode-cli.version","opencode-desktop.exe","opencode-desktop.dll","i18n/zh.txt","i18n/zh.spans"]) {const h=new Bun.CryptoHasher("sha256"); for await (const chunk of Bun.file(f).stream()) h.update(chunk); if (h.digest("hex").toUpperCase()!==files[f]) throw Error("Workspace checksum mismatch: "+f)}' \
    && cd /opt \
    && mkdir -p /keys && chown bun:bun /keys && chmod 0700 /keys
WORKDIR /app/platform
USER bun
ENTRYPOINT ["bun","--no-env-file"]
CMD ["client/native/windows/worker.ts"]
