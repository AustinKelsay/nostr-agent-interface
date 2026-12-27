import * as NodeChild from "node:child_process";
import * as NodeEvents from "node:events";
import * as NodeTimers from "node:timers/promises";
import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeModule from "node:module";
import * as NodeURL from "node:url";

const out = NodePath.resolve("evals/results/qa");
NodeFS.mkdirSync(out, { recursive: true });

const executablePath = process.env.CHROME_BIN;
NodeAssert.ok(
  executablePath && NodePath.basename(executablePath) === "ardia-automation",
  "Set CHROME_BIN=/Users/plebdev/.local/bin/ardia-automation",
);

const require = NodeModule.createRequire(new URL("./package.json", import.meta.url));
const { chromium } = require("playwright-core");

// 1. Zero PII / local /Users/ path & secret scan across tracked guides/ text files
function scanTrackedGuidesForPiiAndSecrets() {
  const violations = [];
  const walk = (dir) => {
    for (const entry of NodeFS.readdirSync(dir, { withFileTypes: true })) {
      const full = NodePath.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === "out") continue;
        walk(full);
      } else if (/\.(html|md|json|mjs|js|css|txt)$/.test(entry.name)) {
        if (full.endsWith("package-lock.json") || full.endsWith("qa.mjs")) continue;
        const text = NodeFS.readFileSync(full, "utf8");
        if (/\/Users\/[A-Za-z0-9._-]+/.test(text)) {
          violations.push(`${full}: contains local /Users/ path`);
        }
        if (/nsec1[0-9a-z]{20,}/i.test(text)) {
          violations.push(`${full}: contains raw nsec secret`);
        }
        if (/--?input\b/.test(text) && /(?<![a-zA-Z0-9-])\-input\b/.test(text)) {
          violations.push(`${full}: contains -input typo (must be --input)`);
        }
      }
    }
  };
  walk("guides");
  NodeAssert.deepEqual(violations, [], "PII/secret/typo scan failed: " + violations.join("; "));
  console.log("PASS guides/ PII, secret, and flag-typo scan (0 violations)");
}

scanTrackedGuidesForPiiAndSecrets();

