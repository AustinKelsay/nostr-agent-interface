// Run from the repository root. Renders proof frames, poster JPGs, draft, or 1080p master MP4.
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeChildProcess from "node:child_process";
import * as NodeEvents from "node:events";
import * as NodePath from "node:path";

const fs = NodeFS;
const require = NodeModule.createRequire(new URL("../package.json", import.meta.url));
const { createCanvas, loadImage, GlobalFonts } = require("@napi-rs/canvas");

const read = (p) => JSON.parse(fs.readFileSync("guides/" + p, "utf8"));
const { meta, lessons } = read("src/lessons.json");
const proof = read("fixtures/proof.json");
const [product, slug, , , mint, mid, night, gold, source] = meta;

const mode = process.argv[2] || "proof";
const scale = mode === "draft" ? 1 / 3 : 1;
const fps = mode === "draft" ? 12 : 24;
const width = Math.round(1920 * scale);
const height = Math.round(1080 * scale);

const posterDir = "guides/video/";
const outDir = "guides/video/out/";
const temp = "evals/results/qa/";
fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync(temp, { recursive: true });

const VIDEO_DURATION_SEC = 108;
const scorePath = process.env.SCORE_PATH || "guides/video/score.m4a";
if (!fs.existsSync(scorePath)) {
  throw new Error(
    `Missing instrumental score at ${scorePath}. Supply an audio track (>= ${VIDEO_DURATION_SEC}s) via SCORE_PATH=/path/to/score.m4a or place it at guides/video/score.m4a.`,
  );
}

function validateScoreAudio(filePath) {
  const probe = JSON.parse(
    NodeChildProcess.execFileSync(
      "ffprobe",
      ["-v", "error", "-select_streams", "a:0", "-show_streams", "-show_format", "-of", "json", filePath],
      { encoding: "utf8" },
    ),
  );
  const audioStream = (probe.streams ?? [])[0];
  if (!audioStream) {
    throw new Error(`Score file ${filePath} does not contain an audio stream.`);
  }
  const duration = Number(audioStream.duration ?? probe.format?.duration);
  if (!Number.isFinite(duration) || duration < VIDEO_DURATION_SEC) {
    throw new Error(
      `Score at ${filePath} is too short (${Number.isFinite(duration) ? duration.toFixed(2) + "s" : "unknown"}); must be at least ${VIDEO_DURATION_SEC}s.`,
    );
  }
  return { duration, codecName: audioStream.codec_name ?? "" };
}

const scoreMeta = validateScoreAudio(scorePath);

for (const f of ["Sans", "Mono"]) {
  if (!GlobalFonts.registerFromPath("guides/assets/" + f + ".ttf", "Field" + f)) {
    throw new Error("Failed to register font " + f);
  }
}

for (const [k, p] of Object.entries(proof)) {
  if (k === "meta") continue;
  if (p.image) p.picture = await loadImage("guides/assets/" + p.image);
}

// Extract real PCM audio RMS envelope (48 bins/sec across 108s) so waveform reflects actual score energy
function extractAudioEnvelope(filePath, binsPerSec = 48) {
  const sampleRate = 2400;
  const raw = NodeChildProcess.execFileSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-t",
      String(VIDEO_DURATION_SEC),
      "-i",
      filePath,
      "-map",
      "0:a:0",
      "-ac",
      "1",
      "-ar",
      String(sampleRate),
      "-f",
      "f32le",
      "-",
    ],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  const floats = new Float32Array(raw.buffer, raw.byteOffset, Math.floor(raw.byteLength / 4));
  const samplesPerBin = Math.max(1, Math.floor(sampleRate / binsPerSec));
  const totalBins = Math.ceil(floats.length / samplesPerBin);
  const env = new Float32Array(totalBins);
  let peak = 1e-6;
  for (let b = 0; b < totalBins; b++) {
    let sumSq = 0;
    const start = b * samplesPerBin;
    const end = Math.min(floats.length, start + samplesPerBin);
    for (let i = start; i < end; i++) {
      sumSq += floats[i] * floats[i];
    }
    const rms = Math.sqrt(sumSq / Math.max(1, end - start));
    env[b] = rms;
    if (rms > peak) peak = rms;
  }
  for (let b = 0; b < totalBins; b++) {
    env[b] = Math.min(1, env[b] / peak);
  }
  return { env, binsPerSec };
}

