#!/usr/bin/env bun
// Walk vendor/last30days-skill, upload a pruned file set via beta.skills.create,
// and persist {skill_id, version, display_title} to .skill-cache.json.
//
// All uploaded files must live under a single top-level directory whose root contains SKILL.md.
// We use "last30days/" as that top-level prefix.

import Anthropic, { toFile } from "@anthropic-ai/sdk";
import { createReadStream, existsSync, readdirSync, statSync } from "node:fs";
import { writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

const SKILL_DIR = "vendor/last30days-skill";
const TOP_LEVEL = "last30days"; // required root dir inside the upload
const CACHE_FILE = ".skill-cache.json";
const DISPLAY_TITLE = "last30days";

// Top-level dirs/files to skip entirely. Everything else under SKILL_DIR gets uploaded
// with its relative path preserved under `${TOP_LEVEL}/`.
const SKIP_PATHS = new Set([
  ".git",
  ".github",
  ".claude-plugin",
  ".clawhubignore",
  ".gitignore",
  "assets",
  "docs",
  "fixtures",
  "tests",
  "plans",
  "vendor", // steipete-bird tgz, not needed for free sources
  "skills", // alternate versions (last30days-v3, last30days-nux)
  "SKILL-original.md",
  "CHANGELOG.md",
  "README.md",
  "SPEC.md",
  "TASKS.md",
  "CLAUDE.md",
  "gemini-extension.json",
  "release-notes.md",
  "test-run.log",
]);

if (!existsSync(SKILL_DIR)) {
  console.error(`error: ${SKILL_DIR} not found. run \`bun run fetch-skill\` first.`);
  process.exit(1);
}
if (!existsSync(join(SKILL_DIR, "SKILL.md"))) {
  console.error(`error: ${SKILL_DIR}/SKILL.md missing — repo layout changed?`);
  process.exit(1);
}

// Recursively collect file paths under SKILL_DIR, skipping SKIP_PATHS at any depth.
function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const rel = relative(SKILL_DIR, full);
    const top = rel.split(sep)[0] ?? entry;
    if (SKIP_PATHS.has(top) || SKIP_PATHS.has(entry)) continue;
    const stat = statSync(full);
    if (stat.isDirectory()) {
      out.push(...walk(full));
    } else if (stat.isFile()) {
      out.push(full);
    }
  }
  return out;
}

const localPaths = walk(SKILL_DIR);
const totalBytes = localPaths.reduce((n, p) => n + statSync(p).size, 0);
console.log(`uploading ${localPaths.length} files (${(totalBytes / 1024).toFixed(0)} KB) under ${TOP_LEVEL}/`);

const files = await Promise.all(
  localPaths.map((p) => {
    const rel = relative(SKILL_DIR, p).split(sep).join("/");
    const uploadName = `${TOP_LEVEL}/${rel}`;
    return toFile(createReadStream(p), uploadName);
  }),
);

const client = new Anthropic();
const skill = await client.beta.skills.create({
  display_title: DISPLAY_TITLE,
  files,
});

console.log(`skill:          ${skill.id}`);
console.log(`latest_version: ${skill.latest_version}`);

writeFileSync(
  CACHE_FILE,
  JSON.stringify(
    {
      skill_id: skill.id,
      latest_version: skill.latest_version,
      display_title: skill.display_title,
      created_at: skill.created_at,
      file_count: localPaths.length,
    },
    null,
    2,
  ) + "\n",
);
console.log(`wrote ${CACHE_FILE}`);