const profile = NodeFS.mkdtempSync(NodePath.join(out, "profile-"));
try {
  NodeFS.writeFileSync(
    NodePath.join(profile, "onboarding.json"),
    JSON.stringify({ version: 1, completedAt: Date.now() }),
  );
  const proc = NodeChild.spawn(
    executablePath,
    [
      "--user-data-dir=" + profile,
      "--remote-debugging-port=0",
      "--no-first-run",
      "--disable-gpu",
    ],
    {
      env: { ...process.env, ARDIA_DATA_DIR: profile, ARDIA_BACKGROUND: "1" },
      stdio: "ignore",
    },
  );
  await NodeEvents.once(proc, "spawn");

  try {
    const portFile = NodePath.join(profile, "DevToolsActivePort");
    for (
      let i = 0;
      i < 150 && !NodeFS.existsSync(portFile) && proc.exitCode === null;
      i++
    ) {
      await NodeTimers.setTimeout(100);
    }
    const [port, endpoint] = NodeFS.readFileSync(portFile, "utf8").split("\n");
    const browser = await chromium.connectOverCDP(
      "ws://127.0.0.1:" + port + endpoint,
    );
    const context = browser.contexts()[0];
    await context.setOffline(true);
    const page = await context.newPage();
    page.setDefaultTimeout(10000);

    const errors = [];
    page.on("console", (m) => {
      if (m.type() === "error") errors.push("console: " + m.text());
    });
    page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
    page.on("requestfailed", (req) => {
      if (req.failure()?.errorText !== "net::ERR_ABORTED") {
        errors.push("requestfailed: " + req.url());
      }
    });

    const {
      meta: [, slug],
      lessons,
    } = JSON.parse(NodeFS.readFileSync("guides/src/lessons.json", "utf8"));
    const toolsManifest = JSON.parse(NodeFS.readFileSync("artifacts/tools.json", "utf8"));

    async function visit(name) {
      await page.goto(
        NodeURL.pathToFileURL(NodePath.resolve("guides/" + name + ".html")).href,
      );
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(Array.from(document.images, (i) => i.decode()));
      });
      NodeAssert.ok(
        await page.evaluate(() =>
          Array.from(document.images).every((i) => i.naturalWidth > 0),
        ),
        `Broken image on ${name}.html`,
      );
      NodeAssert.ok(
        await page.evaluate(() =>
          [...document.fonts].every((f) => f.status === "loaded"),
        ),
        `Unloaded font on ${name}.html`,
      );
    }

    // Helper: check sibling-to-sibling bounding-box overlap inside specified containers
    async function checkSiblingOverlaps(selectorList) {
      return page.evaluate((selectors) => {
        const collisions = [];
        for (const container of document.querySelectorAll(selectors)) {
          const kids = Array.from(container.children).filter((el) => {
            const st = getComputedStyle(el);
            const r = el.getBoundingClientRect();
            return st.display !== "none" && st.visibility !== "hidden" && r.width > 1 && r.height > 1;
          });
          for (let i = 0; i < kids.length; i++) {
            const a = kids[i].getBoundingClientRect();
            for (let j = i + 1; j < kids.length; j++) {
              const b = kids[j].getBoundingClientRect();
              const overlapW = Math.min(a.right, b.right) - Math.max(a.left, b.left);
              const overlapH = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
              if (overlapW > 2 && overlapH > 2) {
                collisions.push(
                  `${container.tagName}.${container.className}: "${kids[i].innerText.slice(0, 28)}" overlaps "${kids[j].innerText.slice(0, 28)}" (${Math.round(overlapW)}x${Math.round(overlapH)}px)`,
                );
              }
            }
          }
        }
        return collisions;
      }, selectorList);
    }

    // 2. Print layout geometric containment + sibling overlap checks + PDF export
    await page.setViewportSize({ width: 1100, height: 1460 });
    await visit("print");
    const printBoundsIssues = await page.evaluate(() => {
      const issues = [];
      for (const part of document.querySelectorAll(
        "article, article .step, article .answer, article .pagehead, article .rows",
      )) {
        const r = part.getBoundingClientRect();
        for (const node of part.children) {
          const a = node.getBoundingClientRect();
          if (
            a.top < r.top - 1.5 ||
            a.bottom > r.bottom + 1.5 ||
            a.left < r.left - 1.5 ||
            a.right > r.right + 1.5 ||
            node.scrollHeight > node.clientHeight + 2 ||
            node.scrollWidth > node.clientWidth + 2
          ) {
            issues.push([
              part.tagName + "." + part.className,
              node.innerText.slice(0, 50),
              Math.round(node.scrollHeight - node.clientHeight),
              Math.round(node.scrollWidth - node.clientWidth),
            ]);
          }
        }
      }
      return issues;
    });
    NodeAssert.deepEqual(printBoundsIssues, [], "Print bounds overflow: " + JSON.stringify(printBoundsIssues));

    const printOverlaps = await checkSiblingOverlaps(
      "article, article .rows, article .step, article .step > div, article .answer",
    );
    NodeAssert.deepEqual(printOverlaps, [], "Print sibling overlap: " + JSON.stringify(printOverlaps));

    const pdfPath = NodePath.resolve("guides/" + slug + ".pdf");
    if (process.argv.includes("--print")) {
      await page.pdf({
        path: pdfPath,
        preferCSSPageSize: true,
        printBackground: true,
        tagged: true,
      });
      console.log("Wrote PDF:", pdfPath);
    }

    if (NodeFS.existsSync(pdfPath)) {
      const pdfInfoOut = NodeChild.execFileSync("pdfinfo", [pdfPath], { encoding: "utf8" });
      const pagesMatch = pdfInfoOut.match(/Pages:\s+(\d+)/);
      NodeAssert.equal(Number(pagesMatch?.[1]), 6, "Expected exactly 6 pages in PDF");
      // Render all 6 PDF pages to PNG in evals/results/qa/ for visual inspection
      for (const f of NodeFS.readdirSync(out)) {
        if (f.startsWith("pdf-page-")) NodeFS.rmSync(NodePath.join(out, f));
      }
      NodeChild.execFileSync("pdftoppm", [
        "-png",
        "-r",
        "110",
        pdfPath,
        NodePath.join(out, "pdf-page"),
      ]);
      const renderedPages = NodeFS.readdirSync(out).filter((f) => f.startsWith("pdf-page-"));
      NodeAssert.equal(renderedPages.length, 6, "pdftoppm did not emit 6 page PNGs");
      console.log("PASS PDF post-export checks: 6 pages verified via pdfinfo + pdftoppm");
    }

    const htmlIdsCache = new Map();
    async function getHtmlIds(filePath) {
      if (!htmlIdsCache.has(filePath)) {
        const html = NodeFS.readFileSync(filePath, "utf8");
        const ids = await page.evaluate((markup) => {
          const doc = new DOMParser().parseFromString(markup, "text/html");
          return Array.from(doc.querySelectorAll("[id]"), (el) => el.id);
        }, html);
        htmlIdsCache.set(filePath, new Set(ids));
      }
      return htmlIdsCache.get(filePath);
    }

    async function verifyPageLinks(pageKey) {
      const links = await page.locator("a").evaluateAll((as) => as.map((a) => a.href));
      for (const link of links) {
        if (!link.startsWith("file://")) continue;
        const hashIdx = link.indexOf("#");
        const baseHref = hashIdx === -1 ? link : link.slice(0, hashIdx);
        const rawFragment = hashIdx === -1 ? "" : link.slice(hashIdx + 1);
        const targetPath = NodeURL.fileURLToPath(baseHref);
        NodeAssert.ok(NodeFS.existsSync(targetPath), `Broken link on ${pageKey}.html: ${link}`);
        if (rawFragment.length > 0 && targetPath.endsWith(".html")) {
          const fragment = decodeURIComponent(rawFragment);
          const ids = await getHtmlIds(targetPath);
          NodeAssert.ok(
            ids.has(fragment),
            `Broken fragment target on ${pageKey}.html: ${link} (#${fragment} missing in ${NodePath.basename(targetPath)})`,
          );
        }
      }
    }

    // 3. Desktop (1440x900) and Mobile (390x844) browser QA across index, 6 chapters, and start.html
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
    ]) {
      await page.setViewportSize({ width, height });

      // Check index + 6 chapter pages
      for (const lesson of [null, ...lessons]) {
        const key = lesson?.[0] ?? "index";
        await visit(key);

        await verifyPageLinks(key);

        // Check video playback if MP4 exists locally
        const videoSrc = await page.locator("video").getAttribute("src");
        if (videoSrc && NodeFS.existsSync(NodePath.resolve("guides", videoSrc))) {
          const video = page.locator("video");
          await video.evaluate((v) => {
            v.muted = true;
            return v.play();
          });
          await page.waitForFunction(() => document.querySelector("video").currentTime > 0.08);
          const [duration, res] = await video.evaluate((v) => {
            v.pause();
            return [v.duration, v.videoWidth];
          });
          NodeAssert.ok(
            Math.abs(duration - (lesson ? 18 : 108)) < 0.15 && res === 1920,
            `Unexpected video duration/width on ${key}.html: ${duration}s ${res}px`,
          );
          await video.evaluate((v) => {
            v.currentTime = 0;
          });
        }

        if (lesson) {
          NodeAssert.equal(await page.locator(".step").count(), 3);
          const answers = page.locator(".quiz button");
          for (const choice of [1 - lesson[8], lesson[8]]) {
            await answers.nth(choice).click();
            NodeAssert.ok(
              (await page.locator("[role=status]").innerText()).startsWith(
                choice === lesson[8] ? "Correct." : "Try again.",
              ),
            );
          }
        } else {
          NodeAssert.equal(await page.locator(".card").count(), 6);
        }

        const pageOverlaps = await checkSiblingOverlaps(
          "header, nav, .hero, .grid, .step, .actions, .quiz, footer",
        );
        NodeAssert.deepEqual(
          pageOverlaps,
          [],
          `Sibling overlap on ${key}.html @ ${width}x${height}: ${JSON.stringify(pageOverlaps)}`,
        );

        NodeAssert.ok(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
          `Horizontal overflow on ${key}.html @ ${width}x${height}`,
        );

        await page.evaluate(() => window.scrollTo(0, 0));
        await page.screenshot({
          fullPage: true,
          path: NodePath.join(out, `${key}-${width}.jpg`),
          quality: 84,
        });
      }

      // Check interactive offline 48-tool index (start.html)
      await visit("start");
      await verifyPageLinks("start");
      const search = page.locator("#find");
      const visibleTools = page.locator(".catalog li:not([hidden])");
      NodeAssert.equal(await visibleTools.count(), toolsManifest.toolCount);
      await search.fill("encryptNip44");
      NodeAssert.equal(await visibleTools.count(), 1);
      await search.fill("no-such-nostr-tool-xyz");
      NodeAssert.equal(await visibleTools.count(), 0);
      await search.fill("");
      NodeAssert.equal(await visibleTools.count(), toolsManifest.toolCount);

      const startOverlaps = await checkSiblingOverlaps("header, nav, .catalog, .search-bar, footer");
      NodeAssert.deepEqual(
        startOverlaps,
        [],
        `Sibling overlap on start.html @ ${width}x${height}: ${JSON.stringify(startOverlaps)}`,
      );
      NodeAssert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        `Horizontal overflow on start.html @ ${width}x${height}`,
      );
      await page.screenshot({
        fullPage: true,
        path: NodePath.join(out, `start-${width}.jpg`),
        quality: 84,
      });

      console.log(`PASS Ardia ${width}x${height}: index, 6 chapters, start.html (48 tools), zero overlaps, zero overflow`);
    }

    NodeAssert.deepEqual(errors, [], "Browser console/page errors: " + JSON.stringify(errors));
  } finally {
    if (proc.exitCode === null && proc.kill()) {
      await NodeEvents.once(proc, "exit");
    }
  }
} finally {
  NodeFS.rmSync(profile, { recursive: true, force: true });
}

// 4. Verify rendered 1080p film & 6 chapters via chapters.mjs --check (ffprobe + ffmpeg decode + silencedetect)
const masterMp4 = NodePath.resolve("guides/video/out/nostr-agent-interface.mp4");
if (NodeFS.existsSync(masterMp4)) {
  NodeChild.execFileSync(process.execPath, ["guides/video/chapters.mjs", "--check"], {
    stdio: "inherit",
  });
}
