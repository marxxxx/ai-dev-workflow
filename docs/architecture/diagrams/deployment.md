# Deployment

```mermaid
flowchart LR
  %% source: .github/workflows/
  subgraph gh["GitHub<br/>[Deployment node: marxxxx/ai-dev-workflow]"]
    %% source: AGENTS.md
    repo[("Repository")]
    %% source: .github/workflows/ci.yml
    ci["ci.yml: tests, image build, scan"]
    %% source: .github/workflows/features.yml
    feat["features.yml: test, scan, publish, attest"]
    %% source: .github/workflows/release.yml
    rel["release.yml: check, test, publish"]
    %% source: .github/workflows/image-scan.yml
    scan["image-scan.yml: nightly rescan"]
  end

  %% source: .github/workflows/release.yml
  npm[["npm<br/>@strobl_dev/adw<br/>[External system]"]]
  %% source: .github/workflows/features.yml
  ghcr[["GHCR<br/>base image, Features<br/>[External system]"]]

  %% source: docs/dev-container.md
  subgraph pc["Developer's machine<br/>[Deployment node: Docker, Node 24 or later]"]
    %% source: agent-src/generate.mjs
    cli["adw command<br/>[Container: Node CLI]"]
    %% source: agent-src/container/launch.mjs
    launcher["Launcher<br/>[Container: Node script]"]
    %% source: docs/dev-container.md
    proj[("Project repository")]
    %% source: agent-src/lib/container.mjs
    devc["Dev container<br/>[Container: Docker container]"]
    %% source: agent-src/lib/container.mjs
    vols[("Named volumes<br/>workspace, logins, caches")]
  end

  %% source: .github/workflows/ci.yml
  repo -- "push, pull request" --> ci
  %% source: .github/workflows/features.yml
  repo -- "push" --> feat
  %% source: .github/workflows/release.yml
  repo -- "tag v*" --> rel
  %% source: .github/workflows/features.yml
  feat -- "push" --> ghcr
  %% source: .github/workflows/release.yml
  rel -- "checks that the Features are published" --> ghcr
  %% source: .github/workflows/release.yml
  rel -- "npm publish" --> npm
  %% source: .github/workflows/image-scan.yml
  scan -- "pulls and scans" --> ghcr
  %% source: .github/workflows/image-scan.yml
  scan -- "core-refresh PR" --> repo
  %% source: README.md
  npm -- "npx" --> cli
  %% source: agent-src/config/features.json
  ghcr -- "image build" --> devc
  %% source: agent-src/lib/pipeline.mjs
  cli -- "generated files" --> proj
  %% source: agent-src/container/launch.mjs
  launcher -- "starts" --> devc
  %% source: agent-src/lib/container.mjs
  proj -- "host .git, read-only" --> devc
  %% source: agent-src/lib/container.mjs
  devc -- "git push host, through .adw/outbox" --> proj
  %% source: agent-src/lib/container.mjs
  devc --- vols
```
