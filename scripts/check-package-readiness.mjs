#!/usr/bin/env node
// Deterministic Foundry package-readiness lint for daggerheart-demiplane-importer.
// Run from the repo root: node scripts/check-package-readiness.mjs [--json] [--zip <path>]
// Exit 1 only on ERROR. WARN/INFO are for the reviewer (docs/review/foundry-readiness.md) to interpret.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";

const cmp = (a, b) => {
  const x = String(a).split(".").map(Number), y = String(b).split(".").map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d;
  }
  return 0;
};

const REQUIRED_FIELDS = ["id", "title", "description", "version", "url", "manifest", "download", "bugs", "changelog", "license", "readme"];
const REQUIRED_ESMODULE = "scripts/module.js";
const REQUIRED_ZIP_FILES = ["vendor/pdf.mjs", "vendor/pdf.worker.mjs"];

export function checkManifest(m, { where = "module.json", pkg = null, hasFile = f => fs.existsSync(f), hasModuleFile = hasFile, includeAdvisory = true } = {}) {
  const findings = [];
  const add = (level, code, message, loc = where) => findings.push({ level, code, message, ...(loc ? { where: loc } : {}) });

  for (const key of REQUIRED_FIELDS) {
    if (typeof m[key] !== "string" || !m[key].trim()) add("ERROR", "manifest-required", `${where} is missing required field "${key}"`);
  }
  if (m.id && !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(m.id)) add("ERROR", "id-format", `id "${m.id}" must be lower-case with hyphens only`);
  if (includeAdvisory && pkg?.name && m.id && pkg.name !== m.id) add("WARN", "id-name-drift", `package.json name "${pkg.name}" differs from module id "${m.id}"`, "package.json");
  if (pkg?.version && m.version !== pkg.version) add("ERROR", "version-drift", `module.json version ${m.version} != package.json version ${pkg.version}`);
  if (m.version && !/^\d+\.\d+\.\d+$/.test(m.version)) add("ERROR", "version-format", `version "${m.version}" must be plain MAJOR.MINOR.PATCH (no leading v or pre-release labels)`);

  const c = m.compatibility ?? {};
  if (!c.minimum) add("ERROR", "compat-minimum", "compatibility.minimum is missing");
  if (!c.verified) add("ERROR", "compat-verified", "compatibility.verified is missing");
  if (c.minimum && c.verified && cmp(c.minimum, c.verified) > 0) add("ERROR", "compat-order", "compatibility.minimum is newer than verified");
  if (Object.hasOwn(c, "maximum")) {
    add("ERROR", "compat-maximum", `compatibility.maximum must be omitted (found ${JSON.stringify(c.maximum)}); Foundry hard-enforces maximum and blocks install/enable above it`);
  }

  const systems = m.relationships?.systems ?? [];
  const daggerheart = systems.find(s => s.id === "daggerheart" && s.type === "system");
  if (!daggerheart) add("ERROR", "system-restriction", 'relationships.systems must declare daggerheart with type "system"');
  for (const s of systems) {
    const sc = s.compatibility ?? {};
    if (!sc.minimum || !sc.verified) add("ERROR", "system-compat-missing", `system ${s.id}: compatibility.minimum and compatibility.verified are required`);
    else if (cmp(sc.minimum, sc.verified) > 0) add("ERROR", "system-compat-order", `system ${s.id}: minimum newer than verified`);
  }

  const gh = /^https:\/\/github\.com\/([^/]+)\/([^/]+)$/.exec(m.url ?? "");
  if (m.url && !gh) add("ERROR", "url-format", `url "${m.url}" must be https://github.com/<owner>/<repo>`);
  if (gh) {
    const expectedManifest = `https://github.com/${gh[1]}/${gh[2]}/releases/latest/download/module.json`;
    if (m.manifest && m.manifest !== expectedManifest) add("ERROR", "manifest-url", `manifest must be ${expectedManifest} (got ${m.manifest})`);
    if (m.download && m.id && m.version) {
      const expectedDownload = `https://github.com/${gh[1]}/${gh[2]}/releases/download/v${m.version}/${m.id}-${m.version}.zip`;
      if (m.download !== expectedDownload) add("ERROR", "download-url", `download must be ${expectedDownload} (got ${m.download})`);
    }
  }
  for (const key of ["bugs", "changelog"]) {
    if (m[key] && !/^https?:\/\//.test(m[key])) add("ERROR", "url-format", `${key} "${m[key]}" must be an http(s) URL`);
  }

  if (includeAdvisory) {
    const author = m.authors?.[0]?.name ?? "";
    if (!author || /contributors/i.test(author)) add("WARN", "author-generic", `authors[0].name is "${author}": a package listing needs an accountable human/handle`);
    if (!(m.languages ?? []).length) add("WARN", "no-i18n", 'No "languages" array / lang/en.json: UI strings cannot be localized');
  }

  for (const f of [...(m.styles ?? []), ...(m.languages ?? []).map(l => l.path)]) {
    if (!hasFile(f)) add("ERROR", "file-missing", `${where} references ${f}, which does not exist`);
  }
  const esmodules = Array.isArray(m.esmodules) ? m.esmodules.filter(f => typeof f === "string" && f.trim()) : [];
  if (!esmodules.includes(REQUIRED_ESMODULE)) {
    add("ERROR", "esmodules-missing", `${where} must declare "${REQUIRED_ESMODULE}" in esmodules`);
  }
  for (const f of esmodules) {
    if (!hasModuleFile(f)) add("ERROR", "file-missing", `${where} esmodules entry ${f} does not exist`);
  }
  if (m.license && !/^https?:/.test(m.license) && !hasFile(m.license)) add("ERROR", "license-missing", `license points at ${m.license}, which does not exist`);
  if (m.readme && !/^https?:/.test(m.readme) && !hasFile(m.readme)) add("ERROR", "readme-missing", `readme points at ${m.readme}, which does not exist`);
  return findings;
}

export async function checkReleaseZip(zipPath, { sourceManifest = null, pkg = null, artifactsManifestPath = null } = {}) {
  const findings = [];
  const label = path.relative(process.cwd(), zipPath) || zipPath;
  const add = (level, code, message, where = label) => findings.push({ level, code, message, ...(where ? { where } : {}) });

  if (!fs.existsSync(zipPath)) {
    add("ERROR", "zip-missing", `Release ZIP not found: ${label}`);
    return findings;
  }

  let zip;
  try {
    zip = await JSZip.loadAsync(fs.readFileSync(zipPath));
  } catch (e) {
    add("ERROR", "zip-invalid", `Release ZIP could not be opened: ${e.message}`);
    return findings;
  }

  const filePaths = new Set();
  const topFolders = new Set();
  for (const [name, entry] of Object.entries(zip.files)) {
    const first = name.split("/")[0];
    if (first) topFolders.add(first);
    if (!entry.dir) filePaths.add(name);
  }

  const expectedId = sourceManifest?.id ?? (topFolders.size === 1 ? [...topFolders][0] : null);
  if (!expectedId || topFolders.size !== 1 || !topFolders.has(expectedId)) {
    add("ERROR", "zip-layout", `Release ZIP must contain only the top-level folder "${expectedId ?? "<id>"}/" (found: ${[...topFolders].join(", ") || "empty"})`);
    return findings;
  }

  const manifestEntryPath = `${expectedId}/module.json`;
  const manifestEntry = zip.file(manifestEntryPath);
  if (!manifestEntry) {
    add("ERROR", "zip-manifest-missing", `Release ZIP is missing ${manifestEntryPath} at the folder root`);
    return findings;
  }

  const rawManifest = await manifestEntry.async("string");
  let zipManifest;
  try {
    zipManifest = JSON.parse(rawManifest);
  } catch (e) {
    add("ERROR", "zip-manifest-invalid", `${manifestEntryPath} is not valid JSON: ${e.message}`, `${label}:${manifestEntryPath}`);
    return findings;
  }

  if (zipManifest.id !== expectedId) {
    add("ERROR", "zip-folder-id-mismatch", `ZIP folder "${expectedId}" does not match manifest id "${zipManifest.id}"`, `${label}:${manifestEntryPath}`);
  }

  if (artifactsManifestPath && fs.existsSync(artifactsManifestPath)) {
    const artifactsRaw = fs.readFileSync(artifactsManifestPath, "utf8");
    if (artifactsRaw !== rawManifest) {
      add("ERROR", "zip-manifest-drift", `${manifestEntryPath} differs from ${artifactsManifestPath}`, `${label}:${manifestEntryPath}`);
    }
  }

  findings.push(...checkManifest(zipManifest, {
    where: `${label}:${manifestEntryPath}`,
    pkg,
    hasFile: f => filePaths.has(`${expectedId}/${f}`),
    hasModuleFile: f => filePaths.has(`${expectedId}/${f}`),
    includeAdvisory: false,
  }));

  for (const f of REQUIRED_ZIP_FILES) {
    if (!filePaths.has(`${expectedId}/${f}`)) {
      add("ERROR", "file-missing", `${label} is missing required runtime file ${expectedId}/${f}`, `${label}:${expectedId}/${f}`);
    }
  }

  for (const f of filePaths) {
    if (/\.pdf$/i.test(f)) add("ERROR", "zip-pdf", `PDF shipped in release ZIP: ${f}`, `${label}:${f}`);
    if (/(^|\/)\.env|\.pem$|license\.json$/i.test(f)) add("ERROR", "zip-secret", `Possible secret or Foundry license file in release ZIP: ${f}`, `${label}:${f}`);
    if (f.startsWith(`${expectedId}/tests/`)) add("ERROR", "zip-tests", `Test file shipped in release ZIP: ${f}`, `${label}:${f}`);
  }
  return findings;
}

export async function runReadinessCheck({ zipArg = null } = {}) {
  const findings = [];
  const add = (level, code, message, where) => findings.push({ level, code, message, ...(where ? { where } : {}) });
  const read = file => fs.readFileSync(file, "utf8");
  const exists = file => fs.existsSync(file);
  const json = file => {
    try { return JSON.parse(read(file)); }
    catch (e) { add("ERROR", "json-invalid", `${file} is not valid JSON: ${e.message}`, file); return null; }
  };

  const m = exists("module.json") ? json("module.json") : (add("ERROR", "manifest-missing", "module.json is missing at the repo root"), null);
  const pkg = exists("package.json") ? json("package.json") : null;

  if (m) {
    findings.push(...checkManifest(m, {
      where: "module.json",
      pkg,
      hasFile: exists,
      hasModuleFile: f => {
        const built = f.replace(/^scripts\//, "src/").replace(/\.js$/, ".ts");
        return exists(f) || exists(built);
      },
      includeAdvisory: true,
    }));
    if (exists("RELEASE_NOTES.md") && m.version && !read("RELEASE_NOTES.md").includes(m.version)) {
      add("WARN", "release-notes-stale", `RELEASE_NOTES.md does not mention ${m.version}`, "RELEASE_NOTES.md");
    }
  }

  const defaultZip = m?.id && m?.version ? path.join("artifacts", `${m.id}-${m.version}.zip`) : null;
  if (zipArg) {
    findings.push(...await checkReleaseZip(zipArg, { sourceManifest: m, pkg, artifactsManifestPath: "artifacts/module.json" }));
  } else if (defaultZip && exists(defaultZip)) {
    findings.push(...await checkReleaseZip(defaultZip, { sourceManifest: m, pkg, artifactsManifestPath: "artifacts/module.json" }));
  } else if (defaultZip) {
    add("INFO", "zip-not-built", `Built release ZIP not found at ${defaultZip}; run pnpm build or pass --zip to verify the release archive`);
  }

  // Tracked-file hygiene (needs git).
  try {
    const tracked = execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\n").filter(Boolean);
    for (const f of tracked) {
      if (/\.pdf$/i.test(f)) add("ERROR", "tracked-pdf", `PDF is committed: ${f}. Sample character sheets must never be in git`, f);
      if (/(^|\/)\.env|\.pem$|license\.json$/i.test(f)) add("ERROR", "tracked-secret", `Possible secret or Foundry license file is committed: ${f}`, f);
      if (/\.(png|jpe?g|webp|svg|gif|mp3|ogg|wav|webm|mp4|woff2?|ttf)$/i.test(f)) add("WARN", "asset-added", `Binary/art asset in repo: ${f}. Needs provenance (human-made or licensed) for the Foundry listing`, f);
    }
  } catch { add("INFO", "git-unavailable", "git ls-files failed; hygiene checks skipped"); }

  // Source heuristics.
  const files = fs.existsSync("src") ? fs.readdirSync("src").filter(f => f.endsWith(".ts")).map(f => path.join("src", f)) : [];
  let anyCount = 0, uiLiterals = 0;
  for (const f of files) {
    read(f).split("\n").forEach((line, i) => {
      const where = `${f}:${i + 1}`;
      if (/["'`]\/modules\//.test(line) || /`\/modules\//.test(line)) add("WARN", "absolute-route", "Hard-coded absolute /modules/ URL breaks on hosts with a route prefix; build it with foundry.utils.getRoute()", where);
      const v = line.match(/["'`](\d+\.\d+\.\d+)["'`]/g);
      if (v && /(version|isNewerVersion|!==|===)/.test(line)) add("WARN", "version-literal", `Version literal ${v.join(",")} in code; derive from module.json / the module's own manifest (single source of truth)`, where);
      if (/\bwindow\.[A-Za-z_$][\w$]*\s*=|\bglobalThis\.[A-Za-z_$][\w$]*\s*=/.test(line)) add("WARN", "global-write", "Assignment to a global; expose APIs on game.modules.get(id).api instead", where);
      if (/\beval\(|new Function\(/.test(line)) add("ERROR", "dynamic-code", "Dynamic code execution; Foundry's AI policy requires user consent for runtime-generated code and it is a security risk", where);
      if (/ui\.notifications\.\w+\(\s*["'`]/.test(line)) uiLiterals++;
      anyCount += (line.match(/:\s*any\b|<any>|as any\b/g) ?? []).length;
    });
  }
  if (uiLiterals) add("INFO", "hardcoded-ui-strings", `${uiLiterals} ui.notifications call(s) pass literal English strings (plus wizard templates). Not localizable until moved to lang/en.json`);
  add("INFO", "any-count", `${anyCount} explicit 'any' occurrences in src/ (track the trend; do not let it grow)`);

  // IP / attribution signals (human decision, never auto-fail).
  if (m) {
    const corpus = [m.title, m.description, exists("README.md") ? read("README.md") : ""].join("\n");
    if (/daggerheart/i.test(m.title ?? "")) add("INFO", "name-mark-in-title", `Package title contains the "Daggerheart" Name Mark ("${m.title}"). DPCGL §2.5 restricts Name Marks in titles of works that use the license; needs a decision (see foundry-readiness.md §IP)`, "module.json");
    if (!/compatible/i.test(corpus)) add("INFO", "no-compatible-wording", 'No "Compatible" wording next to the Daggerheart name in README/description (DPCGL §2.5(c))');
    if (!/Darrington Press Community Gaming/i.test(corpus + (exists("THIRD_PARTY_NOTICES.txt") ? read("THIRD_PARTY_NOTICES.txt") : ""))) add("INFO", "no-dpcgl-attribution", "No DPCGL attribution/copyright statement found. Required if any Public Game Content (SRD text, names, domain icons) is shared (DPCGL §4.1). The importer ships none today, so confirm it stays that way or add the notice");
  }

  const order = { ERROR: 0, WARN: 1, INFO: 2 };
  findings.sort((a, b) => order[a.level] - order[b.level]);
  return findings;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const zipIndex = args.indexOf("--zip");
  const zipArg = zipIndex >= 0 ? args[zipIndex + 1] : null;
  if (zipIndex >= 0 && (!zipArg || zipArg.startsWith("--"))) {
    console.error("Missing value for --zip");
    process.exit(1);
  }
  const findings = await runReadinessCheck({ zipArg });
  const errors = findings.filter(f => f.level === "ERROR").length;
  const warnings = findings.filter(f => f.level === "WARN").length;
  if (args.includes("--json")) console.log(JSON.stringify({ errors, warnings, findings }, null, 2));
  else {
    for (const f of findings) console.log(`${f.level.padEnd(5)} ${f.code}${f.where ? ` [${f.where}]` : ""}: ${f.message}`);
    console.log(`\n${errors} error(s), ${warnings} warning(s), ${findings.filter(f => f.level === "INFO").length} info`);
  }
  process.exit(errors ? 1 : 0);
}
