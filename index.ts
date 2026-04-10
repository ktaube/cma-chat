// Run the last30days skill inside a Claude Managed Agent.
//
// Usage:
//   bun run index.ts "<topic>"          — run with cached agent+env (creates if missing)
//   bun run index.ts --reset "<topic>"  — archive cached agent+env, recreate, then run
//
// Prereqs: `bun run fetch-skill` then `bun run upload-skill` (populates .cache.json).

import Anthropic from "@anthropic-ai/sdk";
import {
  loadCache,
  getOrCreateAgent,
  getOrCreateEnvironment,
  resetCache,
  type AgentConfig,
  type EnvironmentConfig,
} from "./scripts/lib/cache.ts";

const args = process.argv.slice(2);
const resetFlag = args.includes("--reset");
const topic =
  args.filter((a) => a !== "--reset").join(" ").trim() ||
  "claude managed agents with custom environment";

const client = new Anthropic();

if (resetFlag) {
  console.log("--reset: archiving cached agent + environment");
  await resetCache(client);
}

const cache = loadCache();
if (!cache.skill) {
  console.error("error: no skill in .cache.json. run `bun run upload-skill` first.");
  process.exit(1);
}
const skill_id = cache.skill.skill_id;

// ---- Agent config ----
// uv is pre-installed into the environment template (see env config below),
// so the system prompt only needs to tell the agent to use it.
const agentConfig: AgentConfig = {
  name: "last30days Runner",
  model: "claude-sonnet-4-6",
  system: [
    "You run the `last30days` skill to research topics across public social sources.",
    "",
    "Python setup:",
    "  `uv` is pre-installed. The skill needs Python 3.12+.",
    "  If `python3 --version` is below 3.12, run `uv python install 3.12` and then",
    "  invoke the skill's scripts with `uv run --python 3.12 python <script>`.",
    "",
    "Free-sources mode: no API keys are configured in this environment.",
    "Only the zero-config sources will work: Reddit, Hacker News, Polymarket, GitHub.",
    "If the skill prompts for keys or a setup wizard, decline and proceed with free sources only.",
    "",
    "When the user gives you a topic, invoke the last30days skill on it and return the synthesized report.",
  ].join("\n"),
  tools: [{ type: "agent_toolset_20260401" }],
  skills: [{ type: "custom", skill_id, version: "latest" }],
};

// ---- Environment config ----
// Pre-install `uv` via pip so it's cached into the container template.
// Per docs: "Packages are installed by their respective package managers and
// cached across sessions that share the same environment."
const environmentConfig: EnvironmentConfig = {
  type: "cloud",
  packages: { pip: ["uv"] },
  networking: { type: "unrestricted" },
};

// ---- Get or create (hashed) ----
const agent = await getOrCreateAgent(client, agentConfig);
console.log(`agent:       ${agent.id} (v${agent.version}) ${agent.reused ? "[cached]" : "[fresh]"}`);

const environment = await getOrCreateEnvironment(client, "last30days-env", environmentConfig);
console.log(
  `environment: ${environment.id} (${environment.name}) ${environment.reused ? "[cached]" : "[fresh]"}`,
);

// ---- Session (always fresh) ----
console.log(`topic:       ${topic}\n`);

const session = await client.beta.sessions.create({
  agent: agent.id,
  environment_id: environment.id,
  title: `last30days: ${topic}`,
});
console.log(`session:     ${session.id}\n`);

// ---- Signal handling: three-stage cancel ----
// 1st SIGINT/SIGTERM: send `user.interrupt` — agent winds down its current turn.
// 2nd SIGINT/SIGTERM: try `beta.sessions.delete`. The server refuses with 400 while
//   the session is still running, so on failure we set `deleteOnIdle` and the stream
//   loop deletes as soon as `session.status_idle` fires (usually 1–5s later).
// 3rd SIGINT/SIGTERM: abandon — exit the local process. The platform TTL will reap
//   the orphan session eventually, but the user gets out immediately.
let interruptSent = false;
let deleteOnIdle = false;
let abandoning = false;

const signalHandler = async (signal: NodeJS.Signals): Promise<void> => {
  if (abandoning) return;

  if (!interruptSent) {
    interruptSent = true;
    console.error(
      `\n\n[${signal}] interrupting session — press Ctrl-C again to delete, or wait for graceful stop`,
    );
    try {
      await client.beta.sessions.events.send(session.id, {
        events: [{ type: "user.interrupt" }],
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`failed to send interrupt: ${msg} — exiting`);
      process.exit(130);
    }
    return;
  }

  if (!deleteOnIdle) {
    console.error(`\n\n[${signal}] attempting to delete session ${session.id}`);
    try {
      await client.beta.sessions.delete(session.id);
      console.error("session deleted");
      process.exit(130);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // Most common: "Cannot delete session while it is running" (400)
      deleteOnIdle = true;
      console.error(
        `delete rejected (${msg}) — will retry when session goes idle. Press Ctrl-C again to bail.`,
      );
      // Nudge with another interrupt in case the first one was mid-flight.
      try {
        await client.beta.sessions.events.send(session.id, {
          events: [{ type: "user.interrupt" }],
        });
      } catch {
        /* best effort */
      }
    }
    return;
  }

  abandoning = true;
  console.error(
    `\n\n[${signal}] abandoning session — local exit. Server will reap ${session.id} on its own.`,
  );
  process.exit(130);
};

const onSigint = (): void => {
  void signalHandler("SIGINT");
};
const onSigterm = (): void => {
  void signalHandler("SIGTERM");
};
process.on("SIGINT", onSigint);
process.on("SIGTERM", onSigterm);

try {
  // Open stream before sending.
  const stream = await client.beta.sessions.events.stream(session.id);

  await client.beta.sessions.events.send(session.id, {
    events: [
      {
        type: "user.message",
        content: [
          {
            type: "text",
            text: `Research this topic using the last30days skill: ${topic}`,
          },
        ],
      },
    ],
  });

  for await (const event of stream) {
    if (event.type === "agent.message") {
      for (const block of event.content) {
        if (block.type === "text") process.stdout.write(block.text);
      }
    } else if (event.type === "agent.tool_use") {
      console.log(`\n[tool: ${event.name}]`);
    } else if (event.type === "session.status_idle") {
      if (deleteOnIdle) {
        console.error("\n\nsession is idle — deleting...");
        try {
          await client.beta.sessions.delete(session.id);
          console.error("session deleted");
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          console.error(`delete failed: ${msg}`);
        }
      } else {
        console.log(interruptSent ? "\n\nInterrupted." : "\n\nDone.");
      }
      break;
    } else if (event.type === "session.status_terminated" || event.type === "session.deleted") {
      console.log(`\n\nSession ${event.type === "session.deleted" ? "deleted" : "terminated"}.`);
      break;
    }
  }
} finally {
  process.off("SIGINT", onSigint);
  process.off("SIGTERM", onSigterm);
}

if (interruptSent) process.exit(130);
