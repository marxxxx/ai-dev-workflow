# check=skip=InvalidDefaultArgInFrom
# adw e2e: the project's dev image plus the pinned ACP tooling that drives the agent under test.
# Built by e2e/local/image.mjs; package.json and the lockfile derive from docker/tools/inventory.json.
# Always passed by image.mjs, hence the check skipped above.
ARG BASE_IMAGE
FROM ${BASE_IMAGE}
# Root for the build and at run time: a plain docker run's entrypoint needs it for the uid remap and the toolstack
# entrypoint; devcontainer up takes remoteUser from the image metadata.
USER root
COPY package.json package-lock.json /opt/adw-e2e/
RUN npm ci --prefix /opt/adw-e2e --omit=dev --no-audit --no-fund \
    && ln -sf /opt/adw-e2e/node_modules/.bin/acpx /opt/adw-e2e/node_modules/.bin/claude-agent-acp \
       /opt/adw-e2e/node_modules/.bin/codex-acp /usr/local/bin/
# The fake gh, tea and az (pr-cli.mjs): opening a pull request is recorded, never sent to the real host; ahead of any
# real one on PATH (/usr/local/bin before /usr/bin).
COPY pr-cli.mjs /opt/adw-e2e/
RUN for t in gh tea az; do \
      printf '#!/bin/sh\nexec node /opt/adw-e2e/pr-cli.mjs %s "$@"\n' "$t" > "/usr/local/bin/$t" && chmod 755 "/usr/local/bin/$t"; \
    done
# A plain docker run (the preflight) uses this entrypoint. devcontainer up sets its own in image mode; in compose mode it
# keeps this one as the command, which then steps aside (ADW_E2E_DEVCONTAINER_UP, set by the compose override).
COPY --chmod=0755 adw-e2e-entrypoint.sh /usr/local/bin/
ENTRYPOINT ["/usr/local/bin/adw-e2e-entrypoint.sh"]
