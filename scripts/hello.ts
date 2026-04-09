// Minimal "hello world" for Claude Managed Agents — preserved from the original index.ts.
// Run with: `bun run scripts/hello.ts`

import Anthropic from "@anthropic-ai/sdk";

const client = new Anthropic();

// 1. Agent: reusable config (model + system prompt + tools). Save the id.
const agent = await client.beta.agents.create({
  name: "Hello Agent",
  model: "claude-sonnet-4-6",
  system: "You are a helpful coding assistant.",
  tools: [{ type: "agent_toolset_20260401" }],
});
console.log(`agent:       ${agent.id} (v${agent.version})`);

// 2. Environment: container template. Save the id.
const environment = await client.beta.environments.create({
  name: "hello-env",
  config: {
    type: "cloud",
    networking: { type: "unrestricted" },
  },
});
console.log(`environment: ${environment.id}`);

// 3. Session: a running agent instance in that environment.
const session = await client.beta.sessions.create({
  agent: agent.id,
  environment_id: environment.id,
  title: "Hello session",
});
console.log(`session:     ${session.id}\n`);

// 4. Open the stream BEFORE sending — the API buffers events until attach.
const stream = await client.beta.sessions.events.stream(session.id);

await client.beta.sessions.events.send(session.id, {
  events: [
    {
      type: "user.message",
      content: [
        {
          type: "text",
          text: "Write a file named hello.txt containing the text 'hi from a managed agent'. Then read it back to confirm.",
        },
      ],
    },
  ],
});

// 5. Drain events until the session goes idle.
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