const audioEnv = extractAudioEnvelope(scorePath, 48);

const canvas = createCanvas(width, height);
const c = canvas.getContext("2d");
c.scale(scale, scale);

const { sin, cos, PI } = Math;
const twopi = 2 * PI;
const clip = (v) => Math.max(0, Math.min(1, v));
const ease = (v) => 1 - (1 - clip(v)) ** 4;
const smooth = (v) => clip(v) ** 2 * (3 - 2 * clip(v));
const num = (n) => String(n).padStart(2, "0");

function rect(x, y, w, h, color, r = 0) {
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  c.fillStyle = color;
  c.fill();
}

function word(text, x, y, size, color = "#ffffff", face = "Sans", max = 1700) {
  c.font = size + "px Field" + face;
  const measured = c.measureText(text).width;
  if (measured > max) {
    c.font = (size * max) / measured + "px Field" + face;
  }
  c.fillStyle = color;
  c.fillText(text, x, y);
}

// Word-boundary wrap: never breaks mid-word unless a single unspaced token exceeds max width
function wrap(text, size, w, face = "Sans") {
  c.font = size + "px Field" + face;
  const rows = [];
  let line = "";
  for (const token of text.split(/\s+/)) {
    if (!token) continue;
    const candidate = line ? line + " " + token : token;
    if (c.measureText(candidate).width <= w) {
      line = candidate;
      continue;
    }
    if (line) {
      rows.push(line);
      line = "";
    }
    if (c.measureText(token).width <= w) {
      line = token;
    } else {
      // Only break inside a single overlong token (e.g., long bech32/hex string)
      let chunk = "";
      for (const ch of token) {
        if (c.measureText(chunk + ch).width > w && chunk) {
          rows.push(chunk);
          chunk = ch;
        } else {
          chunk += ch;
        }
      }
      line = chunk;
    }
  }
  if (line) rows.push(line);
  return rows;
}

function circle(x, y, r, fill) {
  c.beginPath();
  c.arc(x, y, r, 0, twopi);
  c.fillStyle = fill;
  c.fill();
}

function line(x, y, X, Y, color, w) {
  c.strokeStyle = color;
  c.lineWidth = w;
  c.beginPath();
  c.moveTo(x, y);
  c.lineTo(X, Y);
  c.stroke();
}

function stroke(color, w) {
  c.strokeStyle = color;
  c.lineWidth = w;
  c.stroke();
}

// Generative orbital relay topology artwork for chapter covers & chapter cards
function art(index, time) {
  const v = index * 0.65 + time * 0.28;
  c.save();
  c.translate(1400, 523);
  const glow = c.createRadialGradient(0, 0, 30, 0, 0, 640);
  glow.addColorStop(0, mid);
  glow.addColorStop(1, night);
  rect(-660, -550, 1320, 1140, glow);

  c.rotate(-0.55 + v * 0.14);
  for (let j = 0; j < 78; j++) {
    const a = (j / 78) * twopi;
    const x = 280 * cos(a);
    const y = 204 * sin(a);
    c.beginPath();
    c.ellipse(
      x,
      y,
      158 + 48 * sin(a * 3 + v),
      102 + 30 * cos(a * 3 - v),
      a + v,
      0,
      twopi,
    );
    stroke(
      j % 13 === 0 ? "#ffffff" : j < 39 ? mint + "aa" : gold + "b5",
      j % 13 === 0 ? 3.0 : 1.75,
    );
  }
  circle(280 * cos(v), 204 * sin(v), 12, "#ffffff");
  c.restore();
}

function headline(text, x, y, size, w, color, t) {
  const rows = wrap(text, size, w);
  for (const [m, row] of rows.entries()) {
    const v = ease((t - m * 0.045) / 0.52);
    c.save();
    c.globalAlpha *= 0.22 + v * 0.78;
    word(row, x, y + size * 1.12 * m + 28 * (1 - v), size, color, "Sans", w);
    c.restore();
  }
  return rows.length;
}

