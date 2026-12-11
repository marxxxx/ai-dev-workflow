# syntax=docker/dockerfile:1
# Reusable agent tool runtime, one image per stack. Layers go from stable to volatile:
# core -> stack -> harness CLIs -> runtime scripts, so a harness bump rebuilds only its own layer and
# those above it. Built by docker/build.mjs; or by hand, with STACK=generic|node|dotnet:
#   docker build -f docker/Dockerfile --build-arg STACK=node -t ai-dev-workflow-node docker
ARG STACK=generic

FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS core

ENV DEBIAN_FRONTEND=noninteractive \
    APP_USER=dev \
    APP_HOME=/home/dev \
    AGENT_TOOLS_PACKAGE=/opt/agent-tools/package.json \
    AZURE_CORE_COLLECT_TELEMETRY=false \
    AZURE_EXTENSION_DIR=/opt/azure-cli/extensions \
    PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright \
    UV_INSTALL_DIR=/usr/local/bin \
    UV_NO_MODIFY_PATH=1 \
    UV_TOOL_BIN_DIR=/opt/uv/bin \
    UV_TOOL_DIR=/opt/uv/tools \
    UV_PYTHON_INSTALL_DIR=/opt/uv/python \
    PATH=/usr/local/bin:/opt/uv/bin:/opt/agent-tools/node_modules/.bin:/usr/sbin:/usr/bin:/sbin:/bin

# System utilities, GitHub CLI, Azure CLI, Docker CLI and libraries required by Chromium. openssl is
# listed explicitly: the entrypoint uses it to convert mounted DER company root certificates. The
# Docker CLI (with buildx and compose) has no daemon here; the opt-in dind overlay provides one.
# Vendor/apt repository contents remain mutable; inventory.json does not claim byte-identical builds.
ARG AZURE_CLI_VERSION=2.94.1-1~bookworm
ARG DOCKER_CLI_VERSION=5:29.10.2-1~debian.12~bookworm
ARG DOCKER_BUILDX_VERSION=0.39.1-1~debian.12~bookworm
ARG DOCKER_COMPOSE_VERSION=5.8.1-1~debian.12~bookworm
# Bumped by `inventory.mjs update --core`: a new value invalidates this layer and everything after it.
# The upgrade applies the Debian security fixes released since the pinned base image was built.
ARG CORE_REFRESH=2026-12-11
RUN set -eux; \
    echo "core refresh ${CORE_REFRESH}"; \
    apt-get update; \
    apt-get upgrade -y --no-install-recommends; \
    apt-get install -y --no-install-recommends \
      ca-certificates curl git gnupg gosu libsecret-1-0 openssl python3 ripgrep xz-utils; \
    install -m 0755 -d /etc/apt/keyrings; \
    curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg \
      -o /etc/apt/keyrings/githubcli-archive-keyring.gpg; \
    chmod go+r /etc/apt/keyrings/githubcli-archive-keyring.gpg; \
    echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" \
      > /etc/apt/sources.list.d/github-cli.list; \
    curl -fsSL https://packages.microsoft.com/keys/microsoft.asc -o /tmp/microsoft.asc; \
    gpg --dearmor -o /etc/apt/keyrings/microsoft.gpg /tmp/microsoft.asc; \
    rm /tmp/microsoft.asc; \
    chmod go+r /etc/apt/keyrings/microsoft.gpg; \
    echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/microsoft.gpg] https://packages.microsoft.com/repos/azure-cli/ bookworm main" \
      > /etc/apt/sources.list.d/azure-cli.list; \
    curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc; \
    chmod go+r /etc/apt/keyrings/docker.asc; \
    echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian bookworm stable" \
      > /etc/apt/sources.list.d/docker.list; \
    apt-get update; \
    apt-get install -y --no-install-recommends gh "azure-cli=${AZURE_CLI_VERSION}" \
      "docker-ce-cli=${DOCKER_CLI_VERSION}" "docker-buildx-plugin=${DOCKER_BUILDX_VERSION}" \
      "docker-compose-plugin=${DOCKER_COMPOSE_VERSION}"; \
    rm -rf /var/lib/apt/lists/*

