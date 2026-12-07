#!/usr/bin/env node
/**
 * Gate for the turntable frame sequence produced by render-orbit.py.
 *
 * Zero dependencies (Node ESM, built-in modules only). It does not render anything: it checks
 * the artifacts -- the PNGs on disk, manifest.json and stats.json -- and a deterministic
 * re-render control that render-orbit.py measured.
 *
 *   node video/turntable/check-turntable.mjs --dir video/turntable/out/mic-v6a
 *   node video/turntable/check-turntable.mjs --dir video/turntable/out/mic-v6a --self-test
 *   node video/turntable/check-turntable.mjs --self-test          # synthetic data only
 *
 * Exit codes (fixed contract -- the code means one thing and only one thing):
 *   0  every check passed
 *   1  at least one check FAILED (the artifacts are wrong)
 *   2  could not measure: a required input is missing / unreadable (this is NOT a pass,
 *      and it is not a verdict about the frames either)
 */
import { createHash } from "node:crypto";
import {
  existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const HERE = dirname(fileURLToPath(import.meta.url));
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const BOARD_BAND = [0.15, 0.75];        // required "board占画面比例" band
const MIN_ADJACENT_DIFF = 0.15;         // luma units, 0-255: adjacent frames must differ
const BLACK_MEAN = 10;                  // a frame darker than this is "all black"
const BLACK_RATIO = 0.9;

const sha256 = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

/** PNG dimensions from the IHDR chunk, or null when the file is not a PNG. */
function pngSize(buf) {
  if (buf.length < 33 || !buf.subarray(0, 8).equals(PNG_SIG)) return null;
  if (buf.toString("ascii", 12, 16) !== "IHDR") return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

/** Every check on one run directory. Pure apart from reading files. */
function checkRun(dir) {
  const checks = [];
  const add = (id, desc, ok, detail) => checks.push({ id, desc, ok: !!ok, detail });
  const result = (extra) => ({ dir, checks, ...extra });

  const manifestPath = join(dir, "manifest.json");
  const statsPath = join(dir, "stats.json");
  const framesDir = join(dir, "frames");
  const previewPath = join(dir, "preview.mp4");

  // ---- 2: inputs. Nothing below can be judged without these, so say so instead of guessing.
  const missing = [];
  if (!existsSync(dir)) missing.push(`run dir ${dir}`);
  if (!existsSync(manifestPath)) missing.push("manifest.json");
  if (!existsSync(statsPath)) missing.push("stats.json");
  if (!existsSync(framesDir)) missing.push("frames/");
  if (missing.length) return result({ env: true, missing, failures: [] });

  let manifest, stats;
  try {
    manifest = readJson(manifestPath);
    stats = readJson(statsPath);
  } catch (err) {
    return result({ env: true, missing: [`unreadable json: ${err.message}`], failures: [] });
  }

  const n = manifest.frames;
  const width = manifest.width;
  const height = manifest.height;
  if (!Number.isInteger(n) || n < 2 || !Number.isInteger(width) || !Number.isInteger(height)) {
    return result({ env: true, missing: ["manifest.frames/width/height are not integers ≥2"], failures: [] });
  }

  // ---- 1: the frame files themselves
  const files = readdirSync(framesDir).filter((f) => /^f\d{4}\.png$/.test(f)).sort();
  add("frames.count", `frames on disk == manifest.frames (${n})`, files.length === n,
      `found ${files.length}/${n} files matching f####.png`);

  const expectedNames = Array.from({ length: n }, (_, i) => `f${String(i).padStart(4, "0")}.png`);
  const missingIdx = expectedNames.filter((name, i) => files[i] !== name);
  add("frames.sequence", `frame indices are contiguous f0000..f${String(n - 1).padStart(4, "0")}`,
      missingIdx.length === 0, `${expectedNames.length - missingIdx.length}/${expectedNames.length} in order`);

  const manifestFrames = Array.isArray(manifest.camera?.frames) ? manifest.camera.frames : [];
  add("manifest.frames", "manifest carries one camera entry per frame", manifestFrames.length === n,
      `${manifestFrames.length}/${n} entries`);

  // ---- 3/4: per-frame dimensions + sha256 against the manifest, and all shas distinct
  const shas = [];
  const dimBad = [];
  const shaBad = [];
  let inspected = 0;
  for (let i = 0; i < Math.min(n, files.length); i++) {
    const path = join(framesDir, files[i]);
    const buf = readFileSync(path);
    const size = pngSize(buf);
    inspected += 1;
    if (!size || size.width !== width || size.height !== height) {
      dimBad.push({ frame: i, got: size, want: { width, height } });
    }
    const sha = createHash("sha256").update(buf).digest("hex");
    shas.push(sha);
    const want = manifestFrames[i]?.sha256;
    if (want && sha !== want) shaBad.push({ frame: i, disk: sha.slice(0, 16), manifest: String(want).slice(0, 16) });
  }
  add("frames.dimensions", `every PNG is ${width}x${height} (IHDR)`, dimBad.length === 0,
      `${inspected - dimBad.length}/${inspected} inspected parse as ${width}x${height}${dimBad.length ? `, first bad: ${JSON.stringify(dimBad[0])}` : ""}`);
  add("frames.sha256", "every PNG sha256 matches manifest.camera.frames[i].sha256", shaBad.length === 0,
      `${inspected - shaBad.length}/${inspected} match${shaBad.length ? `, first bad: ${JSON.stringify(shaBad[0])}` : ""}`);
  const unique = new Set(shas).size;
  add("frames.unique", "all frame sha256 are distinct (no two identical images)", unique === shas.length,
      `${unique}/${shas.length} distinct`);

  // ---- 5: stats.json must describe exactly these frames
  const sFrames = Array.isArray(stats.frames_data) ? stats.frames_data : [];
  const sBad = sFrames.filter((f, i) => f.frame !== i || f.file !== `frames/${files[i]}` ||
                                        (manifestFrames[i] && f.sha256 !== manifestFrames[i].sha256));
  add("stats.frames", "stats.json covers every frame, in order, with the same sha256", sFrames.length === n && sBad.length === 0,
      `${sFrames.length}/${n} entries, ${sBad.length} mismatched`);

  // ---- 6: no all-black frame
  const black = sFrames.filter((f) => !(f.blackRatio <= BLACK_RATIO && f.mean >= BLACK_MEAN));
  add("frames.notBlack", `no all-black frame (mean ≥ ${BLACK_MEAN}, blackRatio ≤ ${BLACK_RATIO})`,
      sFrames.length > 0 && black.length === 0,
      `${sFrames.length - black.length}/${sFrames.length} frames pass${black.length ? `, first: ${JSON.stringify(black[0]).slice(0, 120)}` : ""}`);

  // ---- 7: adjacent frames must really differ (no stalled/duplicated frame)
  const adj = Array.isArray(stats.adjacent) ? stats.adjacent : [];
  const frozen = adj.filter((a) => !(a.meanAbsDiff > MIN_ADJACENT_DIFF));
  const diffs = adj.map((a) => a.meanAbsDiff).filter((v) => Number.isFinite(v));
  add("frames.adjacentDiff", `every adjacent pair differs by > ${MIN_ADJACENT_DIFF} luma units`,
      adj.length === n - 1 && frozen.length === 0 && diffs.length === n - 1,
      `${adj.length - frozen.length}/${n - 1} pairs pass` +
      (diffs.length ? `, min ${Math.min(...diffs).toFixed(3)} / median ${diffs.slice().sort((a, b) => a - b)[Math.floor(diffs.length / 2)].toFixed(3)}` : "") +
      (frozen.length ? `, first frozen: ${JSON.stringify(frozen[0])}` : ""));

  // ---- 8: the board must occupy a sane share of the frame (geometry AND pixels)
  const slide = [];
  for (const f of sFrames) {
    for (const [key, v] of [["boardAreaRatio", f.boardAreaRatio], ["coverRatio", f.coverRatio]]) {
      if (!(typeof v === "number" && v >= BOARD_BAND[0] && v <= BOARD_BAND[1])) {
        slide.push({ frame: f.frame, key, value: v });
      }
    }
  }
  const geom = sFrames.map((f) => f.boardAreaRatio).filter((v) => typeof v === "number");
  const cover = sFrames.map((f) => f.coverRatio).filter((v) => typeof v === "number");
  const fmt = (a) => (a.length ? `${(100 * Math.min(...a)).toFixed(2)}%-${(100 * Math.max(...a)).toFixed(2)}% (${a.length}/${n})` : `missing (0/${n})`);
  add("frames.boardShare", `board area (geometry) and pixel coverage within ${100 * BOARD_BAND[0]}%-${100 * BOARD_BAND[1]}%`,
      slide.length === 0 && geom.length === n && cover.length === n,
      `geometry ${fmt(geom)}, pixels ${fmt(cover)}${slide.length ? `, first out: ${JSON.stringify(slide[0])}` : ""}`);

  // ---- 9: determinism -- the recorded re-render control must exist and match
  const det = manifest.camera?.determinism;
  const detChecked = Array.isArray(det?.checked) ? det.checked : [];
  const detBad = [];
  for (const c of detChecked) {
    const p = join(dir, c.file || "");
    if (!c.file || !existsSync(p)) { detBad.push({ frame: c.frame, why: "control frame missing" }); continue; }
    const disk = sha256(p);
    if (disk !== c.sha256 || disk !== c.main_sha256 || !c.match) detBad.push({ frame: c.frame, why: "sha256 mismatch", disk: disk.slice(0, 16) });
  }
  add("determinism", "re-rendered control frames match the main pass by sha256 (deterministic camera)",
      det?.ok === true && detChecked.length >= 1 && detBad.length === 0,
      `${detChecked.length - detBad.length}/${detChecked.length} control frames match` +
      (detBad.length ? `, first bad: ${JSON.stringify(detBad[0])}` : ""));

  // ---- 10: preview.mp4 present and is an MP4 (codec/stream check is ffprobe's job, see README)
  let previewDetail = "missing";
  let previewOk = false;
  if (existsSync(previewPath)) {
    const buf = readFileSync(previewPath);
    previewOk = buf.length > 1024 && buf.toString("ascii", 4, 8) === "ftyp";
    previewDetail = `${buf.length} bytes, ftyp=${buf.toString("ascii", 4, 8)}`;
  }
  add("preview.mp4", "preview.mp4 exists and is an MP4 container", previewOk, previewDetail);

  return result({ env: false, missing: [], failures: checks.filter((c) => !c.ok) });
}

// ---------------------------------------------------------------- tiny PNG writer (self-test)
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
/** Minimal 8-bit RGB PNG from a per-pixel callback. */
function makePng(width, height, pixel) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 3 + 1)] = 0;                      // filter: none
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixel(x, y);
      const o = y * (width * 3 + 1) + 1 + x * 3;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([PNG_SIG, chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

// ---------------------------------------------------------------- self-test (the gate must fail)
function buildSyntheticRun(dir, n = 4, width = 16, height = 20) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, "frames"), { recursive: true });
  const frames = [];
  const framesData = [];
  const adjacent = [];
  let prev = null;
  for (let i = 0; i < n; i++) {
    // a bright square that moves one pixel per frame -> adjacent frames really differ
    const png = makePng(width, height, (x, y) => {
      const on = x === i + 2 && y > 4 && y < 12;
      const base = 40 + 6 * i;
      return on ? [220, 240, 200] : [base, base + 3, base + 6];
    });
    const file = `frames/f${String(i).padStart(4, "0")}.png`;
    writeFileSync(join(dir, file), png);
    const sha = createHash("sha256").update(png).digest("hex");
    frames.push({
      frame: i, file, width, height, sha256: sha, bytes: png.length, seconds: 0.1,
      camera: { azimuthDeg: 138 + i, elevationDeg: 48, distanceScale: 1, distanceMm: 260 },
      board: { boardAreaRatio: 0.16 + 0.005 * i, ndcBBox: [-0.9, -0.5, 0.9, 0.5] },
      coverage: { coverRatio: 0.16 + 0.005 * i, coverBodyRatio: 0.14 },
      pixels: { mean: 60, std: 20, blackRatio: 0.001, nonBgRatio: 0.99 },
    });
    const luma = [];
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const on = x === i + 2 && y > 4 && y < 12;
      const v = on ? 225 : 40 + 6 * i;
      luma.push(0.2126 * v + 0.7152 * v + 0.0722 * v);
    }
    if (prev) {
      let s = 0;
      for (let k = 0; k < luma.length; k++) s += Math.abs(luma[k] - prev[k]);
      adjacent.push({ from: i - 1, to: i, meanAbsDiff: +(s / luma.length).toFixed(4) });
    }
    prev = luma;
    framesData.push({
      frame: i, file, mean: 60, std: 20, blackRatio: 0.001, nonBgRatio: 0.99,
      boardAreaRatio: 0.16 + 0.005 * i, coverRatio: 0.16 + 0.005 * i,
      coverBodyRatio: 0.14, sha256: sha, seconds: 0.1,
      camera: { azimuthDeg: 138 + i, elevationDeg: 48, distanceScale: 1 },
    });
  }
  mkdirSync(join(dir, "determinism"), { recursive: true });
  writeFileSync(join(dir, "determinism/f0000.png"), readFileSync(join(dir, "frames/f0000.png")));
  const det = {
    checked: [{ frame: 0, sha256: frames[0].sha256, main_sha256: frames[0].sha256, match: true, file: "determinism/f0000.png" }],
    ok: true,
  };
  const manifest = {
    schema: "pcb-auto/video/turntable@1", slug: "_selftest", frames: n, width, height, fps: 30,
    curve: { elevationDeg: { start: 48, end: 54 } },
    camera: { determinism: det, frames },
  };
  const stats = { schema: "pcb-auto/video/turntable/stats@1", frames: n, width, height, frames_data: framesData, adjacent };
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2));
  writeFileSync(join(dir, "stats.json"), JSON.stringify(stats, null, 2));
  writeFileSync(join(dir, "preview.mp4"), Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypisom", "ascii"), Buffer.alloc(2048, 1)]));
  return dir;
}