function topper(j, lesson) {
  word(product, 100, 100, 38, mint);
  word(
    "FIELD GUIDE   /   " + num(j + 1) + "   " + lesson[1].toUpperCase(),
    100,
    170,
    24,
    "#d2d6e4",
    "Mono",
    1280,
  );
  word(source.toUpperCase(), 1435, 100, 24, "#edecef", "Mono", 385);
  line(100, 206, 1820, 206, "#ffffff38", 2);
}

function cover(j, time) {
  const chapter = lessons[j];
  rect(0, 0, 1920, 1080, night);
  art(j, time);
  const grad = c.createLinearGradient(780, 0, 1120, 0);
  grad.addColorStop(0, night);
  grad.addColorStop(1, night + "00");
  rect(720, 0, 420, 1080, grad);
  word(product, 106, 130, 48, mint);
  word("CHAPTER   " + num(j + 1) + "   /   06", 110, 316, 32, gold, "Mono");
  const n = headline(chapter[1], 102, 460, 86, 860, "#ffffff", time + 0.17);
  rect(
    110,
    460 + 100 * (n - 1) + 74,
    120 * ease((time + 0.15) * 2),
    9,
    mint,
    5,
  );
  word(source.toUpperCase(), 110, 956, 28, mint, "Mono");
}

function drawDiagramPanel(p, x, y, w, h, t) {
  const im = p.picture;
  // Smooth subtle zoom-in settling at 1.0x so full diagram stays legible and uncropped
  const zoom = 1.04 - 0.04 * smooth((t - 0.05) / 1.4);
  const pad = 12;
  const boxW = w - pad * 2;
  const boxH = h - pad * 2;
  const scaleFit = Math.min(boxW / im.width, boxH / im.height) * zoom;
  const dw = im.width * scaleFit;
  const dh = im.height * scaleFit;
  const dx = x + (w - dw) / 2;
  const dy = y + (h - dh) / 2;

  c.save();
  c.beginPath();
  c.roundRect(x + 8, y + 8, w - 16, h - 16, 24);
  c.clip();
  rect(x + 8, y + 8, w - 16, h - 16, "#121024");
  c.drawImage(im, dx, dy, dw, dh);
  c.restore();
}

function drawTranscriptPanel(p, t) {
  const top = p.top;
  const s = top.length > 42 ? 40 : 48;
  const heading = wrap(top, s, 880);
  const rows = [];
  for (let i = 0; i < p.lines.length; i++) {
    for (const part of wrap(p.lines[i], 28, 880, "Mono")) {
      rows.push([part, i]);
    }
  }
  const pitch = rows.length > 6 ? 38 : 46;
  const blockH = heading.length * s * 1.18 + rows.length * pitch + 76;
  const y = 612 - blockH * 0.5;
  word(p.tag.toUpperCase(), 856, 326, 23, gold, "Mono", 900);
  heading.forEach((v, i) => {
    const reveal = ease((t + 0.1 - i * 0.08) / 0.85);
    c.save();
    c.globalAlpha *= 0.25 + 0.75 * reveal;
    word(v, 856, y + 48 + i * s * 1.18, s, "#ffffff", "Sans", 900);
    c.restore();
  });
  const start = y + heading.length * s * 1.18 + 44;
  line(856, start - 12, 1758, start - 12, "#ffffff40", 1.5);
  for (const [i, [v, m]] of rows.entries()) {
    const pulse = ease((t - 0.18 - i * 0.12) / 0.44);
    c.save();
    c.globalAlpha *= pulse;
    if (m === p.mark) rect(856, start + 10 + i * pitch, 6, 30, mint, 3);
    word(
      v,
      880 + 26 * (1 - pulse),
      start + 34 + i * pitch,
      28,
      m === p.mark ? mint : "#dce1e6",
      "Mono",
      884,
    );
    c.restore();
  }
  if (start + rows.length * pitch > 916 || y < 296) {
    throw new Error("Transcript overflow for " + p.tag);
  }
}

