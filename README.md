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

### Caching

After the first run, `.cache.json` holds three resource IDs:

| Entry | Created by | Reused until |
| --- | --- | --- |
| `skill` | `upload-skill` | you run `fetch-skill --refresh` + `upload-skill` again |
| `agent` | first `index.ts` run | agent config (system prompt / tools / skills) changes — then `beta.agents.update` bumps the version in place, id stays stable |
| `environment` | first `index.ts` run | environment config (packages / networking) changes — then the old env is archived and a new one is created with a hash-suffixed name |

Config drift is detected by SHA-256 digest of the config. Sessions are always fresh.

To wipe the cached agent + environment and force fresh resources (keeps the skill):

```bash
bun run index.ts --reset "your topic"
```

To refresh the upstream skill later:

```bash
bun run fetch-skill --refresh
bun run upload-skill   # updates the skill entry in .cache.json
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
- `scripts/upload-skill.ts` — walk the repo, prune docs/assets/tests/fixtures/etc., upload the remainder (SKILL.md + `scripts/**` + `pyproject.toml` + `uv.lock` + small config dirs) via `beta.skills.create`. Writes the skill entry to `.cache.json`.
- `scripts/lib/cache.ts` — `.cache.json` helpers: load/save, SHA-256 digest of configs, `getOrCreateAgent`, `getOrCreateEnvironment`, `resetCache`.
- `index.ts` — read the skill id, call `getOrCreateAgent` + `getOrCreateEnvironment` (reuse cached ids unless their config digest changed), create a fresh session, stream the agent's output.
- `scripts/hello.ts` — the original "write a file and read it back" demo, preserved.

### Free-sources mode

No API keys are configured. Only the zero-config sources will run: **Reddit, Hacker News, Polymarket, GitHub**. X/YouTube/TikTok/Instagram/etc. require keys and will be skipped. The agent's system prompt tells it to proceed with free sources and not prompt for a setup wizard.

To wire up paid sources later, add a preflight step that writes `~/.config/last30days/.env` inside the container before the skill runs.

### Preflight: Python + uv

The skill needs Python 3.12+. The environment config pre-installs `uv` via `packages: { pip: ["uv"] }` — per the docs, packages are cached across sessions that share the same environment, so `uv` is already on `PATH` on the first bash call. The system prompt tells the agent to run `uv python install 3.12` and invoke scripts via `uv run --python 3.12 python ...`. The Python 3.12 install still happens per-session (file state isn't shared across sessions), but it's much faster than a `curl | sh` bootstrap.

## Files

- `index.ts` — the last30days runner
- `scripts/fetch-skill.ts` — clone upstream
- `scripts/upload-skill.ts` — upload to `beta.skills`
- `scripts/lib/cache.ts` — cache helpers + digest-based invalidation
- `scripts/hello.ts` — original hello-world demo
- `.cache.json` — persisted `{skill, agent, environment}` (gitignored)
- `vendor/last30days-skill/` — cloned upstream (gitignored)

## Docs

- Managed Agents quickstart: https://platform.claude.com/docs/en/managed-agents/quickstart
- Skills in Managed Agents: https://platform.claude.com/docs/en/managed-agents/skills
- last30days skill: https://github.com/mvanhorn/last30days-skill
