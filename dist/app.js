import { aiProvider } from "./provider.js";
import { fixWebmDuration } from "./vendor/fix-webm.js";
const $ = (id) => document.getElementById(id);
const canvas = $("preview"),
  ctx = canvas.getContext("2d");
const layer = document.createElement("canvas"),
  lctx = layer.getContext("2d", { willReadFrequently: true });
const state = {
  a: null,
  b: null,
  demo: false,
  busy: false,
  playing: false,
  time: 0,
  duration: 6,
  start: { x: 0.48, y: 0.55 },
  end: { x: 0.48, y: 0.55 },
  point: "start",
  size: 0.32,
  result: null,
  epoch: 0,
  loadA: 0,
  loadB: 0,
  loading: 0,
};
let recording = null,
  stream = null,
  frame = 0,
  playStart = 0,
  exporting = false;
const report = (message) => {
  $("error").textContent = message;
  $("error").hidden = !message;
};
const clock = (t) => `00:${String(Math.floor(t)).padStart(2, "0")}`;
const waitEvent = (target, event, timeout = 12000) =>
  new Promise((resolve, reject) => {
    const done = () => {
      cleanup();
      resolve();
    };
    const bad = () => {
      cleanup();
      reject(
        new Error(
          "浏览器无法解码这个文件，请换成 H.264 MP4、WebM 或 PNG/JPEG。",
        ),
      );
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("读取文件超时，请换一个较小的文件。"));
    }, timeout);
    const cleanup = () => {
      clearTimeout(timer);
      target.removeEventListener(event, done);
      target.removeEventListener("error", bad);
    };
    target.addEventListener(event, done, { once: true });
    target.addEventListener("error", bad, { once: true });
  });