function runSelfTest(baseDir) {
  const root = join(baseDir, `_selftest-${process.pid}`);
  const good = join(root, "good");
  buildSyntheticRun(good);
  const verdicts = [];

  const baseline = checkRun(good);
  verdicts.push({
    name: "baseline synthetic run is accepted",
    expect: "pass", got: baseline.env ? "env" : baseline.failures.length ? "fail" : "pass",
    ok: !baseline.env && baseline.failures.length === 0,
  });

  const mutate = (name, fn, expect = "fail") => {
    const dir = buildSyntheticRun(join(root, `mut-${verdicts.length}`));
    fn(dir);
    const res = checkRun(dir);
    const got = res.env ? "env" : res.failures.length ? "fail" : "pass";
    verdicts.push({ name, expect, got, ok: got === expect, caught: res.failures.map((f) => f.id).join(",") });
    return dir;
  };
  const editJson = (path, fn) => {
    const doc = readJson(path);
    fn(doc);
    writeFileSync(path, JSON.stringify(doc, null, 2));
  };

  mutate("a frame file deleted is caught", (dir) => rmSync(join(dir, "frames/f0002.png")));
  mutate("a frame with the wrong dimensions is caught", (dir) => {
    writeFileSync(join(dir, "frames/f0001.png"), makePng(15, 20, () => [10, 20, 30]));
  });
  mutate("a duplicated frame (identical sha256) is caught", (dir) => {
    writeFileSync(join(dir, "frames/f0003.png"), readFileSync(join(dir, "frames/f0000.png")));
    editJson(join(dir, "stats.json"), (d) => {
      d.frames_data[3].sha256 = d.frames_data[0].sha256;
      d.frames_data[3].file = "frames/f0003.png";
    });
  });
  mutate("an all-black frame reported by stats is caught", (dir) => {
    editJson(join(dir, "stats.json"), (d) => { d.frames_data[1].mean = 2; d.frames_data[1].blackRatio = 0.98; });
  });
  mutate("a frozen (duplicate) adjacent pair is caught", (dir) => {
    editJson(join(dir, "stats.json"), (d) => { d.adjacent[1].meanAbsDiff = 0.01; });
  });
  mutate("a board too small / too large in frame is caught", (dir) => {
    editJson(join(dir, "stats.json"), (d) => {
      d.frames_data[2].coverRatio = 0.05;        // far below the 15% floor
      d.frames_data[3].boardAreaRatio = 0.92;    // far above the 75% ceiling
    });
  });
  mutate("a broken determinism control is caught", (dir) => {
    editJson(join(dir, "manifest.json"), (d) => { d.camera.determinism.ok = false; });
  });
  mutate("a missing preview.mp4 is caught", (dir) => rmSync(join(dir, "preview.mp4")));
  mutate("a missing frame directory is reported as env (exit 2), not pass", (dir) => rmSync(join(dir, "frames"), { recursive: true }), "env");

  rmSync(root, { recursive: true, force: true });
  const failed = verdicts.filter((v) => !v.ok);
  console.log(`[self-test] ${verdicts.length - failed.length}/${verdicts.length} mutations behaved as intended`);
  for (const v of verdicts) {
    console.log(`[self-test] ${v.ok ? "OK  " : "MISS"}  expect=${v.expect} got=${v.got}  ${v.name}${v.caught ? `  (caught by: ${v.caught})` : ""}`);
  }
  if (failed.length) {
    console.log(`[self-test] FAILED: ${failed.length}/${verdicts.length} cases did not behave as intended`);
    return 1;
  }
  console.log(`[self-test] PASSED: the gate accepts a good run and rejects every mutated one (${verdicts.length} cases)`);
  return 0;
}

