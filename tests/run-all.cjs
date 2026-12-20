#!/usr/bin/env node
// Shell-agnostic test runner: executes every tests/*.cjs (except itself) with
// the current Node binary, in filename order, and exits non-zero if any suite
// fails. Inherits NODE_PATH / PLAYWRIGHT_BROWSERS_PATH from the environment.
// Usage: node tests/run-all.cjs

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const TESTS_DIR = __dirname;
const SELF = path.basename(__filename);

const suites = fs
  .readdirSync(TESTS_DIR)
  .filter((name) => name.endsWith(".cjs") && name !== SELF)
  .sort();

if (suites.length === 0) {
  console.error("run-all: no test suites found in tests/");
  process.exit(1);
}

const results = [];
let failed = 0;

for (const suite of suites) {
  const file = path.join(TESTS_DIR, suite);
  console.log(`\n=== ${suite} ===`);
  const started = Date.now();
  const run = spawnSync(process.execPath, [file], {
    cwd: path.resolve(TESTS_DIR, ".."),
    stdio: "inherit",
    env: process.env,
  });
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  const ok = run.status === 0;
  if (!ok) failed += 1;
  results.push({ suite, ok, status: run.status, seconds });
  console.log(`=== ${suite}: ${ok ? "PASS" : `FAIL (exit ${run.status})`} in ${seconds}s ===`);
}

console.log("\n=== run-all summary ===");
for (const r of results) {
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.suite}  (${r.seconds}s)`);
}
console.log(`${results.length - failed}/${results.length} suites passed`);

process.exit(failed === 0 ? 0 : 1);