# Azure CLI extensions live in the image, not in the persisted ~/.azure of the home volume.
ARG AZURE_DEVOPS_EXTENSION_VERSION=1.0.12
RUN set -eux; \
    az extension add --name azure-devops --version "${AZURE_DEVOPS_EXTENSION_VERSION}" --yes --only-show-errors; \
    chmod -R a+rX "${AZURE_EXTENSION_DIR}"; \
    rm -rf /root/.azure

# Gitea CLI for ticketing.backend gitea, checked against the checksum published next to the binary.
ARG TEA_VERSION=0.16.0
RUN set -eux; \
    file="tea-${TEA_VERSION}-linux-$(dpkg --print-architecture)"; \
    cd /tmp; \
    curl -fsSLO "https://dl.gitea.com/tea/${TEA_VERSION}/${file}"; \
    curl -fsSLO "https://dl.gitea.com/tea/${TEA_VERSION}/${file}.sha256"; \
    sha256sum -c "${file}.sha256"; \
    install -m 0755 "${file}" /usr/local/bin/tea; \
    rm "${file}" "${file}.sha256"

# Keep a stable non-root identity while allowing entrypoint remapping for Linux hosts.
RUN set -eux; \
    userdel node; \
    groupadd --gid 1000 "${APP_USER}"; \
    useradd --uid 1000 --gid 1000 --create-home --home-dir "${APP_HOME}" --shell /bin/bash "${APP_USER}"

# Every Node CLI and MCP server except the harness CLIs is resolved by the committed lockfile under
# one prefix. The harness CLIs follow in layers of their own, after the stack.
COPY tools/package.json tools/package-lock.json /opt/agent-tools/
RUN set -eux; \
    npm ci --prefix /opt/agent-tools --omit=dev --no-audit --no-fund; \
    chmod 0755 /opt/agent-tools/node_modules/@ccusage/ccusage-linux-x64/bin/ccusage; \
    npm cache clean --force

