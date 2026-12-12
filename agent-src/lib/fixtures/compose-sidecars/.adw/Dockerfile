# Synthetic fixture: a project image on top of the adw image, with one extra pinned tool.
ARG BASE_IMAGE=marxx/ai-dev-workflow:node-latest
FROM ${BASE_IMAGE}
ARG PLAYWRIGHT_VERSION
USER root
RUN npm install -g "playwright@${PLAYWRIGHT_VERSION}" && npx playwright install-deps chromium
