import { execFileSync, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { suite } from "./env/cases.mjs";
import { runCalibration } from "./env/grader.mjs";

// Run from the repository root. Raw checkpoints stay local in gitignored evals/results/.
const [command, id, other] = process.argv.slice(2);
const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const root = "evals/results";

function write(file, value) {
  const tmp = file + "." + randomUUID();
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function source() {
  assert.equal(
    git("status", "--porcelain", "--untracked-files=all"),
    "",
    "Use a clean checkout before running or recording evals",
  );
  return git("rev-parse", "HEAD");
}

function fingerprint() {
  const inputs = ["evals/env/cases.mjs", ...suite.inputs];
  return {
    project: suite.project,
    seed: "hermetic-nostr-v2",
    runtime: process.version,
    platform: process.platform + "/" + process.arch,
    grader: hash(
      JSON.stringify([
        hash(fs.readFileSync("evals/verify.mjs")),
        hash(fs.readFileSync("evals/env/grader.mjs")),
        hash(fs.readFileSync("evals/env/oracle.mjs")),
      ]),
    ),
    suite: hash(
      JSON.stringify(inputs.map((f) => [f, hash(fs.readFileSync(f))])),
    ),
    cases: suite.cases.map((c) => c.id),
  };
}

function runDir(key) {
  assert.match(key ?? "", /^[a-f0-9-]{36}$/, "Supply a valid run UUID");
  return path.join(root, key);
}

function calibrate() {
  const spec = fingerprint();
  assert.ok(
    spec.cases.length > 0 && new Set(spec.cases).size === spec.cases.length,
    "Case IDs must be non-empty and unique",
  );
  for (const c of suite.cases) {
    assert.match(c.id, /^[a-z][a-z0-9_]*$/, `Invalid case id: ${c.id}`);
    assert.ok(c.title && typeof c.measure === "function" && typeof c.grade === "function");
  }
  const cal = runCalibration();
  if (cal.falsePasses > 0 || cal.falseMisses > 0) {
    for (const f of cal.failures) console.error(f);
    throw new Error(
      `Grader calibration failed: ${cal.falsePasses} false passes, ${cal.falseMisses} false misses`,
    );
  }
  console.log(
    `Calibrated ${cal.passed}/${cal.total} adversarial checks (${spec.cases.length} gates × 3+ classes): 0 false passes, 0 false misses`,
  );
  return { spec, calibration: cal };
}

function checkRun(key, expectedSpec) {
  const run = read(runDir(key) + "/run.json");
  assert.equal(run.id, key);
  assert.deepEqual(
    run.spec,
    expectedSpec,
    "Environment, suite, or grader fingerprint differs — refusing apples-to-oranges comparison",
  );
  assert.deepEqual(
    run.rows.map((r) => r.id),
    run.spec.cases,
  );
  const header = read(runDir(key) + "/start.json");
  assert.deepEqual(header, {
    id: key,
    commit: run.commit,
    spec: run.spec,
    build: run.build,
  });
  for (const [i, row] of run.rows.entries()) {
    assert.ok(Number.isFinite(row.ms) && row.ms >= 0);
    assert.deepEqual(row.header, header);
    assert.deepEqual(
      row,
      read(runDir(key) + "/" + row.id + ".json"),
      "Run does not match its per-case checkpoint",
    );
    const regraded = suite.cases[i].grade(row.observed);
    assert.equal(row.pass, regraded.pass, `Re-grade mismatch for ${row.id}`);
  }
  return run;
}

function executeAsync(home, bin, args, options = {}) {
  const { allowFailure = false, stdin = null, timeoutMs = 60000 } = options;
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      cwd: process.cwd(),
      env: {
        HOME: home,
        PATH: process.env.PATH,
        TMPDIR: home,
        LANG: "en_US.UTF-8",
        NOSTR_JSON_ONLY: "true",
      },
      stdio: ["pipe", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (status) => {
      clearTimeout(timer);
      if (timedOut) {
        return reject(new Error(`${bin} timed out after ${timeoutMs}ms`));
      }
      if (status === null || (!allowFailure && status !== 0)) {
        return reject(
          new Error(`${bin} failed (exit=${status}): ${(stderr || stdout).slice(-600)}`),
        );
      }
      resolve({ status, stdout, stderr });
    });

    if (stdin !== null) {
      child.stdin.end(stdin);
    } else {
      child.stdin.end();
    }
  });
}

function buildDigest() {
  const target = "build";
  const files = fs.statSync(target).isDirectory()
    ? fs
        .readdirSync(target, { recursive: true })
        .map((f) => path.join(target, f))
        .filter((f) => fs.statSync(f).isFile())
        .sort()
    : [target];
  assert.ok(files.length > 0, "Build directory is empty");
  return hash(JSON.stringify(files.map((f) => [f, hash(fs.readFileSync(f))])));
}

