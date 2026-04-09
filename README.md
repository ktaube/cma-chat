# claude-managed-agent-cf

Run the [`last30days`](https://github.com/mvanhorn/last30days-skill) research skill inside a [Claude Managed Agent](https://platform.claude.com/docs/en/managed-agents/quickstart) using Bun + the Anthropic TypeScript SDK.

The flow: clone the upstream skill → upload it as a custom skill to your org → create an agent that references it → run a topic through it.

## Setup

```bash
bun install
export ANTHROPIC_API_KEY=sk-ant-...   # or put it in .env (Bun auto-loads)
```

## Run

Three steps. The first two are one-time — the cloned repo and the uploaded skill are reusable.

```bash
bun run fetch-skill    # git clone mvanhorn/last30days-skill into vendor/
bun run upload-skill   # upload a pruned file set, write .skill-cache.json
bun run index.ts "claude managed agents with custom environment"
```

Subsequent runs only need the third command. Pass any topic as the argument; defaults to `"claude managed agents with custom environment"`.

To refresh the upstream skill later:

```bash
bun run fetch-skill --refresh
bun run upload-skill   # creates a new skill id — overwrite .skill-cache.json
```

## How it works

Managed Agents has four reusable pieces:

| Piece           | What it is                                              |
| --------------- | ------------------------------------------------------- |
| **Skill**       | filesystem-based, reusable domain expertise (SKILL.md + scripts) |
| **Agent**       | model + system prompt + tools + skills (versioned)     |
| **Environment** | container template (networking, packages)             |
| **Session**     | a running agent instance inside an environment        |

- `scripts/fetch-skill.ts` — `git clone --depth 1` the upstream repo into `vendor/last30days-skill`.
- `scripts/upload-skill.ts` — walk the repo, prune docs/assets/tests/fixtures/etc., upload the remainder (SKILL.md + `scripts/**` + `pyproject.toml` + `uv.lock` + small config dirs) via `beta.skills.create`. Persists `{skill_id, latest_version}` to `.skill-cache.json`.
- `index.ts` — read `skill_id`, `beta.agents.create` with `agent_toolset_20260401` + `skills: [{type: "custom", skill_id, version: "latest"}]`, create a cloud environment with unrestricted networking, open a session, stream the agent's output.
- `scripts/hello.ts` — the original "write a file and read it back" demo, preserved.

### Free-sources mode

No API keys are configured. Only the zero-config sources will run: **Reddit, Hacker News, Polymarket, GitHub**. X/YouTube/TikTok/Instagram/etc. require keys and will be skipped. The agent's system prompt tells it to proceed with free sources and not prompt for a setup wizard.

To wire up paid sources later, add a preflight step that writes `~/.config/last30days/.env` inside the container before the skill runs.

### Preflight: Python + uv

The skill needs Python 3.12+ and `uv`. The agent system prompt tells the agent to check for both and install `uv` via the official installer (`curl -LsSf https://astral.sh/uv/install.sh | sh`) if missing. `uv python install 3.12` provides a suitable Python when the base container lacks one.

## Files

- `index.ts` — the last30days runner
- `scripts/fetch-skill.ts` — clone upstream
- `scripts/upload-skill.ts` — upload to `beta.skills`
- `scripts/hello.ts` — original hello-world demo
- `.skill-cache.json` — persisted skill id (gitignored)
- `vendor/last30days-skill/` — cloned upstream (gitignored)

## Docs

- Managed Agents quickstart: https://platform.claude.com/docs/en/managed-agents/quickstart
- Skills in Managed Agents: https://platform.claude.com/docs/en/managed-agents/skills
- last30days skill: https://github.com/mvanhorn/last30days-skill
