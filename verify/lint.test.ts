import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { test } from "node:test";

const directAssert = /\bfc\s*\.\s*assert\s*[(<]/;
const jsdocExport = /\/\*\*((?:(?!\*\/)[\s\S])*)\*\/\s*export\s+(?:async\s+)?(?:function|const|let|var|class|interface|type)\s+(\w+)/g;
const publicFunction = /^export\s+(?:async\s+)?function\s+(\w+)/gm;
const namedImport = /^\s*import\s+(?:type\s+)?(?:[A-Za-z_$]\w*\s*,\s*)?\{([^}]+)\}\s+from\s+["']([^"']+)["']/gm;
const namespaceImport = /^\s*import\s+\*\s+as\s+(\w+)\s+from\s+["']([^"']+)["']/gm;
const dynamicDestructure = /\b(?:const|let|var)\s*\{([^}]+)\}\s*=\s*await\s+import\(\s*["']([^"']+)["']\s*\)/g;
const dynamicAssign = /\b(?:const|let|var)\s+(\w+)\s*=\s*await\s+import\(\s*["']([^"']+)["']\s*\)/g;

const stripComments = (source: string): string =>
  source.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
    token => token.startsWith("/") ? token.replace(/[^\n]/g, " ") : token);

const lineAt = (source: string, offset: number): number => source.slice(0, offset).split("\n").length;

/** Lists each line in `dir`'s .ts files (check.ts aside) that calls the property runner directly. */
export function directAsserts(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter(file => file.endsWith(".ts") && file !== "check.ts")
    .sort()
    .flatMap(file => readFileSync(join(dir, file), "utf8").split("\n").flatMap((line, index) =>
      directAssert.test(line) ? [`${file}:${index + 1}: call check() from ./check.ts, not fc.assert, so the run uses VERIFY_SEED`] : []));
}

/** Collects every `@internal`-tagged export in `srcDir`, mapped by resolved file path and symbol name to its guidance. */
export function internalExports(srcDir: string): Map<string, Map<string, string>> {
  const result = new Map<string, Map<string, string>>();
  const files = readdirSync(srcDir, { recursive: true, encoding: "utf8" })
    .filter(file => file.endsWith(".ts") && !file.endsWith(".d.ts"))
    .sort();
  for (const file of files) {
    const fullPath = resolve(srcDir, file);
    const text = readFileSync(fullPath, "utf8");
    const tagged = new Map<string, string>();
    for (const match of text.matchAll(jsdocExport)) {
      const body = match[1].replace(/^\s*\*\s?/gm, "");
      const internal = body.match(/(?:^|\s)@internal\b([^\n]*)/);
      if (!internal) continue;
      tagged.set(match[2], internal[1].trim());
    }
    if (!tagged.size) continue;
    const publicFns = [...text.matchAll(publicFunction)].map(match => match[1]).filter(name => !tagged.has(name));
    const fallback = publicFns.length ? `test public functions instead (${publicFns.join(", ")})` : "test a public entry point instead";
    const resolved = new Map<string, string>();
    for (const [name, note] of tagged) resolved.set(name, note || fallback);
    result.set(fullPath, resolved);
  }
  return result;
}

function resolveImportTarget(fromFile: string, specifier: string, internals: Map<string, Map<string, string>>): Map<string, string> | undefined {
  if (!specifier.startsWith(".")) return undefined;
  const base = resolve(dirname(fromFile), specifier);
  return internals.get(base) ?? internals.get(base.replace(/\.js$/, ".ts")) ?? internals.get(`${base}.ts`);
}

