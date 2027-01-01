# WinCC OA OALint for Visual Studio Code

<div align="center">

![Version](https://img.shields.io/github/v/release/winccoa-tools-pack/vscode-winccoa-oalint?label=version)
![License](https://img.shields.io/github/license/winccoa-tools-pack/vscode-winccoa-oalint)
![VS Code](https://img.shields.io/badge/VS%20Code-1.109.2-007ACC.svg)
[![Coverage](https://codecov.io/gh/winccoa-tools-pack/vscode-winccoa-oalint/graph/badge.svg)](https://codecov.io/gh/winccoa-tools-pack/vscode-winccoa-oalint)
[![Quality gate](https://github.com/winccoa-tools-pack/vscode-winccoa-oalint/actions/workflows/ci-cd.yml/badge.svg)](https://github.com/winccoa-tools-pack/vscode-winccoa-oalint/actions/workflows/ci-cd.yml)
[![Released](https://github.com/winccoa-tools-pack/vscode-winccoa-oalint/actions/workflows/release.yml/badge.svg)](https://github.com/winccoa-tools-pack/vscode-winccoa-oalint/actions/workflows/release.yml)

</div>

VS Code integration for the public **OALint** CLI. It runs checks, maps normalized SARIF findings into the Problems view, and provides a findings tree, CodeLens, and hover navigation.

## Install and use

Install the extension from the VS Code Marketplace or build it locally:

```bash
npm install
npm run compile
```

Press **F5** to open an **Extension Development Host** for local testing.

This version requires an OALint release that supports `--project-path`.
The currently published stable OALint 0.1.1 does not support this option.

## AI Skills (APM)

This repository ships an [`apm.yml`](apm.yml) that pulls in org-wide and extension-specific AI skills.  
After cloning, run once:

```bash
apm install
```

This deploys the skills into `.github/skills/` (gitignored) so your AI tools pick them up automatically. Re-run after `git pull` when `apm.lock.yaml` changes.

> Full install instructions, available skills, and examples:  
> [winccoa-tools-pack/apm-org](https://github.com/winccoa-tools-pack/apm-org)

## OALint configuration

Create `oalint.project.json` in the WinCC OA project root:

```json
{
  "projectPath": ".",
  "sourcePaths": ["UiFiles", "SubProjects", "AddOns"]
}
```

The extension resolves `projectPath` and `sourcePaths` relative to the
configuration file's directory. When Explorer targets are selected, one file
or directory is passed as the OALint `--project-path` target. Multiple targets
are handled separately instead of being combined into a Subproject scan. Each
check determines how it interprets the supplied path; the directory check
treats it as a project root.

The public OALint config file and custom/private adapters can be configured with `winccoaOalint.configPath`.

### Run checks

- Use the dedicated command for each built-in OALint check.
- Use **WinCC OA OALint: Run check by ID** for custom/private or newly added checks.
- Use **WinCC OA OALint: Clear all Problems** to remove only OALint diagnostics.
- Right-click a file or folder in Explorer and choose an OALint command. The selected path is passed as the OALint `--project-path` target.

Finding entries include:

- stable Rule ID;
- source file or directory navigation;
- repair hints;
- a link to the owning Rule help in OALint documentation.

## Development scripts

These scripts exist in this template:

- Build: `npm run compile`
- Watch: `npm run watch`
- Lint: `npm run lint` and `npm run lint:md`
- Format check: `npm run format:check`
- Unit tests: `npm run test:unit`
- Integration tests (WinCC OA container): `npm run ci:integration`

## Branching model (GitFlow)

- `develop` is the default branch (day-to-day work)
- `main` is the stable branch (releases)
- `feature/*` / `bugfix/*` target `develop`
- `release/vX.Y.Z` and `hotfix/vX.Y.Z` target `main`

Automation overview:

- PR validation: `.github/workflows/gitflow-validation.yml`
- Upmerge `main` → `develop` via PR: `.github/workflows/gitflow.yml`
- Create release/hotfix branches + PR: `.github/workflows/create-release-branch.yml`
  - Important: this workflow does **not** update `CHANGELOG.md`.

More details:

- `docs/automation/GITFLOW_WORKFLOW.md`

## CI and integration tests

- CI pipeline: `.github/workflows/ci-cd.yml`
- WinCC OA integration tests: `.github/workflows/integration-winccoa.yml`

More details:

- `docs/automation/CI-INTEGRATION.md`

## Pre-release and release pipeline

This template uses a **tested-artifact flow**:

1. A prerelease workflow builds/tests and uploads a VSIX to a GitHub **pre-release**.
2. The stable release workflow requires that prerelease artifact and republishes that tested VSIX.

Workflows:

- `.github/workflows/pre-release.yml` (alpha prerelease on PRs to `main`)
- `.github/workflows/release.yml` + `.github/workflows/release-reusable.yml` (stable release from `main`)

Marketplace publishing:

- Optional secret: `VSCE_PAT` (if set, the release workflow publishes to the VS Code Marketplace).

## Repository maintenance

- Maintain the vision document: `docs/dev/VISION.md`.
- Update placeholders in `package.json` (name, publisher, repo URLs, command IDs).
- Decide on your default branch strategy (this template assumes `develop` is default).
- Configure secrets (as needed):
  - `VSCE_PAT` (optional) to publish to VS Code Marketplace during stable release.
  - `REPO_ADMIN_TOKEN` (recommended) to let `.github/workflows/apply-settings-and-rulesets.yml` apply `.github/repository.settings.yml` and `.github/rulesets/*`.
  - `DOCKER_USER` + `DOCKER_PASSWORD` (optional) only if your WinCC OA image is private on Docker Hub.
- Run Actions once to verify everything:
  - `CI/CD Pipeline`
  - `PR Labels` (open a PR to see labels apply)
  - `Git Flow Validation` (open a PR to see validation)
  - `Integration Tests - WinCC OA` (optional; requires a working image)

## Repo settings + rulesets automation

This template can apply repository settings + rulesets from YAML:

- Source of truth:
  - `.github/repository.settings.yml`
  - `.github/rulesets/*.yml`
  - `.github/actions/event-policies/*.json` for scoped Actions event policies
- Workflow:
  - `.github/workflows/apply-settings-and-rulesets.yml`

To apply settings/rulesets, provide an admin-capable token:

- Secret: `REPO_ADMIN_TOKEN`
  - Classic PAT: scope `repo` (and authorize SSO if required)
  - Fine-grained PAT: repository access + **Administration: Read and write**

  Use the workflow's `dry-run` mode to validate and print event policies before
  applying them. The PR activity exception applies only to its workflow in public
  repositories; actor policies remain separate.

---

## 🛠️ Requirements

- **VS Code:** 1.107.1 or higher
- **WinCC OA:** 3.19+ installed on your system

---

## License

MIT License. See <https://github.com/winccoa-tools-pack/.github/blob/main/LICENSE>.

---

## ⚠️ Disclaimer

**WinCC OA** and **Siemens** are trademarks of Siemens AG. This project is not affiliated with, endorsed by, or sponsored by Siemens AG. This is a community-driven open source project created to enhance the development experience for WinCC OA developers.

---

## Quick Links

• [📦 VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=mPokornyETM.wincc-oa-tools-pack)

---

<center>Made with ❤️ for and by the WinCC OA community</center>
