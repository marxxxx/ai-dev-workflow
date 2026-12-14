# playwright

Installs the pinned `@playwright/mcp` (`playwright-mcp` on `PATH`) and the Chromium revision of its Playwright into
`/opt/ms-playwright` (`PLAYWRIGHT_BROWSERS_PATH`), with the system libraries through `playwright install-deps`.
It writes the MCP marker `features.d/playwright.json`. Needs a Debian or Ubuntu base image and Node 24 or newer.