/** Lists each line in `verifyDir`'s .ts files that imports an `@internal` symbol from `srcDir`. */
export function internalImports(verifyDir: string, srcDir: string): string[] {
  const internals = internalExports(srcDir);
  const violations: string[] = [];
  const files = readdirSync(verifyDir, { recursive: true, encoding: "utf8" })
    .filter(file => file.endsWith(".ts"))
    .sort();
  for (const file of files) {
    const fullPath = resolve(verifyDir, file);
    const cleaned = stripComments(readFileSync(fullPath, "utf8"));
    const report = (offset: number, symbol: string, specifier: string, hint: string) => {
      violations.push(`${file}:${lineAt(cleaned, offset)}: do not import @internal ${symbol} from ${specifier}; ${hint}`);
    };
    const checkList = (list: string, specifier: string, baseOffset: number, separator: RegExp) => {
      const target = resolveImportTarget(fullPath, specifier, internals);
      if (!target) return;
      for (const part of list.split(",")) {
        const cleanedPart = part.trim().replace(/^type\s+/, "");
        const symbol = cleanedPart.split(separator)[0]?.trim();
        if (!symbol || !target.has(symbol)) continue;
        report(baseOffset, symbol, specifier, target.get(symbol)!);
      }
    };
    for (const match of cleaned.matchAll(namedImport)) checkList(match[1], match[2], match.index!, /\s+as\s+/);
    for (const match of cleaned.matchAll(dynamicDestructure)) checkList(match[1], match[2], match.index!, /[:=]/);
    for (const pattern of [namespaceImport, dynamicAssign]) {
      for (const match of cleaned.matchAll(pattern)) {
        const target = resolveImportTarget(fullPath, match[2], internals);
        if (!target) continue;
        const memberAccess = new RegExp(`\\b${match[1]}\\s*\\.\\s*(\\w+)\\b`, "g");
        for (const access of cleaned.matchAll(memberAccess)) {
          if (target.has(access[1])) report(access.index!, access[1], match[2], target.get(access[1])!);
        }
      }
    }
  }
  return violations;
}

test("a direct property run outside check.ts is reported with its line", () => {
  const dir = mkdtempSync(join(tmpdir(), "verify-lint-"));
  try {
    writeFileSync(join(dir, "bad.test.ts"), ["import fc from \"fast-check\";", "fc" + ".assert(fc.property(fc.nat(), () => true));"].join("\n"));
    assert.deepEqual(directAsserts(dir), ["bad.test.ts:2: call check() from ./check.ts, not fc.assert, so the run uses VERIFY_SEED"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("every property in verify/ runs through check()", () => {
  assert.deepEqual(directAsserts(import.meta.dirname), []);
});

test("importing an @internal symbol from src/ is reported with the public functions to test instead", () => {
  const dir = mkdtempSync(join(tmpdir(), "verify-internal-lint-"));
  try {
    const repoSrc = resolve(import.meta.dirname, "..", "src");
    const coreSpecifier = relative(dir, join(repoSrc, "core.ts")).replaceAll("\\", "/");
    const importSpec = coreSpecifier.startsWith(".") ? coreSpecifier : `./${coreSpecifier}`;
    writeFileSync(join(dir, "bad-static.test.ts"), [
      `import { candidatesFor } from "${importSpec}";`,
      "void candidatesFor;",
    ].join("\n"));
    writeFileSync(join(dir, "bad-dynamic.test.ts"), [
      `const { candidatesFor: raw } = await import("${importSpec}");`,
      "void raw;",
    ].join("\n"));
    writeFileSync(join(dir, "bad-namespace.test.ts"), [
      `import * as core from "${importSpec}";`,
      "void core.candidatesFor;",
    ].join("\n"));
    assert.deepEqual(internalImports(dir, repoSrc), [
      `bad-dynamic.test.ts:1: do not import @internal candidatesFor from ${importSpec}; test through sourceOptions or resolveEntries instead`,
      `bad-namespace.test.ts:2: do not import @internal candidatesFor from ${importSpec}; test through sourceOptions or resolveEntries instead`,
      `bad-static.test.ts:1: do not import @internal candidatesFor from ${importSpec}; test through sourceOptions or resolveEntries instead`,
    ]);

    const fixtureRoot = join(dir, "fixture");
    mkdirSync(join(fixtureRoot, "src"), { recursive: true });
    mkdirSync(join(fixtureRoot, "verify"), { recursive: true });
    writeFileSync(join(fixtureRoot, "src", "mod.ts"), [
      "/** @internal */",
      "export function helper() { return 1; }",
      "export function publicApi() { return helper(); }",
    ].join("\n"));
    writeFileSync(join(fixtureRoot, "verify", "prop.test.ts"), [
      'import { helper } from "../src/mod.ts";',
      "void helper;",
    ].join("\n"));
    assert.deepEqual(internalImports(join(fixtureRoot, "verify"), join(fixtureRoot, "src")), [
      "prop.test.ts:1: do not import @internal helper from ../src/mod.ts; test public functions instead (publicApi)",
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("verify/ does not import @internal symbols from src/", () => {
  assert.deepEqual(internalImports(import.meta.dirname, resolve(import.meta.dirname, "..", "src")), []);
});