# Install Chromium from the exact Playwright revision used by @playwright/mcp.
RUN set -eux; \
    /opt/agent-tools/node_modules/.bin/playwright install-deps chromium; \
    /opt/agent-tools/node_modules/.bin/playwright install chromium; \
    chmod -R a+rX "${PLAYWRIGHT_BROWSERS_PATH}"; \
    rm -rf /var/lib/apt/lists/*

# Pin uv and install Serena as a real offline-usable tool, including its Python runtime.
COPY tools/prepare-serena-config.mjs tools/serena-typescript.mjs /tmp/
ARG UV_VERSION=0.13.14
ARG SERENA_REVISION=09b14b9bdb688bb911d7084b729283fe38de913c
RUN set -eux; \
    curl -LsSf "https://astral.sh/uv/${UV_VERSION}/install.sh" -o /tmp/install-uv.sh; \
    sh /tmp/install-uv.sh; \
    rm /tmp/install-uv.sh; \
    uv --version | grep -F "${UV_VERSION}"; \
    mkdir -p /opt/uv/bin /opt/uv/tools /opt/uv/python; \
    uv tool install --python 3.12 "git+https://github.com/oraios/serena.git@${SERENA_REVISION}"; \
    /opt/uv/bin/serena --help >/dev/null; \
    mkdir -p /opt/serena-runtime; \
    node /tmp/prepare-serena-config.mjs \
      /opt/uv/tools/serena-agent/lib/python3.12/site-packages/serena/resources/serena_config.template.yml \
      /opt/serena-runtime/serena_config.yml; \
    node /tmp/serena-typescript.mjs \
      /opt/uv/tools/serena-agent/lib/python3.12/site-packages/solidlsp/language_servers/typescript_language_server.py \
      /opt/agent-tools/node_modules/typescript-serena \
      /opt/serena-runtime/ls; \
    rm /tmp/prepare-serena-config.mjs /tmp/serena-typescript.mjs; \
    chmod -R a+rX,go-w /opt/serena-runtime/ls; \
    chmod -R a+rX /opt/uv

# Pin and validate the complete Superpowers plugin source. Each harness loads this local checkout.
ARG SUPERPOWERS_REVISION=22f0b463e7a5e579904dd6211a520321035526f7
RUN set -eux; \
    git init /opt/superpowers; \
    git -C /opt/superpowers remote add origin https://github.com/obra/superpowers.git; \
    git -C /opt/superpowers fetch --depth 1 origin "${SUPERPOWERS_REVISION}"; \
    git -C /opt/superpowers checkout --detach FETCH_HEAD; \
    test "$(git -C /opt/superpowers rev-parse HEAD)" = "${SUPERPOWERS_REVISION}"; \
    test -f /opt/superpowers/.codex-plugin/plugin.json; \
    test -f /opt/superpowers/skills/using-superpowers/SKILL.md; \
    rm -rf /opt/superpowers/.git

# The generic image (ai-dev-workflow) adds no stack on top of the core.
FROM core AS stack-generic

FROM core AS stack-node

ENV DEBIAN_FRONTEND=noninteractive \
    IMAGE_VARIANT=node

# The headless JRE runs Java-based Node tooling such as @openapitools/openapi-generator-cli.
RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends build-essential default-jre-headless g++ make python3; \
    rm -rf /var/lib/apt/lists/*; \
    gcc --version; \
    java -version

FROM core AS stack-dotnet

ENV DEBIAN_FRONTEND=noninteractive \
    DOTNET_ROOT=/usr/share/dotnet \
    DOTNET_CLI_TELEMETRY_OPTOUT=1 \
    DOTNET_SKIP_FIRST_TIME_EXPERIENCE=1 \
    DOTNET_NOLOGO=1 \
    IMAGE_VARIANT=dotnet \
    ArtifactsPath=/home/dev/artifacts \
    NUGET_PACKAGES=/home/dev/.nuget/packages \
    SSL_CERT_DIR=/home/dev/.aspnet/dev-certs/trust:/etc/ssl/certs \
    PATH=/usr/share/dotnet:/opt/dotnet-tools:/usr/local/bin:/opt/uv/bin:/opt/agent-tools/node_modules/.bin:/usr/sbin:/usr/bin:/sbin:/bin

# libnss3-tools (certutil) and openssl let dotnet dev-certs trust its certificate on Linux.
# dotnet-ef goes to /opt/dotnet-tools, not the /home/dev volume; its restore uses a throwaway cache.
ARG DOTNET_SDK_VERSION=10.0.405
ARG DOTNET_EF_VERSION=10.0.16
RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends libicu72 libnss3-tools libssl3 openssl; \
    rm -rf /var/lib/apt/lists/*; \
    curl -fsSL https://dot.net/v1/dotnet-install.sh -o /tmp/dotnet-install.sh; \
    chmod +x /tmp/dotnet-install.sh; \
    /tmp/dotnet-install.sh --version "${DOTNET_SDK_VERSION}" --install-dir "${DOTNET_ROOT}"; \
    rm /tmp/dotnet-install.sh; \
    chmod -R a+rX "${DOTNET_ROOT}"; \
    ln -s "${DOTNET_ROOT}/dotnet" /usr/local/bin/dotnet; \
    NUGET_PACKAGES=/tmp/nuget-packages dotnet tool install dotnet-ef --version "${DOTNET_EF_VERSION}" --tool-path /opt/dotnet-tools; \
    rm -rf /tmp/nuget-packages; \
    chmod -R a+rX /opt/dotnet-tools

# Serena's C# support downloads the Roslyn language server on first use. Provision the exact
# package the installed Serena expects, read-only in the image; the launcher links it into
# SERENA_HOME on every start, so C# semantics work offline and in a fresh home volume.
COPY tools/serena-roslyn.mjs /tmp/serena-roslyn.mjs
RUN set -eux; \
    node /tmp/serena-roslyn.mjs \
      /opt/uv/tools/serena-agent/lib/python3.12/site-packages/solidlsp/language_servers/csharp_language_server.py \
      /opt/serena-runtime/ls; \
    rm /tmp/serena-roslyn.mjs; \
    chmod -R a+rX,go-w /opt/serena-runtime/ls

# The HTTPS development certificate is trusted per home volume at startup
# (dotnet dev-certs https --trust): /home/dev is a volume that hides build-time
# content, and a baked certificate would publish its private key with the image.
COPY --chmod=0755 trust-dev-cert.sh /usr/local/lib/agent-runtime/startup.d/
COPY tools/verify-artifacts.mjs tools/verify-dev-cert.mjs /usr/local/lib/agent-runtime/
RUN node /usr/local/lib/agent-runtime/verify-artifacts.mjs

FROM stack-${STACK}

# The harness CLIs, one layer each with its own lockfile and prefix, largest first, so a bump of one
# rebuilds only its own layer and those above it. Each binary stays reachable under
# /opt/agent-tools/node_modules/.bin.
ARG HARNESS_ROOT=/opt/agent-tools/harness
COPY tools/harness/codex/package.json tools/harness/codex/package-lock.json ${HARNESS_ROOT}/codex/
RUN set -eux; \
    npm ci --prefix "${HARNESS_ROOT}/codex" --omit=dev --no-audit --no-fund; \
    ln -s "${HARNESS_ROOT}/codex/node_modules/.bin/codex" /opt/agent-tools/node_modules/.bin/codex; \
    npm cache clean --force

COPY tools/harness/claude/package.json tools/harness/claude/package-lock.json ${HARNESS_ROOT}/claude/
RUN set -eux; \
    npm ci --prefix "${HARNESS_ROOT}/claude" --omit=dev --no-audit --no-fund; \
    ln -s "${HARNESS_ROOT}/claude/node_modules/.bin/claude" /opt/agent-tools/node_modules/.bin/claude; \
    npm cache clean --force

# OpenCode's postinstall links the binary it selected into @opencode/cli/bin; its platform
# packages (all four linux-x64 variants, about 1 GB) are unused after that.
COPY tools/harness/opencode/package.json tools/harness/opencode/package-lock.json ${HARNESS_ROOT}/opencode/
RUN set -eux; \
    npm ci --prefix "${HARNESS_ROOT}/opencode" --omit=dev --no-audit --no-fund; \
    rm -rf "${HARNESS_ROOT}/opencode/node_modules/@opencode/cli-linux-"*; \
    ln -s "${HARNESS_ROOT}/opencode/node_modules/.bin/opencode" /opt/agent-tools/node_modules/.bin/opencode; \
    npm cache clean --force

COPY tools/image-inventory.json /opt/agent-tools/inventory.json
COPY --chmod=0755 configure-agents.sh entrypoint.sh agent-wrapper.sh verify-agent-config.sh verify-tools.sh /usr/local/bin/
COPY launch-agent.mjs validate-workspace.mjs workspace-mounts.mjs check-host-artifacts.mjs docker-proxy-config.mjs tools/verify-browser.mjs tools/verify-mcp.mjs tools/verify-semantic.mjs tools/verify-versions.mjs /usr/local/lib/agent-runtime/
RUN set -eux; \
    ln -s /usr/local/bin/agent-wrapper.sh /usr/local/bin/claude; \
    ln -s /usr/local/bin/agent-wrapper.sh /usr/local/bin/codex; \
    ln -s /usr/local/bin/agent-wrapper.sh /usr/local/bin/opencode; \
    chown -R "${APP_USER}:${APP_USER}" "${APP_HOME}"; \
    mcp-server-azuredevops --version; \
    node /usr/local/lib/agent-runtime/verify-versions.mjs "${IMAGE_VARIANT:-base}"

WORKDIR /workspace
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
CMD ["bash"]
