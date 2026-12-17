"""Offline check that Harbor can drive each E2E agent as the target of its ACP bridge.

Reads a JSON list of {"harness", "agent", "model", "kwargs"} on stdin and creates each agent the way a Harbor trial does
(AgentFactory preflight and construction from the import path, then BaseBridge.create for the 'acp' bridge), without a
container or a model call. Prints {"<harness>": "ok" | "<error>"} as JSON. Run with Harbor's Python and PYTHONPATH=e2e
(e2e/lib/agents.test.mjs does).
"""

import asyncio
import json
import sys
import tempfile
from pathlib import Path

from harbor.agents.factory import AgentFactory
from harbor.bridges.base import BaseBridge
from harbor.models.bridge import BridgeConfig, BridgeKind
from harbor.models.trial.config import AgentConfig


async def check(entry: dict) -> str:
    config = AgentConfig(name=entry["agent"], model_name=entry["model"], kwargs=entry["kwargs"])
    AgentFactory.run_preflight(config)
    with tempfile.TemporaryDirectory() as logs:
        agent = AgentFactory.create_agent_from_config(config, logs_dir=Path(logs))
        await BaseBridge.create(BridgeConfig(kind=BridgeKind.ACP), agent)
        if not agent.acp_command():
            raise ValueError("empty acp_command")
    return "ok"


async def main() -> None:
    results = {}
    for entry in json.load(sys.stdin):
        try:
            results[entry["harness"]] = await check(entry)
        except Exception as exc:  # reported per harness
            results[entry["harness"]] = f"{type(exc).__name__}: {exc}"
    print(json.dumps(results))


asyncio.run(main())
