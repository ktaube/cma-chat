// Local cache for skill, agent, and environment IDs.
//
// - Skill: stored after upload; only refreshed by `bun run upload-skill`.
// - Agent: cached with a config digest. If the desired config differs, we
//   call `beta.agents.update` (same id, new version). Id stays stable.
// - Environment: cached with a config digest. Environments aren't versioned,
//   so on config drift we archive the old one and create a new one with a
//   hash-suffixed name (names must be unique in a workspace).
// - Session: always fresh — not cached.

import type Anthropic from "@anthropic-ai/sdk";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";

export const CACHE_FILE = ".cache.json";

export type SkillEntry = {
  skill_id: string;
  latest_version: string | null;
  display_title: string | null;
  created_at: string;
  file_count: number;
};

export type AgentEntry = {
  agent_id: string;
  version: number;
  digest: string;
};

export type EnvironmentEntry = {
  environment_id: string;
  name: string;
  digest: string;
};

export type Cache = {
  skill?: SkillEntry;
  agent?: AgentEntry;
  environment?: EnvironmentEntry;
};

export function loadCache(): Cache {
  if (!existsSync(CACHE_FILE)) return {};
  try {
    return JSON.parse(readFileSync(CACHE_FILE, "utf8")) as Cache;
  } catch {
    return {};
  }
}

export function saveCache(cache: Cache): void {
  writeFileSync(CACHE_FILE, JSON.stringify(cache, null, 2) + "\n");
}

export function updateCache(patch: Partial<Cache>): Cache {
  const cache: Cache = { ...loadCache(), ...patch };
  saveCache(cache);
  return cache;
}

// ---- Digest ----

function canonicalize(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return "[" + value.map(canonicalize).join(",") + "]";
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + canonicalize(obj[k])).join(",") + "}";
}

export function digest(obj: unknown): string {
  return createHash("sha256").update(canonicalize(obj)).digest("hex");
}

// ---- Agent ----

// The shape we pass to beta.agents.create / update. Keep this in sync with
// the SDK's AgentCreateParams body — we intentionally accept a narrow subset.
export type AgentConfig = {
  name: string;
  model: string;
  system: string;
  tools: unknown[];
  skills: unknown[];
};

export async function getOrCreateAgent(
  client: Anthropic,
  config: AgentConfig,
): Promise<{ id: string; version: number; reused: boolean }> {
  const cache = loadCache();
  const d = digest(config);

  if (cache.agent && cache.agent.digest === d) {
    return { id: cache.agent.agent_id, version: cache.agent.version, reused: true };
  }

  if (cache.agent) {
    // Config drifted — update in place. Id stays stable, version bumps.
    const updated = await client.beta.agents.update(cache.agent.agent_id, {
      version: cache.agent.version,
      ...(config as object),
    } as Parameters<typeof client.beta.agents.update>[1]);
    updateCache({
      agent: { agent_id: updated.id, version: updated.version, digest: d },
    });
    return { id: updated.id, version: updated.version, reused: false };
  }

  const created = await client.beta.agents.create(
    config as Parameters<typeof client.beta.agents.create>[0],
  );
  updateCache({
    agent: { agent_id: created.id, version: created.version, digest: d },
  });
  return { id: created.id, version: created.version, reused: false };
}

// ---- Environment ----

// Narrow subset of BetaCloudConfigParams.
export type EnvironmentConfig = {
  type: "cloud";
  packages?: {
    apt?: string[];
    cargo?: string[];
    gem?: string[];
    go?: string[];
    npm?: string[];
    pip?: string[];
  };
  networking: { type: "unrestricted" } | { type: "limited"; [k: string]: unknown };
};

export async function getOrCreateEnvironment(
  client: Anthropic,
  baseName: string,
  config: EnvironmentConfig,
): Promise<{ id: string; name: string; reused: boolean }> {
  const cache = loadCache();
  const d = digest(config);
  const name = `${baseName}-${d.slice(0, 8)}`;

  if (cache.environment && cache.environment.digest === d) {
    return {
      id: cache.environment.environment_id,
      name: cache.environment.name,
      reused: true,
    };
  }

  // Best-effort archive of the stale env before creating its replacement.
  if (cache.environment) {
    try {
      await client.beta.environments.archive(cache.environment.environment_id);
      console.log(`archived stale environment ${cache.environment.environment_id}`);
    } catch {
      console.warn(
        `warning: failed to archive old environment ${cache.environment.environment_id} (continuing)`,
      );
    }
  }

  const created = await client.beta.environments.create({
    name,
    config: config as Parameters<typeof client.beta.environments.create>[0]["config"],
  });
  updateCache({
    environment: { environment_id: created.id, name, digest: d },
  });
  return { id: created.id, name, reused: false };
}

// ---- Reset ----

export async function resetCache(client: Anthropic): Promise<void> {
  const cache = loadCache();

  if (cache.agent) {
    try {
      await client.beta.agents.archive(cache.agent.agent_id);
      console.log(`archived agent ${cache.agent.agent_id}`);
    } catch {
      console.warn(`warning: failed to archive agent ${cache.agent.agent_id}`);
    }
  }

  if (cache.environment) {
    try {
      await client.beta.environments.archive(cache.environment.environment_id);
      console.log(`archived environment ${cache.environment.environment_id}`);
    } catch {
      console.warn(`warning: failed to archive environment ${cache.environment.environment_id}`);
    }
  }

  // Keep the skill — it's reusable and expensive to re-upload.
  const preserved: Cache = cache.skill ? { skill: cache.skill } : {};
  saveCache(preserved);
  console.log("cleared agent + environment from cache (skill preserved)");
}

export function clearCacheFile(): void {
  if (existsSync(CACHE_FILE)) rmSync(CACHE_FILE);
}