// Real PCM audio-reactive spectrum/waveform bars sampled around global timestamp s
function drawAudioWaveform(s, localT) {
  const barCount = 54;
  const centerBin = Math.floor(s * audioEnv.binsPerSec);
  c.save();
  c.translate(104, 898);
  for (let a = 0; a < barCount; a++) {
    const binIdx = Math.max(
      0,
      Math.min(audioEnv.env.length - 1, centerBin - Math.floor(barCount / 2) + a),
    );
    const amp = audioEnv.env[binIdx];
    const u = a / barCount;
    const taper = 0.35 + 0.65 * Math.sin(u * PI);
    const ext = 4 + amp * taper * 34;
    line(
      10 * a,
      -ext,
      10 * a,
      ext,
      u < clip(localT / 5.5) ? mint : mint + "48",
      3.2,
    );
  }
  c.restore();
}

function scene(j, i, t, globalS) {
  const lesson = lessons[j];
  const step = lesson[7][i];
  const p = proof[step[3]];
  const enter = ease(t / 0.62);

  rect(0, 0, 1920, 1080, night);
  const light = c.createRadialGradient(1375, 400, 10, 1375, 400, 1200);
  light.addColorStop(0, mid);
  light.addColorStop(1, night);
  rect(0, 0, 1920, 1080, light);
  topper(j, lesson);

  for (let n = 0; n < 3; n++) {
    circle(124 + n * 64, 308, 20, n === i ? mint : "#ffffff20");
    word(
      String(n + 1),
      117 + n * 64,
      316,
      22,
      n === i ? night : "#eef1f5",
      "Mono",
    );
  }

  const count = headline(step[0], 98, 434, 64, 626, "#ffffff", t);
  const bottom = 434 + (count - 1) * 74;
  const rows = wrap(step[1], 38, 608);
  if (bottom + 92 + (rows.length - 1) * 52 > 860) {
    throw new Error("Caption overflow for " + step[0]);
  }
  for (const [k, row] of rows.entries()) {
    word(row, 102, bottom + 92 + (1 - enter) * 26 + k * 52, 38, mint, "Sans", 614);
  }

  // Right evidence panel (diagram or captured CLI/MCP terminal card)
  c.save();
  c.translate((1 - enter) * 52, 0);
  rect(786, 260, 1038, 678, mint + "48", 35);
  rect(788, 262, 1034, 674, "#101319", 33);
  if (p.picture) {
    drawDiagramPanel(p, 792, 266, 1026, 666, t);
  } else {
    drawTranscriptPanel(p, t);
  }
  c.restore();

  if (bottom + 92 + (rows.length - 1) * 52 < 832) {
    drawAudioWaveform(globalS, t);
  }

  if (p.picture) {
    const move = ease((t - 0.12) / 1.4);
    const w = 72 + 64 * move;
    for (const a of [-1, 1]) {
      const x = a < 0 ? 784 : 1826;
      const y = a < 0 ? 258 : 940;
      line(x, y, x - a * w, y, mint, 5);
      line(x, y, x, y - a * 44, mint, 5);
    }
  }
}

function frame(s) {
  const j = Math.min(5, Math.floor(s / 18));
  const local = s - j * 18;
  const i = Math.floor(local / 6);
  const t = local - i * 6;
  const delay = i === 0 ? 1.65 : 0;

  if (t >= delay) scene(j, i, t - delay, s);
  else cover(j, t);

  if (i === 0 && t >= delay && t < delay + 0.55) {
    c.save();
    c.beginPath();
    c.rect(0, 0, 1920 * (1 - smooth((t - delay) / 0.55)), 1080);
    c.clip();
    cover(j, t);
    c.restore();
  }
  if (i !== 0 && t < 0.43) {
    const x = 1920 * smooth(t / 0.43);
    c.save();
    c.beginPath();
    c.rect(x, 0, 1920 - x, 1080);
    c.clip();
    scene(j, i - 1, 6 + t, s);
    c.restore();
    rect(x, 0, 7, 1080, mint);
  }

  for (let k = 0; k < 6; k++) {
    rect(105 + k * 289, 1011, 269, 6, "#ffffff30", 3);
    const progress = clip((s - k * 18) / 18);
    if (progress) rect(105 + k * 289, 1011, 269 * progress, 6, mint, 3);
  }

  if (s > 107.42) {
    rect(0, 0, 1920, 1080, "rgba(0,0,0," + smooth((s - 107.42) / 0.58) + ")");
  }
}