async function runEval(spec, calibration) {
  const commit = source();
  const key = command === "resume" ? id : randomUUID();
  const folder = runDir(key);

  if (command === "run") {
    execFileSync("npm", ["run", "build"], { stdio: "inherit" });
    assert.equal(source(), commit, "Build modified tracked files");
    assert.deepEqual(fingerprint(), spec);
  }

  const header = { id: key, commit, spec, build: buildDigest() };
  if (command === "resume") {
    assert.deepEqual(read(folder + "/start.json"), header, "Checkpoint header mismatch");
  } else {
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    write(folder + "/start.json", header);
  }

  console.log("Run", key);
  const rows = [];
  for (const c of suite.cases) {
    const file = folder + "/" + c.id + ".json";
    let row;
    if (command === "resume" && fs.existsSync(file)) {
      row = read(file);
      assert.deepEqual(row.header, header);
      assert.equal(row.id, c.id);
      assert.equal(row.pass, c.grade(row.observed).pass);
    }
    if (!row?.pass) {
      const home = fs.mkdtempSync(path.join(os.tmpdir(), "nai-eval-"));
      const start = performance.now();
      try {
        const result = await c.measure({
          home,
          exec: (bin, args, opts) => executeAsync(home, bin, args, opts),
        });
        const graded = c.grade(result.observed);
        row = {
          header,
          id: c.id,
          ms: Math.round(performance.now() - start),
          observed: result.observed,
          toolsExercised: result.toolsExercised ?? [],
          metrics: result.metrics ?? [],
          pass: graded.pass,
          reasons: graded.reasons,
        };
      } catch (e) {
        row = {
          header,
          id: c.id,
          ms: Math.round(performance.now() - start),
          observed: null,
          toolsExercised: [],
          metrics: [],
          pass: false,
          reasons: [e instanceof Error ? e.message : String(e)],
        };
        console.error(c.id, e instanceof Error ? e.message : String(e));
      } finally {
        fs.rmSync(home, { recursive: true, force: true });
      }
      assert.equal(source(), commit, "Working tree changed during evaluation");
      assert.deepEqual(fingerprint(), spec);
      assert.equal(buildDigest(), header.build, "Build changed during evaluation");
      write(file, row);
    }
    rows.push(row);
    console.log(
      row.pass ? "PASS" : "FAIL",
      row.id,
      row.ms + " ms",
      row.reasons?.length ? `(${row.reasons.join("; ")})` : "",
    );
  }

  assert.equal(source(), commit);
  assert.equal(buildDigest(), header.build);
  const runData = {
    ...header,
    at: new Date().toISOString(),
    calibration: `${calibration.passed}/${calibration.total}`,
    rows,
  };
  write(folder + "/run.json", runData);
  if (!rows.every((r) => r.pass)) process.exitCode = 1;
}

const { spec, calibration } = calibrate();

switch (command) {
  case "validate":
    break;
  case "run":
  case "resume":
    await runEval(spec, calibration);
    break;
  case "compare": {
    const a = checkRun(id, spec);
    const b = checkRun(other, spec);
    for (const [i, r] of b.rows.entries()) {
      const prev = a.rows[i];
      console.log(
        r.id,
        prev.pass,
        "→",
        r.pass,
        "elapsed Δ",
        r.ms - prev.ms,
        "ms",
      );
      if (!r.pass) process.exitCode = 1;
    }
    break;
  }
  case "record": {
    const r = checkRun(id, spec);
    assert.equal(source(), r.commit, "Run against this exact commit before recording");
    assert.equal(buildDigest(), r.build, "Build changed since measurement");
    const failed = r.rows.filter((x) => !x.pass).length;
    const distinctTools = new Set();
    for (const row of r.rows) {
      for (const t of row.toolsExercised ?? []) {
        if (!t.includes(":") && t !== "list-tools") distinctTools.add(t);
      }
    }
    const metrics = [];
    const seenMetricKeys = new Set();
    const pushMetric = (k, v) => {
      if (seenMetricKeys.has(k)) return;
      seenMetricKeys.add(k);
      metrics.push([k, v]);
    };
    for (const x of r.rows) {
      pushMetric(`${x.id}_ms`, x.ms);
      for (const [mk, mv] of x.metrics ?? []) {
        pushMetric(mk, mv);
      }
    }
    pushMetric("tools_verified", distinctTools.size);
    pushMetric("grader_calibration", r.calibration ?? `${calibration.passed}/${calibration.total}`);

    write("evals/scorecard.json", {
      schema: 1,
      project: suite.project,
      commit: r.commit,
      evaluatedAt: r.at,
      status: failed ? "fail" : "pass",
      summary: failed
        ? `${r.rows.length - failed}/${r.rows.length} hermetic Nostr eval gates passed; ${failed} failed.`
        : suite.summary,
      environment: `${suite.environmentName} (${spec.platform} ${spec.runtime})`,
      gates: { passed: r.rows.length - failed, failed },
      metrics,
      reportPath: "evals/report.md",
    });
    if (failed) process.exitCode = 1;
    break;
  }
  default:
    throw new Error("Usage: node evals/verify.mjs <validate|run|resume ID|compare ID ID|record ID>");
}