function release(media) {
  if (!media) return;
  if (media.kind === "video") {
    media.el.pause();
    media.el.removeAttribute("src");
    media.el.load();
  }
  URL.revokeObjectURL(media.url);
}
function clearResult() {
  if (state.result) {
    URL.revokeObjectURL(state.result);
    state.result = null;
  }
  $("result").hidden = true;
  $("output").removeAttribute("src");
  $("originalResult").removeAttribute("src");
  $("download").removeAttribute("href");
}
function ready() {
  return state.demo || !!(state.a && state.b);
}
function update() {
  $("generate").disabled = !ready() || state.busy || state.loading > 0;
  $("play").disabled = !ready() || state.busy;
  $("timeline").disabled = !ready() || state.busy;
  $("timeline").max = state.duration;
  $("timeline").value = state.time;
  $("timeLabel").textContent =
    `${clock(state.time)} / ${clock(state.duration)}`;
  $("play").textContent = state.playing ? "Ⅱ" : "▶";
  $("play").setAttribute("aria-label", state.playing ? "暂停预览" : "播放预览");
  $("clipMeta").textContent = state.a
    ? `${canvas.width} × ${canvas.height} · ${state.duration.toFixed(1)}s`
    : state.demo
      ? "原创示例 · 6.0s"
      : "等待素材";
  $("previewBadge").textContent = state.demo
    ? "原创合成示例 · 非 AI"
    : state.a
      ? "本地合成预览"
      : "原创合成示意";
  $("canvasHint").hidden = ready();
}
function stop() {
  state.playing = false;
  state.a?.el.pause();
  if (state.b?.kind === "video") state.b.el.pause();
  update();
}
async function seek(media, t) {
  if (media?.kind !== "video") return;
  const el = media.el;
  const target = Math.max(0, Math.min(t, el.duration - 0.025));
  if (Math.abs(el.currentTime - target) < 0.005) return;
  const waiting = waitEvent(el, "seeked");
  el.currentTime = target;
  await waiting;
}
async function loadFile(file, which) {
  if (!file || state.busy) return;
  report("");
  const tag = ++state[which === "a" ? "loadA" : "loadB"];
  const epoch = state.epoch;
  state.loading++;
  update();
  let media;
  try {
    if (file.size > 50 * 1024 * 1024)
      throw new Error("文件超过 50 MB，请先压缩或截短后重试。");
    const video =
      /^video\//.test(file.type) || /\.(mp4|webm|mov)$/i.test(file.name);
    const image =
      /^image\/(png|jpeg|webp)$/.test(file.type) ||
      /\.(png|jpe?g|webp)$/i.test(file.name);
    if (which === "a" && !video)
      throw new Error("视频 A 需要 MP4、WebM 或 MOV 文件。");
    if (which === "b" && !video && !image)
      throw new Error("B 需要 PNG、JPEG、WebP 图片，或 MP4、WebM、MOV 视频。");
    const url = URL.createObjectURL(file);
    const el = video ? document.createElement("video") : new Image();
    media = { el, url, kind: video ? "video" : "image", name: file.name };
    if (video) {
      el.muted = true;
      el.playsInline = true;
      el.preload = "auto";
      el.loop = which === "b";
    }
    const loaded = waitEvent(el, video ? "loadeddata" : "load");
    el.src = url;
    await loaded;
    media.width = video ? el.videoWidth : el.naturalWidth;
    media.height = video ? el.videoHeight : el.naturalHeight;
    if (!media.width || !media.height || media.width * media.height > 36000000)
      throw new Error("素材尺寸无效或超过 3600 万像素，请缩小后重试。");
    if (video && (!Number.isFinite(el.duration) || el.duration <= 0))
      throw new Error("无法读取视频时长，请换成有完整时长信息的 MP4。");
    if (which === "a" && (el.duration < 3 || el.duration > 8.05))
      throw new Error(
        `视频 A 为 ${el.duration.toFixed(1)} 秒。请裁剪为 3–8 秒。`,
      );
    if (which === "b" && video && el.duration > 30)
      throw new Error("视频 B 请控制在 30 秒以内。");
    if (
      epoch !== state.epoch ||
      tag !== state[which === "a" ? "loadA" : "loadB"]
    ) {
      release(media);
      return;
    }
    stop();
    release(state[which]);
    state[which] = media;
    state.demo = false;
    clearResult();
    state.time = 0;
    if (state.a) {
      const scale = Math.min(1, 1280 / Math.max(state.a.width, state.a.height));
      canvas.width = Math.round((state.a.width * scale) / 2) * 2;
      canvas.height = Math.round((state.a.height * scale) / 2) * 2;
      state.duration = state.a.el.duration;
    }
    const info = $("info" + which.toUpperCase());
    info.hidden = false;
    info.textContent = `✓ ${file.name} · ${(file.size / 1024 / 1024).toFixed(1)} MB`;
    $("statusTitle").textContent = ready()
      ? "调整位置，然后生成"
      : "再添加另一份素材";
    $("statusText").textContent =
      "素材留在本机。请手动调整 B，使它覆盖 A 中的原主角。";
    update();
    render();
  } catch (e) {
    release(media);
    if (epoch === state.epoch) report(e.message);
  } finally {
    state.loading--;
    update();
  }
}
for (const which of ["a", "b"]) {
  const cap = which.toUpperCase(),
    input = $("file" + cap),
    drop = $("drop" + cap);
  input.addEventListener("change", () => {
    loadFile(input.files[0], which);
    input.value = "";
  });
  drop.addEventListener("dragover", (e) => {
    e.preventDefault();
    drop.classList.add("drag");
  });
  drop.addEventListener("dragleave", () => drop.classList.remove("drag"));
  drop.addEventListener("drop", (e) => {
    e.preventDefault();
    drop.classList.remove("drag");
    loadFile(e.dataTransfer.files[0], which);
  });
}
function pet(c, x, y, scale, color, species = "dog", t = 0) {
  c.save();
  c.translate(x, y);
  c.scale(scale, scale);
  const sway = Math.sin(t * 3) * 0.07;
  c.rotate(sway);
  c.fillStyle = "#17291b20";
  c.beginPath();
  c.ellipse(0, 94, 88, 15, 0, 0, 7);
  c.fill();
  c.strokeStyle = color;
  c.lineWidth = 22;
  c.lineCap = "round";
  c.beginPath();
  c.moveTo(55, 42);
  c.quadraticCurveTo(106, 15 + Math.sin(t * 5) * 12, 87, -12);
  c.stroke();
  c.fillStyle = color;
  c.beginPath();
  c.ellipse(0, 43, species === "hamster" ? 62 : 55, 61, 0, 0, 7);
  c.fill();
  for (const x of [-32, 32]) {
    c.beginPath();
    c.ellipse(x, 88, 21, 15, 0, 0, 7);
    c.fill();
  }
  c.beginPath();
  c.ellipse(0, -27, 66, 58, 0, 0, 7);
  c.fill();
  if (species === "cat") {
    for (const s of [-1, 1]) {
      c.beginPath();
      c.moveTo(s * 55, -50);
      c.lineTo(s * 51, -104);
      c.lineTo(s * 10, -70);
      c.closePath();
      c.fill();
      c.fillStyle = "#dca68d";
      c.beginPath();
      c.moveTo(s * 47, -58);
      c.lineTo(s * 46, -87);
      c.lineTo(s * 26, -70);
      c.fill();
      c.fillStyle = color;
    }
  } else {
    for (const s of [-1, 1]) {
      c.save();
      c.translate(s * 54, -58);
      c.rotate(s * 0.3);
      c.fillStyle = species === "hamster" ? color : "#6d442d";
      c.beginPath();
      c.ellipse(
        0,
        0,
        species === "hamster" ? 23 : 23,
        species === "hamster" ? 26 : 48,
        0,
        0,
        7,
      );
      c.fill();
      c.restore();
    }
  }
  c.fillStyle = "#fff2da";
  c.beginPath();
  c.ellipse(0, 1, 38, 29, 0, 0, 7);
  c.fill();
  c.fillStyle = "#29322c";
  for (const x of [-25, 25]) {
    c.beginPath();
    c.ellipse(x, -30, 5, 7, 0, 0, 7);
    c.fill();
    c.fillStyle = "#fff";
    c.beginPath();
    c.arc(x + 1, -32, 1.8, 0, 7);
    c.fill();
    c.fillStyle = "#29322c";
  }
  c.beginPath();
  c.ellipse(0, -5, 10, 7, 0, 0, 7);
  c.fill();
  c.lineWidth = 2.5;
  c.strokeStyle = "#5b4231";
  c.beginPath();
  c.moveTo(0, 0);
  c.lineTo(0, 8);
  c.quadraticCurveTo(9, 16, 15, 8);
  c.moveTo(0, 8);
  c.quadraticCurveTo(-9, 16, -15, 8);
  c.stroke();
  c.fillStyle = "#a8c77c";
  c.fillRect(-37, 29, 74, 12);
  c.fillStyle = "#f7e2a3";
  c.beginPath();
  c.arc(0, 44, 7, 0, 7);
  c.fill();
  c.restore();
}
function scene(c, t, includePet = true) {
  const w = c.canvas.width,
    h = c.canvas.height;
  c.save();
  c.scale(w / 960, h / 540);
  const g = c.createLinearGradient(0, 0, 0, 540);
  g.addColorStop(0, "#d5dfca");
  g.addColorStop(1, "#b9c9a6");
  c.fillStyle = g;
  c.fillRect(0, 0, 960, 540);
  c.fillStyle = "#edf0e4";
  c.fillRect(70, 45, 310, 260);
  c.fillStyle = "#8da98a";
  c.fillRect(86, 61, 278, 228);
  c.fillStyle = "#b8d0b2";
  c.beginPath();
  c.arc(217, 186, 100, 0, 7);
  c.fill();
  c.strokeStyle = "#eff1e8";
  c.lineWidth = 12;
  c.beginPath();
  c.moveTo(224, 60);
  c.lineTo(224, 290);
  c.moveTo(86, 178);
  c.lineTo(364, 178);
  c.stroke();
  c.fillStyle = "#7a9165";
  c.fillRect(0, 350, 960, 190);
  c.fillStyle = "#91a67c";
  c.beginPath();
  c.ellipse(480, 432, 365, 75, 0, 0, 7);
  c.fill();
  c.fillStyle = "#becdaa";
  c.beginPath();
  c.ellipse(480, 432, 295, 50, 0, 0, 7);
  c.fill();
  c.fillStyle = "#e4d7b9";
  c.fillRect(762, 290, 64, 84);
  c.fillStyle = "#496c4d";
  for (let i = 0; i < 5; i++) {
    c.save();
    c.translate(795, 300);
    c.rotate((i - 2) * 0.36);
    c.beginPath();
    c.ellipse(0, -45, 16, 65, 0, 0, 7);
    c.fill();
    c.restore();
  }
  c.fillStyle = "#c6b98f";
  c.fillRect(95, 345, 90, 45);
  c.fillStyle = "#d7cca7";
  c.fillRect(89, 338, 102, 15);
  c.fillStyle = "#e1bb79";
  c.beginPath();
  c.arc(690, 438, 23, 0, 7);
  c.fill();
  c.strokeStyle = "#f4deae";
  c.lineWidth = 4;
  c.beginPath();
  c.arc(690, 438, 14, 0, 7);
  c.stroke();
  if (includePet)
    pet(c, 470 + Math.sin(t) * 15, 325, 1, "#c59055", $("species").value, t);
  c.restore();
}
function drawB(c, t) {
  const p = Math.max(0, Math.min(1, t / state.duration));
  const x = (state.start.x + (state.end.x - state.start.x) * p) * canvas.width;
  const y = (state.start.y + (state.end.y - state.start.y) * p) * canvas.height;
  const width = canvas.width * state.size;
  if (state.demo) {
    pet(c, x, y, width / 190, "#e5d3b2", $("species").value, t);
    return;
  }
  if (!state.b) return;
  const m = state.b;
  const height = (width * m.height) / m.width;
  const lw = Math.min(640, Math.round(width)),
    lh = Math.max(1, Math.round((lw * m.height) / m.width));
  if (layer.width !== lw || layer.height !== lh) {
    layer.width = lw;
    layer.height = lh;
  }
  lctx.clearRect(0, 0, lw, lh);
  lctx.drawImage(m.el, 0, 0, lw, lh);
  if ($("mask").value === "chroma") {
    const data = lctx.getImageData(0, 0, lw, lh);
    const hex = $("keyColor").value;
    const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    const threshold = +$("threshold").value;
    for (let i = 0; i < data.data.length; i += 4) {
      const d = Math.hypot(
        data.data[i] - rgb[0],
        data.data[i + 1] - rgb[1],
        data.data[i + 2] - rgb[2],
      );
      data.data[i + 3] *= Math.max(0, Math.min(1, (d - threshold) / 25));
    }
    lctx.putImageData(data, 0, 0);
  }
  c.save();
  c.translate(x, y);
  if ($("flip").checked) c.scale(-1, 1);
  if ($("mask").value === "ellipse") {
    c.beginPath();
    c.ellipse(0, 0, width / 2, height / 2, 0, 0, 7);
    c.clip();
  }
  c.drawImage(layer, -width / 2, -height / 2, width, height);
  c.restore();
}
function render() {
  const w = canvas.width,
    h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  if (state.a) ctx.drawImage(state.a.el, 0, 0, w, h);
  else scene(ctx, state.time, !state.demo);
  if (ready()) drawB(ctx, state.time);
  if (!ready()) {
    ctx.fillStyle = "#10281b20";
    ctx.fillRect(0, 0, w, h);
  }
  update();
}
function tick(now) {
  if (state.playing) {
    state.time = state.a ? state.a.el.currentTime : (now - playStart) / 1000;
    if (state.time >= state.duration - 0.02) {
      stop();
      state.time = state.duration;
    }
    render();
  }
  frame = requestAnimationFrame(tick);
}
$("play").onclick = async () => {
  report("");
  if (state.playing) {
    stop();
    return;
  }
  try {
    if (state.time >= state.duration - 0.1) {
      state.time = 0;
      await seek(state.a, 0);
    }
    await seek(state.b, state.time % (state.b?.el.duration || 1));
    if (state.a) await state.a.el.play();
    if (state.b?.kind === "video") await state.b.el.play();
    playStart = performance.now() - state.time * 1000;
    state.playing = true;
    update();
  } catch (e) {
    stop();
    report(e.message);
  }
};
$("timeline").oninput = async () => {
  stop();
  state.time = +$("timeline").value;
  try {
    await Promise.all([
      seek(state.a, state.time),
      seek(state.b, state.time % (state.b?.el.duration || 1)),
    ]);
    render();
  } catch (e) {
    report(e.message);
  }
};
function change() {
  clearResult();
  render();
}
for (const id of ["size", "mask", "keyColor", "threshold", "flip", "species"])
  $(id).addEventListener("input", () => {
    state.size = +$("size").value / 100;
    $("sizeValue").value = $("size").value + "%";
    $("thresholdValue").value = $("threshold").value;
    change();
  });
