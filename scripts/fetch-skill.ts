#!/usr/bin/env bun
// Clone mvanhorn/last30days-skill into vendor/. Idempotent; pass --refresh to wipe and re-clone.

import { $ } from "bun";
import { existsSync, rmSync } from "node:fs";

const REPO = "https://github.com/mvanhorn/last30days-skill.git";
const DEST = "vendor/last30days-skill";

const refresh = process.argv.includes("--refresh");

if (existsSync(DEST)) {
  if (refresh) {
    console.log(`removing ${DEST}`);
    rmSync(DEST, { recursive: true, force: true });
  } else {
    console.log(`${DEST} already exists — skipping clone (use --refresh to re-clone)`);
    process.exit(0);
  }
}

await $`mkdir -p vendor`;
console.log(`cloning ${REPO} → ${DEST}`);
await $`git clone --depth 1 ${REPO} ${DEST}`;
console.log("done.");
