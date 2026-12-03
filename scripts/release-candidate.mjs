// Compare module.json on this checkout with the same file at a git ref.
// Prints `release-candidate: true` when the versions differ, otherwise `false`.
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function versionsDiffer(baseVersion, headVersion) {
  return baseVersion !== headVersion;
}

function versionIn(jsonText) {
  const version = JSON.parse(jsonText).version;
  if (typeof version !== "string" || version.trim() === "") throw new Error("module.json has no version");
  return version;
}

function report(value) {
  console.log(`release-candidate: ${value}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `release-candidate=${value}\n`);
}

function main() {
  const baseRef = process.argv[2];
  if (!baseRef) {
    console.error("usage: node scripts/release-candidate.mjs <base-ref>");
    process.exit(2);
  }
  const head = versionIn(readFileSync("module.json", "utf8"));
  const baseText = execFileSync("git", ["show", `${baseRef}:module.json`], { encoding: "utf8" });
  report(versionsDiffer(versionIn(baseText), head));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
