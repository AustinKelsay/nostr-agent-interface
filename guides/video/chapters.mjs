import * as NodeFS from "node:fs";
import * as NodeChildProcess from "node:child_process";

const {
  meta: [, slug],
  lessons,
} = JSON.parse(NodeFS.readFileSync("guides/src/lessons.json", "utf8"));

const movie = (name) => "guides/video/out/" + name + ".mp4";

function check(file, frames) {
  const probe = JSON.parse(
    NodeChildProcess.execFileSync(
      "ffprobe",
      ["-v", "error", "-show_streams", "-show_chapters", "-of", "json", file],
      { encoding: "utf8" },
    ),
  );
  const v = probe.streams.find((s) => s.codec_type === "video");
  const a = probe.streams.find((s) => s.codec_type === "audio");
  if (
    !v ||
    !a ||
    v.width !== 1920 ||
    v.height !== 1080 ||
    v.avg_frame_rate !== "24/1" ||
    Number(v.nb_frames) !== frames ||
    Math.abs(Number(a.duration) - frames / 24) > 0.08 ||
    a.codec_name !== "aac" ||
    v.codec_name !== "h264"
  ) {
    throw new Error(`Stream metadata mismatch for ${file}`);
  }
  if (
    frames === 2592 &&
    (probe.chapters.length !== 6 ||
      probe.chapters.some(
        (chapter, i) =>
          chapter.tags.title !== lessons[i][1] ||
          Number(chapter.start_time) !== i * 18,
      ))
  ) {
    throw new Error(`Chapter markers mismatch for ${file}`);
  }

  // Full strict decode check
  NodeChildProcess.execFileSync("ffmpeg", [
    "-v",
    "error",
    "-xerror",
    "-i",
    file,
    "-map",
    "0:v",
    "-map",
    "0:a",
    "-f",
    "null",
    "-",
  ]);

  // Verify no unintended >2.0s silence intervals (including opening/closing silence) in the master audio track
  if (frames === 2592) {
    const silenceResult = NodeChildProcess.spawnSync(
      "ffmpeg",
      ["-i", file, "-af", "silencedetect=n=-45dB:d=2.0", "-f", "null", "-"],
      { encoding: "utf8" },
    );
    if (silenceResult.error) {
      throw new Error(
        `Failed to run ffmpeg silencedetect on ${file}: ${silenceResult.error.message}`,
      );
    }
    if (silenceResult.status !== 0) {
      throw new Error(
        `ffmpeg silencedetect exited with status ${silenceResult.status} on ${file}:\n${silenceResult.stderr ?? ""}`,
      );
    }
    const silenceOut = silenceResult.stderr ?? "";
    if (/silence_start:\s*-?[0-9.]+|silence_duration:\s*[0-9.]+/.test(silenceOut)) {
      throw new Error(`Unexpected >2.0s silence interval detected in ${file}:\n${silenceOut}`);
    }
  }

  console.log("PASS", file, frames, "frames decoded, audio continuous");
}

check(movie(slug), 2592);

for (const [j, [key]] of lessons.entries()) {
  if (!process.argv.includes("--check")) {
    NodeChildProcess.execFileSync("ffmpeg", [
      "-v",
      "error",
      "-y",
      "-ss",
      String(j * 18),
      "-i",
      movie(slug),
      "-map",
      "0:v",
      "-map",
      "0:a",
      "-map_chapters",
      "-1",
      "-frames:v",
      "432",
      "-t",
      "18",
      "-c:v",
      "copy",
      "-c:a",
      "aac",
      "-af",
      "afade=t=in:d=0.12,afade=t=out:st=17.6:d=0.4",
      "-b:a",
      "192k",
      "-movflags",
      "+faststart",
      movie(key),
    ]);
  }
  check(movie(key), 432);
}
