// Run the last30days skill inside a Claude Managed Agent.
// Usage: bun run index.ts "<topic>"
// Prereqs: `bun run fetch-skill` then `bun run upload-skill` (writes .skill-cache.json).

import Anthropic from "@anthropic-ai/sdk";
import { existsSync, readFileSync } from "node:fs";

const CACHE_FILE = ".skill-cache.json";

if (!existsSync(CACHE_FILE)) {
  console.error(`error: ${CACHE_FILE} not found. run \`bun run upload-skill\` first.`);
  process.exit(1);
}
const { skill_id } = JSON.parse(readFileSync(CACHE_FILE, "utf8")) as { skill_id: string };

const topic = process.argv.slice(2).join(" ").trim() || "claude managed agents with custom environment";
console.log(`topic: ${topic}\n`);

const client = new Anthropic();

// 1. Agent: wires the pre-built toolset + the custom last30days skill.
// System prompt nudges the agent to (a) install Python 3.12+ and uv if missing,
// (b) invoke the skill, and (c) use free sources only (no API keys configured).
const agent = await client.beta.agents.create({
  name: "last30days Runner",
  model: "claude-sonnet-4-6",
  system: [
    "You run the `last30days` skill to research topics across public social sources.",
    "",
    "Preflight before invoking the skill:",
    "  1. Check Python: `python3 --version`. The skill needs 3.12+.",
    "     If missing or too old, install via: `curl -LsSf https://astral.sh/uv/install.sh | sh`",
    "     then `uv python install 3.12` and use `uv run python ...`.",
    "  2. Check uv: `command -v uv`. Install the same way if missing.",
    "",
    "Free-sources mode: no API keys are configured in this environment.",
    "Only the zero-config sources will work: Reddit, Hacker News, Polymarket, GitHub.",
    "If the skill prompts for keys or a setup wizard, decline and proceed with free sources only.",
    "",
    "When the user gives you a topic, invoke the last30days skill on it and return the synthesized report.",
  ].join("\n"),
  tools: [{ type: "agent_toolset_20260401" }],
  skills: [{ type: "custom", skill_id, version: "latest" }],
});
console.log(`agent:       ${agent.id} (v${agent.version})`);

// 2. Environment: cloud container with unrestricted networking so the skill can hit Reddit/HN/etc.
const environment = await client.beta.environments.create({
  name: "last30days-env",
  config: {
    type: "cloud",
    networking: { type: "unrestricted" },
  },
});
console.log(`environment: ${environment.id}`);

// 3. Session.
const session = await client.beta.sessions.create({
  agent: agent.id,
  environment_id: environment.id,
  title: `last30days: ${topic}`,
});
console.log(`session:     ${session.id}\n`);

// 4. Open stream before sending.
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

// 5. Drain events.
for await (const event of stream) {
  if (event.type === "agent.message") {
    for (const block of event.content) {
      if (block.type === "text") process.stdout.write(block.text);
    }
  } else if (event.type === "agent.tool_use") {
    console.log(`\n[tool: ${event.name}]`);
  } else if (event.type === "session.status_idle") {
    console.log("\n\nDone.");
    break;
  }
}