function printReport(res) {
  const name = res.dir.replace(/\\/g, "/").split("/").slice(-1)[0];
  console.log(`[check] dir: ${name}`);
  if (res.env) {
    console.log(`[check] CANNOT MEASURE (exit 2) -- missing: ${res.missing.join(", ")}`);
    return 2;
  }
  for (const c of res.checks) {
    console.log(`[check] ${c.ok ? "PASS" : "FAIL"}  ${c.id.padEnd(20)} ${c.desc}  --  ${c.detail}`);
  }
  const passed = res.checks.filter((c) => c.ok).length;
  console.log(`[check] ${passed}/${res.checks.length} checks passed, ${res.failures.length} failed`);
  if (res.failures.length) {
    console.log(`[check] FAILED: ${res.failures.map((f) => f.id).join(", ")}`);
    return 1;
  }
  console.log(`[check] PASSED`);
  return 0;
}

function main(argv) {
  const args = { dir: join(HERE, "out", "mic-v6a"), selfTest: false, dirGiven: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--self-test") args.selfTest = true;
    else if (a === "--dir" && argv[i + 1]) { args.dir = resolve(argv[++i]); args.dirGiven = true; }
    else if (a.startsWith("--dir=")) { args.dir = resolve(a.slice(6)); args.dirGiven = true; }
    else if (a === "--help" || a === "-h") { console.log("usage: check-turntable.mjs [--dir RUN_DIR] [--self-test]"); return 0; }
    else { console.log(`[check] unknown argument: ${a} (try --help)`); return 2; }
  }
  if (args.selfTest) {
    // self-test builds its fixtures under <run dir parent>/_selftest-<pid>; with --dir it also
    // judges that run, so one command proves both "the gate can fail" and "this run passes".
    const base = args.dirGiven ? dirname(args.dir) : join(HERE, "out");
    const selfCode = runSelfTest(base);
    if (!args.dirGiven) return selfCode;
    const realCode = printReport(checkRun(args.dir));
    if (selfCode !== 0) return selfCode;
    return realCode;
  }
  return printReport(checkRun(args.dir));
}

process.exitCode = main(process.argv.slice(2));
