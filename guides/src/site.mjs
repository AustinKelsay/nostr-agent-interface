import * as NodeFS from "node:fs";

const read = (f) => JSON.parse(NodeFS.readFileSync(f, "utf8"));
const write = (file, data) =>
  NodeFS.writeFileSync("guides/" + file, data.trim() + "\n");

const { meta, lessons, prep } = read("guides/src/lessons.json");
const proof = read("guides/fixtures/proof.json");
const toolsManifest = read("artifacts/tools.json");

const [name, slug, hero, summary, accent, mid, dark, gold, source, practice] =
  meta;

const esc = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

// Format CLI flags (--foo-bar) inside prose so flags never break mid-flag
function prose(str) {
  return esc(str).replace(
    /(^|[\s(])(--[a-z][a-z0-9-]*)/gi,
    '$1<code class="flag">$2</code>',
  );
}

const num = (i) => String(i + 1).padStart(2, "0");
const sample = (s) => proof[s[3]];
const title = (s) => '<span class="label">' + esc(s) + "</span>";
const anchor = (url, label, cls = "") =>
  '<a class="' + cls + '" href="' + url + '">' + esc(label) + "</a>";

const pdf = anchor(slug + ".pdf", "PDF ↗");
const lab = anchor("start.html", practice + " ↗");

const top =
  "<header>" +
  anchor("index.html", name, "brand") +
  "<nav>" +
  anchor("index.html#chapters", "Chapters") +
  lab +
  pdf +
  anchor("../evals/report.md", "Eval report") +
  "</nav></header>";

const bottom =
  "<footer>" +
  anchor("index.html", name + " / Field guide") +
  anchor("README.md", "Text edition") +
  anchor("start.html", practice + " ↗") +
  anchor("../evals/report.md", "Eval report") +
  "</footer>";

const doc = (heading, body) =>
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>' +
  esc(heading) +
  " · " +
  esc(name) +
  '</title><link rel="stylesheet" href="src/guide.css"><style>:root{--ink:' +
  dark +
  ";--deep:" +
  mid +
  ";--accent:" +
  accent +
  ";--warm:" +
  gold +
  '}</style><script src="src/guide.js" defer></script></head><body>' +
  body +
  "</body></html>";

function intro(heading, desc, j) {
  const full = j === undefined;
  const key = full ? slug : lessons[j][0];
  const poster = lessons[j ?? 0][0];
  const film = "video/out/" + key + ".mp4";
  return (
    '<section class="hero"><div>' +
    title(
      full
        ? source + "   /   Field guide"
        : source + "   /   " + num(j) + " of 06",
    ) +
    "<h1>" +
    esc(heading) +
    "</h1><p>" +
    prose(desc) +
    '</p><div class="actions">' +
    anchor(
      full ? lessons[0][0] + ".html" : "#steps",
      full ? "Start chapter 01  →" : "Follow the steps  ↓",
      "solid",
    ) +
    anchor(film, "Open film ↗") +
    '</div></div><figure><video controls playsinline preload="metadata" aria-label="' +
    esc(heading) +
    '" poster="video/' +
    poster +
    '.jpg" src="' +
    film +
    '"></video><figcaption>' +
    title(full ? "Complete film   /   01:48" : "Task film   /   00:18") +
    "<span>Instrumental score · All steps on screen</span></figcaption></figure></section>"
  );
}

function still(s) {
  const p = sample(s);
  if (p.image) {
    return (
      '<a class="capture" href="assets/' +
      p.image +
      '"><img src="assets/' +
      p.image +
      '" alt="' +
      esc(s[0] + ". " + s[1]) +
      '"></a>'
    );
  }
  return (
    '<div class="terminal">' +
    title(p.tag) +
    "<strong>" +
    esc(p.top) +
    "</strong>" +
    p.lines
      .map(
        (x, i) =>
          '<pre><code class="' +
          (i === p.mark ? "mark" : "") +
          '">' +
          esc(x) +
          "</code></pre>",
      )
      .join("") +
    "</div>"
  );
}

// Wrap --flag tokens inside command code blocks so flags never break mid-flag across lines
function formatCmd(str) {
  return esc(str).replace(
    /(^|[\s(])(--[a-z][a-z0-9-]*)/gi,
    '$1<span class="tok-flag">$2</span>',
  );
}

function step(s, i, print = false) {
  const p = sample(s);
  const cmd = p.command
    ? '<div class="command"><pre><code>' +
      formatCmd(p.command) +
      "</code></pre>" +
      (print ? "" : '<button type="button">Copy command</button>') +
      "</div>"
    : "";
  return (
    '<section class="step"><div>' +
    title("Step " + num(i)) +
    "<h3>" +
    esc(s[0]) +
    "</h3><p>" +
    prose(s[2]) +
    "</p>" +
    cmd +
    "</div><figure>" +
    still(s) +
    (print
      ? ""
      : "<figcaption>" +
        prose(s[1]) +
        (p.image ? " · Open diagram to enlarge" : "") +
        "</figcaption>") +
    "</figure></section>"
  );
}

const how =
  "<aside>" +
  title("Before you begin") +
  "<p>" +
  prose(prep) +
  "</p>" +
  lab +
  "</aside>";

const cards = lessons
  .map(
    ([key, h, d], j) =>
      '<a class="card" href="' +
      key +
      '.html"><div class="art" style="background-image:url(video/' +
      key +
      '-art.jpg)"></div><div>' +
      title("Chapter " + num(j) + "    /    18 s") +
      "<h3>" +
      esc(h) +
      " ↗</h3><p>" +
      prose(d) +
      "</p></div></a>",
  )
  .join("");

write(
  "index.html",
  doc(
    "Field guide",
    top +
      '<main id="collection">' +
      intro(hero, summary) +
      '<section id="chapters"><h2>Six end-to-end chapters</h2><div class="grid">' +
      cards +
      "</div></section>" +
      how +
      "</main>" +
      bottom,
  ),
);

// Build offline searchable 48-tool interactive index (start.html)
const sortedTools = [...toolsManifest.tools].sort((a, b) =>
  a.name.localeCompare(b.name),
);
const toolItemsHtml = sortedTools
  .map((t) => {
    const req = t.inputSchema?.required?.length
      ? t.inputSchema.required.join(", ")
      : "none";
    const props = Object.keys(t.inputSchema?.properties ?? {}).join(", ");
    const searchKey = `${t.name} ${t.description ?? ""} ${req} ${props}`.toLowerCase();
    return (
      '<li data-search="' +
      esc(searchKey) +
      '"><span class="tool-name">' +
      esc(t.name) +
      '</span><span class="tool-desc">' +
      esc(t.description ?? "") +
      '</span><span class="tool-req">Required · ' +
      esc(req) +
      "</span></li>"
    );
  })
  .join("");

write(
  "start.html",
  doc(
    "48-tool offline index",
    top +
      '<main><section class="catalog-head">' +
      title("Offline catalog · artifacts/tools.json") +
      "<h1>Search all " +
      sortedTools.length +
      " Nostr tools</h1><p>Filter by tool name, description, or required schema field completely offline. Pass kebab-case flags on the CLI (such as <code class=\"flag\">--target-type</code>) or camelCase keys inside JSON payloads and MCP calls.</p>" +
      '<div class="search-bar"><label class="label" for="find">Filter tools</label><input id="find" type="search" placeholder="e.g. encryptNip44, queryEvents, relays, pubkey..." autocomplete="off"><span id="match-count" class="search-count">' +
      sortedTools.length +
      " of " +
      sortedTools.length +
      ' tools</span></div></section><ul class="catalog">' +
      toolItemsHtml +
      "</ul></main>" +
      bottom,
  ),
);

let printHtml = "";
let md =
  "# " +
  name +
  " · " +
  hero +
  "\n\n" +
  summary +
  "\n\n[Visual guide](index.html) · [48-tool index](start.html) · [Print layout](print.html) · [Production notes](video/production.md) · [Eval report](../evals/report.md)\n\n" +
  prep +
  "\n\n" +
  lessons
    .map(([key, h], i) => `${num(i)}. [${h}](${key}.html)`)
    .join("\n") +
  "\n";

let shots = "";

for (const [j, [key, h, d, q, a, b, why, steps, right]] of lessons.entries()) {
  const quiz =
    '<section class="quiz" data-right="' +
    right +
    '" data-answer="' +
    esc(why) +
    '">' +
    title("Quick check") +
    "<h2>" +
    esc(q) +
    '</h2><div class="actions">' +
    [a, b]
      .map(
        (label) =>
          '<button aria-pressed="false" type="button">' +
          esc(label) +
          "</button>",
      )
      .join("") +
    '</div><p role="status" aria-live="polite"></p><noscript>' +
    esc([a, b][right] + ". " + why) +
    "</noscript></section>";

  const prev = j
    ? anchor(lessons[j - 1][0] + ".html", "← " + lessons[j - 1][1])
    : anchor("index.html", "← All chapters");
  const next =
    j < lessons.length - 1
      ? anchor(lessons[j + 1][0] + ".html", lessons[j + 1][1] + " →")
      : anchor("start.html", practice + " →");

  write(
    key + ".html",
    doc(
      h,
      top +
        "<main>" +
        intro(h, d, j) +
        '<div id="steps">' +
        how +
        steps.map((s, i) => step(s, i)).join("") +
        "</div>" +
        quiz +
        '<nav class="pager">' +
        prev +
        next +
        "</nav></main>" +
        bottom,
    ),
  );

  const printLead =
    j === 0
      ? d +
        " Prerequisites: run npm ci && npm run build first; export NOSTR_PRIVKEY, NOSTR_PUBKEY, and NOSTR_NPUB from Ch 02's createKeypair (and ALICE_KEY/ALICE_NPUB, BOB_KEY/BOB_NPUB, CAROL_KEY for Ch 05)."
      : d;
  printHtml +=
    '<article><div class="pagehead">' +
    title(name + "   /   " + source) +
    title(num(j) + "   /   06") +
    "</div><h2>" +
    esc(h) +
    "</h2><p>" +
    prose(printLead) +
    '</p><div class="rows">' +
    steps.map((s, i) => step(s, i, true)).join("") +
    '</div><div class="answer"><strong>' +
    prose(q) +
    "</strong><p>" +
    prose([a, b][right] + ". " + why) +
    "</p></div></article>";

  md +=
    "\n## " +
    num(j) +
    " · " +
    h +
    "\n\n" +
    d +
    "\n";

  for (const [i, s] of steps.entries()) {
    const p = sample(s);
    const tick = "```";
    md +=
      "\n### " +
      (i + 1) +
      ". " +
      s[0] +
      "\n\n" +
      s[2] +
      "\n\n" +
      (p.image
        ? "![" + s[1] + "](assets/" + p.image + ")"
        : tick +
          "sh\n" +
          p.command +
          "\n" +
          tick +
          "\n\nCaptured output · " +
          p.tag +
          "\n\n" +
          tick +
          "text\n" +
          [p.top, ...p.lines].join("\n") +
          "\n" +
          tick) +
      "\n";

    const f = (j * 3 + i) * 144;
    shots += `| ${f}–${f + 144} | ${h} | ${s[0]} | ${s[3]} |\n`;
  }

  md += `\n**${q}** ${[a, b][right]}. ${why}\n`;
}

write(
  "print.html",
  doc("Print edition", '<main class="paper">' + printHtml + "</main>"),
);

write(
  "README.md",
  md +
    "\n---\n\n[48-tool interactive index](start.html) · [Video production & rebuild notes](video/production.md) · [Hermetic eval report](../evals/report.md)",
);

write(
  "video/shots.md",
  `# ${name} shot list\n\n24 fps (2,592 frames, 108 seconds). Ranges include the start frame and exclude the end frame. Source keys refer to [the live captured evidence](../fixtures/proof.json).\n\n| Frames | Chapter | Action | Source |\n| --- | --- | --- | --- |\n${shots}`,
);

console.log("Generated guides/index.html, 6 chapter pages, start.html (48 tools), print.html, README.md, and video/shots.md.");