function jpg(dest, quality = 90) {
  fs.writeFileSync(dest, canvas.toBuffer("image/jpeg", quality));
}

if (mode === "proof") {
  for (let j = 0; j < 6; j++) {
    rect(0, 0, 1920, 1080, night);
    art(j, 1.2);
    const card = createCanvas(640, 640);
    card.getContext("2d").drawImage(canvas, 910, 32, 980, 980, 0, 0, 640, 640);
    fs.writeFileSync(
      posterDir + lessons[j][0] + "-art.jpg",
      card.toBuffer("image/jpeg", 88),
    );
    cover(j, 1.2);
    jpg(posterDir + lessons[j][0] + ".jpg", 86);
    for (let i = 0; i < 3; i++) {
      frame(j * 18 + i * 6 + 4.5);
      jpg(temp + "frame-" + num(3 * j + i) + ".jpg", 88);
    }
  }
  console.log("Rendered 6 chapter posters, 6 card art thumbnails, and 18 proof frames.");
} else {
  const movie = mode === "draft" ? temp + "draft.mp4" : outDir + slug + ".mp4";
  const metaFile = temp + "chapters.ffmeta";
  fs.writeFileSync(
    metaFile,
    ";FFMETADATA1\n" +
      lessons
        .map(
          (l, j) =>
            "[CHAPTER]\nTIMEBASE=1/1000\nSTART=" +
            18000 * j +
            "\nEND=" +
            18000 * (j + 1) +
            "\ntitle=" +
            l[1] +
            "\n",
        )
        .join(""),
  );

  const canStreamCopyAudio =
    scoreMeta.codecName === "aac" && scoreMeta.duration <= VIDEO_DURATION_SEC + 0.04;
  const audioArgs = canStreamCopyAudio
    ? ["-c:a", "copy", "-t", String(VIDEO_DURATION_SEC), "-shortest"]
    : [
        "-c:a",
        "aac",
        "-ar",
        "48000",
        "-ac",
        "2",
        "-b:a",
        "192k",
        "-t",
        String(VIDEO_DURATION_SEC),
        "-shortest",
      ];

  const proc = NodeChildProcess.spawn(
    "ffmpeg",
    [
      "-v",
      "error",
      "-y",
      "-f",
      "rawvideo",
      "-pixel_format",
      "rgba",
      "-video_size",
      width + "x" + height,
      "-framerate",
      String(fps),
      "-i",
      "-",
      "-i",
      scorePath,
      "-f",
      "ffmetadata",
      "-i",
      metaFile,
      "-map",
      "0:v",
      "-map",
      "1:a:0",
      "-map_chapters",
      "2",
      "-c:v",
      "libx264",
      "-threads",
      "4",
      "-crf",
      mode === "draft" ? "25" : "18",
      "-pix_fmt",
      "yuv420p",
      "-preset",
      "veryfast",
      "-g",
      String(2 * fps),
      "-force_key_frames",
      "expr:gte(t,n_forced*6)",
      "-movflags",
      "+faststart",
      ...audioArgs,
      movie,
    ],
    { stdio: ["pipe", "inherit", "inherit"] },
  );

  const done = NodeEvents.once(proc, "exit");
  for (let f = 0; f < 108 * fps; f++) {
    frame(f / fps);
    if (!proc.stdin.write(canvas.data())) {
      await NodeEvents.once(proc.stdin, "drain");
    }
  }
  proc.stdin.end();
  const [code] = await done;
  if (code !== 0) throw new Error("ffmpeg encoder failed with exit code " + code);
  console.log("Rendered", movie, 108 * fps, "frames");
}
