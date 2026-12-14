"""Harbor's OpenCode agent using the host's OpenCode login (OAuth or API key) as ACP target.

- Imports only the model provider's entries from OPENCODE_CREDENTIALS_PATH (an `opencode auth export` file)
  into the target's XDG data dir.
- Passes the model via an OPENCODE_CONFIG file instead of Harbor's OPENCODE_CONFIG_CONTENT.
- Keeps the image's OpenCode (/opt/agent-tools, configured by adw-configure with the MCP servers and the
  superpowers plugin). Harbor's OpenCode, unlike its Claude Code and Codex, always npm-installs opencode
  under nvm, so the agent would run without them (#63).
- Runs adw-configure --register-only after Harbor's acp_install, which rewrites ~/.config/opencode/opencode.json.
"""

import json
import os
import re
import tempfile
from pathlib import Path
from typing import override

from harbor.agents.installed.opencode import OpenCode
from harbor.environments.base import BaseEnvironment

CONFIG_PATH = "/home/dev/.e2e-opencode.json"
CREDENTIALS_PATH = "/home/dev/.e2e-opencode-credentials.json"
IMAGE_BINARY = "/opt/agent-tools/node_modules/.bin/opencode"
IMAGE_HARNESS = "/opt/agent-tools/harness/opencode/"


class OpenCodeSubscription(OpenCode):
    async def _upload_json(self, environment: BaseEnvironment, data: dict | list, target: str) -> None:
        with tempfile.NamedTemporaryFile("w", delete=False, suffix=".json") as tmp:
            json.dump(data, tmp)
        try:
            await environment.upload_file(Path(tmp.name), target)
        finally:
            os.unlink(tmp.name)
        await self.exec_as_root(environment, command=f"chown dev:dev {target} && chmod 600 {target}")

    @override
    def parse_version(self, stdout: str) -> str:
        # OpenCode 2 prints "opencode v2.2.3".
        match = re.search(r"\d+\.\d+\.\d+\S*", stdout)
        return match.group(0) if match else stdout.strip()

    async def _image_binary_target(self, environment: BaseEnvironment) -> str:
        result = await environment.exec(command=f"readlink -f {IMAGE_BINARY}")
        return (result.stdout or "").strip()

    @override
    async def install(self, environment: BaseEnvironment) -> None:
        version = await environment.exec(command=f"{IMAGE_BINARY} --version")
        if version.return_code == 0 and (await self._image_binary_target(environment)).startswith(IMAGE_HARNESS):
            found = self.parse_version(version.stdout or "")
            # Harbor's install would npm-install opencode-ai, not the image's OpenCode 2.
            if self._version is not None and found != self._version:
                raise RuntimeError(f"the image has OpenCode {found}, the run requests {self._version}: rebuild the image")
            self.logger.debug("OpenCode is already available at the requested version")
            return
        await super().install(environment)

    @override
    async def acp_install(self, environment: BaseEnvironment) -> None:
        await super().acp_install(environment)
        # Harbor's acp_command starts a bare `opencode` from the agent's PATH, and its acp_install has just re-linked
        # /usr/local/bin/opencode to whatever the nvm-sourced PATH finds: check the binary that will actually run.
        result = await self.exec_as_agent(environment, command='readlink -f "$(command -v opencode)"')
        if not (target := (result.stdout or "").strip()).startswith(IMAGE_HARNESS):
            raise RuntimeError(f"opencode on the agent's PATH resolves to {target!r}, not into {IMAGE_HARNESS}")
        provider, model_id = self.model_name.split("/", 1)
        credentials = [c for c in json.loads(Path(os.environ["OPENCODE_CREDENTIALS_PATH"]).read_text())
                       if c["integrationID"] == provider]
        if not credentials:
            raise RuntimeError(f"OPENCODE_CREDENTIALS_PATH has no login for {provider!r}")
        # The same XDG dirs as Harbor's acp_command, so `opencode acp` finds the login.
        xdg = self.environment_logs_dir / "opencode"
        await self._upload_json(environment, credentials, CREDENTIALS_PATH)
        await self.exec_as_agent(environment, command=(
            f"cd /tmp && XDG_DATA_HOME={(xdg / 'xdg-data').as_posix()} XDG_STATE_HOME={(xdg / 'xdg-state').as_posix()} "
            f"{IMAGE_BINARY} --standalone auth import {CREDENTIALS_PATH}; rc=$?; rm -f {CREDENTIALS_PATH}; exit $rc"))
        config = {"model": self.model_name, "providers": {provider: {"models": {model_id: {}}}}}
        await self._upload_json(environment, config, CONFIG_PATH)
        # Harbor's acp_install overwrites ~/.config/opencode/opencode.json (model and provider), dropping the MCP
        # servers and the superpowers plugin adw-configure registered at container start: register them again.
        # A failure (non-zero exit) fails the install.
        await self.exec_as_agent(environment, command="ADW_WORKSPACE=/workspace adw-configure --register-only")

    @override
    def acp_command(self) -> list[str]:
        command = [p for p in super().acp_command() if not p.startswith("OPENCODE_CONFIG_CONTENT=")]
        command.insert(command.index("opencode"), f"OPENCODE_CONFIG={CONFIG_PATH}")
        return command
