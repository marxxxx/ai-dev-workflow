# E2E task image: the workflow image plus E2E-only tooling. The product image stays unchanged.
FROM ai-dev-workflow-dotnet:latest
# Harbor npm-installs its ACP bridge/adapters as the agent user at runtime: preinstall the
# versions Harbor 0.24.0 pins and let the agent user own the global prefix.
RUN npm install -g acpx@0.11.2 @zed-industries/claude-code-acp@0.16.2 @agentclientprotocol/codex-acp@1.12.0 \
    && chown -R 1000:1000 /usr/local/lib/node_modules /usr/local/bin \
    && mkdir -p /workspace /opt/e2e && chown 1000:1000 /workspace
COPY --chown=1000:1000 seed/repo /workspace
# Every checkout builds into its own bin/ and obj/ (git-ignored): the agent may build /workspace and
# worktrees, and the verifier a clone of the PR head, in this one container. The base image's shared
# ArtifactsPath is keyed by project name only, so parallel builds of two checkouts would collide.
ENV ArtifactsPath=
# Warm NuGet cache: restore the seed as the agent user, so the agent's builds, its own tests and the
# verifier need no package download. Packages land in NUGET_PACKAGES, which the dotnet-stack Feature
# sets to /var/cache/adw/dotnet/nuget/packages. The restore runs in a throwaway copy, so /workspace
# ships without obj/ (adw-configure warns about in-tree build output it finds at start).
USER 1000:1000
RUN d="$(mktemp -d)" && cp -r /workspace/. "$d" && cd "$d" && HOME=/home/dev dotnet restore DemoTodo.slnx \
    && cd / && rm -rf "$d"
USER root
COPY seed/issue.md /opt/e2e/issue.md
COPY seed/seed.sh /usr/local/share/adw/startup.d/50-e2e-seed
COPY adw-e2e-entrypoint.sh /usr/local/bin/
RUN chmod 0755 /usr/local/share/adw/startup.d/50-e2e-seed /usr/local/bin/adw-e2e-entrypoint.sh
ENTRYPOINT ["/usr/local/bin/adw-e2e-entrypoint.sh"]
WORKDIR /workspace
HEALTHCHECK --interval=3s --timeout=3s --retries=100 CMD test -f /tmp/e2e-ready
