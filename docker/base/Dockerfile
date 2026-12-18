# syntax=docker/dockerfile:1
# Own base image of the Dev Container Features: Debian + Node + the dev user (uid 1000). The toolstack and
# the harnesses come from the Features, not from this image. Built by docker/build.mjs base; the FROM and
# ARG CORE_REFRESH are derived from tools/inventory.json (node docker/tools/inventory.mjs sync).
FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8

ENV DEBIAN_FRONTEND=noninteractive \
    LANG=C.UTF-8

# The core refresh date rebuilds this layer so apt security updates land.
ARG CORE_REFRESH=2026-12-18
RUN echo "core refresh ${CORE_REFRESH}" \
    && apt-get update \
    && apt-get upgrade -y --no-install-recommends \
    && apt-get install -y --no-install-recommends ca-certificates curl git gnupg gosu libsecret-1-0 openssl python3 ripgrep xz-utils \
    && rm -rf /var/lib/apt/lists/* \
    && userdel node \
    && groupadd --gid 1000 dev \
    && useradd --uid 1000 --gid 1000 --create-home --home-dir /home/dev --shell /bin/bash dev