function setPoint(point) {
  state.point = point;
  $("startPos").classList.toggle("active", point === "start");
  $("endPos").classList.toggle("active", point === "end");
  stop();
  state.time = point === "start" ? 0 : state.duration - 0.03;
  Promise.all([
    seek(state.a, state.time),
    seek(state.b, state.time % (state.b?.el.duration || 1)),
  ])
    .then(render)
    .catch((e) => report(e.message));
}
$("startPos").onclick = () => setPoint("start");
$("endPos").onclick = () => setPoint("end");
$("samePos").onclick = () => {
  state.end = { ...state.start };
  change();
};
let dragging = false;
function position(e) {
  if (!ready() || state.busy) return;
  stop();
  const r = canvas.getBoundingClientRect();
  state[state.point] = {
    x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)),
    y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)),
  };
  change();
}
canvas.addEventListener("pointerdown", (e) => {
  dragging = true;
  canvas.setPointerCapture(e.pointerId);
  position(e);
});
canvas.addEventListener("pointermove", (e) => {
  if (dragging) position(e);
});
canvas.addEventListener("pointerup", () => (dragging = false));
canvas.addEventListener("pointercancel", () => (dragging = false));
function lock(value) {
  state.busy = value;
  for (const el of document.querySelectorAll(
    ".inputs button,.inputs input,.inputs select,.edit-controls input,.edit-controls select,.edit-controls button",
  ))
    el.disabled = value;
  $("cancel").hidden = !value;
  $("generate").hidden = value;
  $("progress").hidden = !value;
  update();
}
function reset() {
  if (state.busy) return;
  stop();
  state.epoch++;
  release(state.a);
  release(state.b);
  clearResult();
  Object.assign(state, {
    a: null,
    b: null,
    demo: false,
    time: 0,
    duration: 6,
    start: { x: 0.48, y: 0.55 },
    end: { x: 0.48, y: 0.55 },
    size: 0.32,
    point: "start",
  });
  canvas.width = 960;
  canvas.height = 540;
  $("size").value = 32;
  $("sizeValue").value = "32%";
  $("mask").value = "none";
  $("flip").checked = false;
  $("keyColor").value = "#ffffff";
  $("threshold").value = 45;
  $("thresholdValue").value = 45;
  $("startPos").classList.add("active");
  $("endPos").classList.remove("active");
  $("infoA").hidden = $("infoB").hidden = true;
  $("statusTitle").textContent = "准备好，就让它入镜";
  $("statusText").textContent =
    "全部处理在浏览器完成，不上传素材、不消耗积分。";
  report("");
  render();
}
$("reset").onclick = reset;
$("demo").onclick = () => {
  reset();
  state.demo = true;
  state.size = 0.24;
  $("size").value = 24;
  $("sizeValue").value = "24%";
  state.start = { x: 0.49, y: 0.6 };
  state.end = { x: 0.52, y: 0.6 };
  for (const id of ["A", "B"]) {
    $("info" + id).hidden = false;
    $("info" + id).textContent =
      id === "A"
        ? "✓ 原创宠物短片 · 6 秒（合成示例）"
        : "✓ 奶油色新主角 · 原创绘制";
  }
  $("statusTitle").textContent = "示例就绪，可以生成";
  $("statusText").textContent =
    "这是原创动画：已知场景可重绘，不代表真实视频的 AI 换宠效果。";
  render();
};
function supportedType() {
  if (!window.MediaRecorder) return null;
  return [
    "video/webm;codecs=vp9",
    "video/webm;codecs=vp8",
    "video/mp4",
    "video/webm",
  ].find((type) => MediaRecorder.isTypeSupported(type));
}
$("generate").onclick = async () => {
  report("");
  if (!ready() || state.busy || state.loading > 0) return;
  const type = supportedType();
  if (!type || !canvas.captureStream) {
    report("这个浏览器不支持视频导出，请使用最新版 Chrome 或 Edge。");
    return;
  }
  stop();
  clearResult();
  lock(true);
  exporting = true;
  let cancelled = false;
  let raf = 0;
  let timer;
  $("cancel").onclick = () => {
    cancelled = true;
    exporting = false;
    if (recording?.state === "recording") recording.stop();
  };
  try {
    await Promise.all([seek(state.a, 0), seek(state.b, 0)]);
    if (cancelled) {
      $("statusTitle").textContent = "已取消，可以重新生成";
      return;
    }
    state.time = 0;
    render();
    stream = canvas.captureStream(30);
    recording = new MediaRecorder(stream, {
      mimeType: type,
      videoBitsPerSecond: 5000000,
    });
    const chunks = [];
    const complete = new Promise((resolve, reject) => {
      recording.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data);
      };
      recording.onstop = resolve;
      recording.onerror = () =>
        reject(new Error("视频编码失败，请降低素材分辨率后重试。"));
    });
    $("statusTitle").textContent = "正在逐帧合成…";
    $("statusText").textContent =
      "请保持此页面在前台；导出约需一个视频的时长。";
    $("progress").value = 0;
    recording.start(200);
    if (state.a) await state.a.el.play();
    if (state.b?.kind === "video") await state.b.el.play();
    const started = performance.now();
    const step = (now) => {
      if (!exporting) return;
      state.time = Math.min((now - started) / 1000, state.duration);
      render();
      $("progress").value = (state.time / state.duration) * 100;
      if (state.time >= state.duration) {
        exporting = false;
        recording.stop();
        return;
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    timer = setTimeout(
      () => {
        if (recording?.state === "recording") {
          cancelled = true;
          exporting = false;
          recording.stop();
          report(
            "页面后台运行或设备过慢，导出已停止。请保持页面在前台后重试。",
          );
        }
      },
      Math.max(20000, state.duration * 3000),
    );
    await complete;
    cancelAnimationFrame(raf);
    stop();
    if (cancelled) {
      $("statusTitle").textContent = "已取消，可以重新生成";
      $("statusText").textContent = "你的素材与位置设置仍保留。";
      return;
    }
    if (!chunks.length) throw new Error("没有捕获到视频帧，请重试。");
    let blob = new Blob(chunks, { type });
    if (type.includes("webm"))
      blob = await fixWebmDuration(blob, state.duration * 1000, {
        logger: false,
      });
    state.result = URL.createObjectURL(blob);
    $("output").src = state.result;
    $("download").href = state.result;
    $("download").download =
      `pet-recast-${state.demo ? "demo" : "composite"}.${type.includes("mp4") ? "mp4" : "webm"}`;
    $("result").hidden = false;
    $("originalResult").hidden = state.demo;
    $("originalDemo").hidden = !state.demo;
    if (state.demo) scene($("originalDemo").getContext("2d"), 0, true);
    else $("originalResult").src = state.a.url;
    $("statusTitle").textContent = "合成完成，视频可下载";
    $("statusText").textContent =
      `${(blob.size / 1024 / 1024).toFixed(1)} MB · 无声视频 · ${state.demo ? "原创动画示例" : "本地手动合成"}，非 AI 自然替换`;
    $("result").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (e) {
    report(e.message);
    $("statusTitle").textContent = "导出失败，请重试";
    $("statusText").textContent = "素材没有上传，调整设置后可以重试。";
  } finally {
    clearTimeout(timer);
    cancelAnimationFrame(raf);
    exporting = false;
    if (recording?.state === "recording") recording.stop();
    stream?.getTracks().forEach((track) => track.stop());
    stream = null;
    recording = null;
    stop();
    lock(false);
    render();
  }
};
$("aiInfo").onclick = () => {
  $("aiDialog").showModal();
};
$("closeDialog").onclick = $("ackDialog").onclick = () => $("aiDialog").close();
document.addEventListener("visibilitychange", () => {
  if (document.hidden && state.busy) $("cancel").click();
  else if (document.hidden && state.playing) stop();
});
window.addEventListener("beforeunload", () => {
  cancelAnimationFrame(frame);
  release(state.a);
  release(state.b);
  if (state.result) URL.revokeObjectURL(state.result);
  stream?.getTracks().forEach((t) => t.stop());
});
// Keep paid generation separate: no provider.submit call occurs in this application.
void aiProvider;
render();
frame = requestAnimationFrame(tick);
