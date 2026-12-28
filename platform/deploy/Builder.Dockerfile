FROM oven/bun:1.4.4-slim AS compiler
USER root
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates curl unzip zstd nsis mono-mcs libmono-system-drawing4.0-cil libgdiplus \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /opt
RUN curl -fsSL --retry 3 -o net48.zip https://api.nuget.org/v3-flatcontainer/microsoft.netframework.referenceassemblies.net48/1.0.3/microsoft.netframework.referenceassemblies.net48.1.0.3.nupkg \
    && echo '8a7e348538e7eb91351696911689f49e3d4f63f8bab517432bbe159b8b1104a2  net48.zip' | sha256sum -c - \
    && unzip -q net48.zip 'build/.NETFramework/v4.8/*' && mv build/.NETFramework/v4.8 refs \
    && rm net48.zip

# Reuse the same checked x64 distribution as the native Windows packager.
FROM compiler AS runtime
RUN mkdir -p tools/desktop \
    && curl -fsSL --retry 3 -o desktop.exe https://github.com/anomalyco/opencode/releases/download/v2.6.7/opencode-desktop-win-x64.exe \
    && echo 'a1c01f9824289eab1dbf34abcf0baf4c96d2bfcca121eb4f81ae53109b0c120c  desktop.exe' | sha256sum -c - \
    && dd if=desktop.exe of=desktop.tar.zst bs=1M skip=774818 count=165398227 iflag=skip_bytes,count_bytes status=none \
    && echo '3c855acb106e07dd25f38dce29c95c537a5a95311ff3f5ab32df5bdb0a15c564  desktop.tar.zst' | sha256sum -c - \
    && tar --zstd -xf desktop.tar.zst -C tools/desktop && rm desktop.exe desktop.tar.zst
RUN curl -fsSL --retry 3 -o bun.tgz https://registry.npmjs.org/@oven/bun-windows-x64/-/bun-windows-x64-1.4.4.tgz \
    && echo '2fa598bc6c8d20440929f9c18b6363c15323274dc0fc5031e33ea209e687121c  bun.tgz' | sha256sum -c - \
    && tar -xzf bun.tgz -C tools --strip-components=2 package/bin/bun.exe && rm bun.tgz \
    && curl -fsSL --retry 3 -o tools/BUN-LICENSE.md https://raw.githubusercontent.com/oven-sh/bun/bun-v1.4.4/LICENSE.md \
    && echo '362fe32c954ec829240bd7429c53d705eef08c6bfa45ffc2d02005f857cba4dd  tools/BUN-LICENSE.md' | sha256sum -c -

FROM runtime AS builder
COPY packages/desktop/apps/desktop/assets/icon-dev/icon.ico tools/prism.ico
COPY package.json /app/package.json
COPY platform/release.ts /app/platform/release.ts
COPY platform/deploy/builder.ts /app/platform/deploy/builder.ts
COPY platform/client /app/platform/client
RUN printf '%s\n' 'class ConvertIcon { static void Main(string[] paths) { System.IO.File.WriteAllBytes(paths[1], IconFile.FromPng(System.IO.File.ReadAllBytes(paths[0]))); } }' > icon.cs \
    && mcs -r:System.Drawing -out:icon.exe icon.cs /app/platform/client/native/windows/IconFile.cs \
    && bun --no-env-file -e 'const pkg=await Bun.file("/app/package.json").json(); if (pkg.version!==(await Bun.file("tools/desktop/opencode-cli.version").text()).trim() || pkg.packageManager!=="bun@"+Bun.version) throw Error("Update the pinned desktop and Bun payloads first")' \
    && mkdir -p /keys && chown bun:bun /keys && chmod 0700 /keys
WORKDIR /app/platform
USER bun
ENTRYPOINT ["bun","--no-env-file"]
CMD ["client/native/windows/worker.ts"]
