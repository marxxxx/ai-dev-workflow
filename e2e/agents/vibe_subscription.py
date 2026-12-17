"""Harbor's Vibe agent as ACP target (vibe-acp), with the Mistral API key of the host's OpenCode login.

Harbor's Vibe has no ACP mode (it runs `vibe -p`) and would uv-install Vibe into ~/.local; this subclass adds the ACP
mixin and keeps the image's Vibe (/opt/agent-tools, installed by the mistral-vibe Feature).

- VIBE_HOME lies under the synced agent logs dir, so Vibe's session store comes back with the trial.
- The key (MISTRAL_API_KEY, staged by run.mjs from the OpenCode export) goes into $VIBE_HOME/.env, 0600; acp_teardown
  removes it, and run.mjs removes a leftover one with the results' credential scrub.
- adw-configure --register-only registers the MCP servers, the superpowers plugin and the workspace trust into that
  VIBE_HOME exactly as at the container start.
- The model comes from VIBE_ACTIVE_MODEL: ACP's set_config_option would persist it into config.toml. The Mistral
  account's connectors (mail, chat, …) and telemetry are off.
"""

import os
import shlex
import tempfile
from pathlib import Path
from typing import override

from harbor.agents.capabilities import AgentCapabilities
from harbor.agents.installed.vibe import Vibe
from harbor.agents.protocols import ACPAgentMixin
from harbor.environments.base import BaseEnvironment
from harbor.models.bridge import BridgeKind

IMAGE_BINARY = "/opt/agent-tools/node_modules/.bin/vibe"
IMAGE_HARNESS = "/opt/agent-tools/harness/vibe/"


class VibeSubscription(Vibe, ACPAgentMixin):
    # Harbor creates a trial's bridge only for a target that declares it (BaseBridge.create); Harbor's Vibe declares none.
    capabilities = AgentCapabilities.model_validate(
        {**Vibe.capabilities.model_dump(), "bridges": frozenset({BridgeKind.ACP})}
    )

    @property
    def _acp_vibe_home(self) -> str:
        return (self.environment_logs_dir / "vibe-home").as_posix()

    async def _resolves_into_image(self, environment: BaseEnvironment, command: str) -> str:
        result = await environment.exec(command=f'readlink -f "$(command -v {command})"')
        return (result.stdout or "").strip()

    @override
    async def install(self, environment: BaseEnvironment) -> None:
        version = await environment.exec(command=f"{IMAGE_BINARY} --version")
        target = await self._resolves_into_image(environment, IMAGE_BINARY)
        if version.return_code != 0 or not target.startswith(IMAGE_HARNESS):
            raise RuntimeError(f"the image has no Vibe of the mistral-vibe Feature at {IMAGE_BINARY}: rebuild the image")
        found = self.parse_version(version.stdout or "")
        if self._version is not None and found != self._version:
            raise RuntimeError(f"the image has Vibe {found}, the run requests {self._version}: rebuild the image")
        self.logger.debug("Vibe is already available at the requested version")

    @override
    async def acp_install(self, environment: BaseEnvironment) -> None:
        if not self.model_name:
            raise ValueError("Model name is required")
        # acp_command starts a bare `vibe-acp` from the agent's PATH: check the binary that will actually run.
        if not (target := await self._resolves_into_image(environment, "vibe-acp")).startswith(IMAGE_HARNESS):
            raise RuntimeError(f"vibe-acp on the agent's PATH resolves to {target!r}, not into {IMAGE_HARNESS}")
        key = os.environ.get("MISTRAL_API_KEY", "").strip()
        if not key:
            raise ValueError("MISTRAL_API_KEY is not set (the mistral login of the OpenCode credentials export)")
        home = shlex.quote(self._acp_vibe_home)
        await self.exec_as_agent(environment, command=f"mkdir -p {home} && chmod 700 {home}")
        env_file = f"{self._acp_vibe_home}/.env"
        with tempfile.NamedTemporaryFile("w", delete=False) as tmp:
            tmp.write(f"MISTRAL_API_KEY={key}\n")
        try:
            os.chmod(tmp.name, 0o600)
            await environment.upload_file(Path(tmp.name), env_file)
        finally:
            os.unlink(tmp.name)
        await self.exec_as_root(environment, command=f"chown dev:dev {shlex.quote(env_file)} && chmod 600 {shlex.quote(env_file)}")
        # A failure (non-zero exit) fails the install.
        await self.exec_as_agent(
            environment, command=f"VIBE_HOME={home} ADW_WORKSPACE=/workspace adw-configure --register-only"
        )

    @override
    def acp_command(self) -> list[str]:
        return [
            "env",
            f"VIBE_HOME={self._acp_vibe_home}",
            f"VIBE_ACTIVE_MODEL={self._model_id}",
            "VIBE_ENABLE_CONNECTORS=false",
            "VIBE_ENABLE_TELEMETRY=false",
            "vibe-acp",
        ]

    @override
    async def acp_teardown(self, environment: BaseEnvironment) -> None:
        await environment.exec(command=f"rm -f {shlex.quote(self._acp_vibe_home + '/.env')}", user="root")
