const $ = (id) => document.getElementById(id);
let ready = false,
  files = { a: null, b: null },
  urls = {},
  job = null,
  busy = false,
  poll = null,
  epoch = 0;
const headers = { "X-Pet-Recast": "local" };
function error(message = "") {
  $("error").hidden = !message;
  $("error").textContent = message;
}
function status(title, text) {
  $("statusTitle").textContent = title;
  $("statusText").textContent = text;
}
function controls() {
  for (const id of ["fileA", "fileB"]) $(id).disabled = busy || !!job;
  $("analyze").disabled = !ready || !files.a || !files.b || busy || !!job;
  $("cancel").hidden = !busy;
  $("progress").hidden = !busy;
  $("render").disabled = !job || busy || !$("accept").checked;
  $("reset").disabled = false;
}
async function api(path, options = {}) {
  const r = await fetch(path, {
    ...options,
    headers: { ...headers, ...options.headers },
    cache: "no-store",
  });
  let data;
  try {
    data = await r.json();
  } catch {
    throw Error(
      "本机服务未响应，请运行 start-local.command 并打开本机工作台。",
    );
  }
  if (!r.ok)
    throw Error(
      typeof data.detail === "string"
        ? data.detail
        : "本机请求失败，请检查素材后重试。",
    );
  return data;
}
const isLocal = ["127.0.0.1", "localhost"].includes(location.hostname);
if (isLocal) {
  try {
    const data = await api("/api/health");
    ready = data.local && data.model_ready;
    $("engineTitle").textContent = ready
      ? "本机模型已就绪 · U²-Net / CPU"
      : "本机模型尚未安装";
    $("engineText").textContent = ready
      ? "素材只发送到这台 Mac 的本地进程；无第三方推理、无按次费用。"
      : "请运行 start-local.command 完成安装。";
    $("install").hidden = ready;
  } catch {
    $("engineTitle").textContent = "本机引擎未启动";
    $("engineText").textContent =
      "请用 start-local.command 启动；旧的 python3 server.py 只提供静态页面。";
    $("install").hidden = false;
  }
} else {
  $("engineTitle").textContent = "这是公开说明页，处理必须在你的 Mac 上运行";
  $("engineText").textContent =
    "已移除旧版矩形贴图流程。公开网站不接收你的素材，也不会假装完成替换。";
  $("install").hidden = false;
}
controls();
async function load(file, which) {
  if (!file || busy || job) return;
  error();
  const token = epoch;
  files[which] = null;
  controls();
  let url;
  try {
    if (file.size > 50 * 1024 * 1024) throw Error("每个素材不能超过 50 MB。");
    const video = file.type.startsWith("video/");
    if (which === "a" && !video) throw Error("A 需要视频文件。");
    if (
      which === "b" &&
      !video &&
      !["image/png", "image/jpeg", "image/webp"].includes(file.type)
    )
      throw Error("B 需要照片或视频。");
    const element =
      which === "a"
        ? $("sourceVideo")
        : video
          ? $("referenceVideo")
          : $("referenceImage");
    url = URL.createObjectURL(file);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        reject(Error("素材读取超时。"));
      }, 12000);
      const event = video ? "loadedmetadata" : "load";
      function cleanup() {
        clearTimeout(timer);
        element.removeEventListener(event, done);
        element.removeEventListener("error", fail);
      }
      function done() {
        cleanup();
        resolve();
      }
      function fail() {
        cleanup();
        reject(Error("浏览器无法读取素材，请换成 MP4 或 PNG/JPEG。"));
      }
      element.addEventListener(event, done, { once: true });
      element.addEventListener("error", fail, { once: true });
      element.src = url;
    });
    if (
      video &&
      (element.duration < (which === "a" ? 3 : 0.1) ||
        element.duration > (which === "a" ? 8.1 : 30) ||
        !Number.isFinite(element.duration))
    )
      throw Error(
        which === "a" ? "请将 A 裁剪为 3–8 秒。" : "B 视频请控制在 30 秒以内。",
      );
    if (token !== epoch) {
      URL.revokeObjectURL(url);
      return;
    }
    if (urls[which]) URL.revokeObjectURL(urls[which]);
    urls[which] = url;
    files[which] = file;
    $("empty" + which.toUpperCase()).hidden = true;
    $("info" + which.toUpperCase()).hidden = false;
    $("info" + which.toUpperCase()).textContent = file.name;
    if (which === "b") {
      $("referenceVideo").hidden = !video;
      $("referenceImage").hidden = video;
    }
    controls();
  } catch (e) {
    if (url) URL.revokeObjectURL(url);
    files[which] = null;
    error(e.message);
    controls();
  }
}
for (const which of ["a", "b"]) {
  const cap = which.toUpperCase();
  $("file" + cap).onchange = (e) => {
    load(e.target.files[0], which);
    e.target.value = "";
  };
  $("drop" + cap).ondragover = (e) => e.preventDefault();
  $("drop" + cap).ondrop = (e) => {
    e.preventDefault();
    load(e.dataTransfer.files[0], which);
  };
}
function showReview(data) {
  const base = `/api/jobs/${data.id}/files/`;
  for (const [id, name] of [
    ["maskImage", "mask.png"],
    ["cutoutImage", "cutout.png"],
    ["previewImage", "preview.png"],
  ])
    $(id).src = base + name;
  $("warnings").replaceChildren(
    ...data.warnings.map((t) => {
      const p = document.createElement("p");
      p.textContent = t;
      return p;
    }),
  );
  $("review").hidden = false;
}
async function watch(token) {
  if (token !== epoch || !job) return;
  try {
    const data = await api(`/api/jobs/${job.id}`);
    job = data;
    $("progress").value = data.progress;
    status(
      data.status === "review"
        ? "第一帧已准备好"
        : data.status === "done"
          ? "处理完成，请检查结果"
          : "本机处理中",
      data.message,
    );
    busy = ["analyzing", "rendering"].includes(data.status);
    if (data.status === "review") showReview(data);
    if (data.status === "error") error(data.message);
    if (data.status === "cancelled") status("已取消", data.message);
    if (data.status === "done") {
      $("result").hidden = false;
      $("originalResult").src = urls.a;
      $("output").src = `/api/jobs/${job.id}/files/result.mp4`;
      $("download").href = $("output").src;
      $("result").scrollIntoView({ behavior: "smooth" });
    }
    controls();
    if (busy) poll = setTimeout(() => watch(token), 700);
  } catch (e) {
    busy = false;
    error(e.message);
    controls();
  }
}
$("analyze").onclick = async () => {
  if (!ready || busy || job) return;
  error();
  $("sourceVideo").pause();
  $("referenceVideo").pause();
  busy = true;
  controls();
  status("正在分析素材", "首次模型加载可能较慢，素材不会离开本机。");
  const body = new FormData();
  body.append("source", files.a);
  body.append("reference", files.b);
  try {
    job = await api("/api/jobs", { method: "POST", body });
    watch(epoch);
  } catch (e) {
    busy = false;
    error(e.message);
    controls();
  }
};
$("accept").onchange = controls;
$("render").onclick = async () => {
  if (!job || !$("accept").checked) return;
  try {
    error();
    job = await api(`/api/jobs/${job.id}/render`, { method: "POST" });
    busy = true;
    controls();
    watch(epoch);
  } catch (e) {
    error(e.message);
  }
};
$("cancel").onclick = async () => {
  if (!job) return;
  try {
    await api(`/api/jobs/${job.id}/cancel`, { method: "POST" });
    status("正在停止本机处理", "当前模型帧处理结束后会停止，请稍等。");
  } catch (e) {
    error(e.message);
  }
};
$("reset").onclick = async () => {
  if (busy) {
    await $("cancel").onclick();
    error("已请求取消。待停止后再点清空，删除本机素材。");
    return;
  }
  try {
    if (job) await api(`/api/jobs/${job.id}`, { method: "DELETE" });
    epoch++;
    clearTimeout(poll);
    job = null;
    files = { a: null, b: null };
    for (const u of Object.values(urls)) URL.revokeObjectURL(u);
    urls = {};
    for (const id of [
      "sourceVideo",
      "referenceVideo",
      "referenceImage",
      "originalResult",
      "output",
    ]) {
      const el = $(id);
      if (el.pause) el.pause();
      el.removeAttribute("src");
    }
    for (const id of [
      "infoA",
      "infoB",
      "review",
      "result",
      "referenceImage",
      "referenceVideo",
    ])
      $(id).hidden = true;
    $("emptyA").hidden = $("emptyB").hidden = false;
    $("accept").checked = false;
    error();
    status("已清空，本机任务文件已删除", "选择新的 A 和 B，先检查第一帧效果。");
    controls();
  } catch (e) {
    error(e.message);
  }
};
