# node-stack

Build tools for Node projects: `build-essential`, `g++`, `make`, `python3`, a headless JRE (for Java-based
Node tooling such as the OpenAPI generator), and `pnpm`, `yarn`, `tsc` and `typescript-language-server` at
the versions pinned by the Feature collection, linked into `/opt/agent-tools/node_modules/.bin`
(on `PATH` with the `toolstack` Feature). Sets `IMAGE_VARIANT=node`.

Needs a Debian or Ubuntu base image (apt) with Node 24 or newer; it fails otherwise.
