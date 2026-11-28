# Pet Recast · 宠物换角

[打开网站](https://pet-recast-20261127.jamesbonds520.chatgpt.site) · [下载完整代码包](https://github.com/Jameslovecs/pet-recast/releases/download/v0.1.0/pet-recast-code.zip)

上传视频 A，上传照片或视频 B，在浏览器内调整位置、大小、移动起终点和背景去色，导出合成短片。

**当前版本是可运行的本地手动合成网站，不是 AI 自然换宠。** 不自动移除 A 的宠物、不迁移其骨骼动作、不补全遮挡背景。真实模型调用数为 0。网站明确展示这些限制。

## 本机运行

需要 Python 3，无需安装应用依赖，无需 API key：

```bash
python3 server.py
```

打开 http://127.0.0.1:8765/ 。端口冲突可用 `python3 server.py --port 8766`。
服务器只提供 `dist/` 静态文件，不接收上传。不要直接双击 HTML，ES module 需要 HTTP。

## 使用

1. 点击“试试示例”可立即体验原创狗、猫、仓鼠场景并导出。
2. 上传 3–8 秒的视频 A（≤50 MB）。选择照片或 ≤30 秒视频 B（≤50 MB）。
3. 推荐透明 PNG。纯色背景可选择“移除背景色”并设置颜色/强度；其他照片可选择椭圆裁切。
4. 拖动或点击画面设置 B 的位置，调整大小；可分别设置起点和终点，或者选择固定位置。
5. 播放预览，然后“生成合成视频”。保持页面前台，等待约一个片长。可以取消。
6. 查看原片与结果，下载视频。文件只保留在当前页面内存中；刷新即清空。

## 支持与限制

- 推荐桌面 Chrome / Edge。已在 Mac 的 Chrome 实测；手机只测试了 390px 浏览器视口，不代表真机 Safari 验证。
- 默认 WebM（VP9/VP8），支持时可回退 MP4。已补充 WebM 时长信息，实际下载文件可解码播放。不同播放器的兼容性不保证。
- 输出为无声视频，最大长边 1280px，目标 30fps；浏览器实时录制可能掉帧。
- B 使用自身画面/动作，短视频循环；只有平移起终点插值，没有自动跟踪、姿态迁移、光照匹配或毛发分割。
- 原宠物没有被智能擦除，可能露出；色键会误去除同色毛发。请使用合适的透明素材并手动覆盖。
- 示例场景由 Canvas 原创绘制；能重绘已知背景，所以看起来比任意真实素材更整洁。这不能证明 AI 换宠能力。
- 同物种是使用约束，没有自动物种或人物识别。页面和提示面向宠物，不支持或宣传真人身份替换。
- 本地网页应用没有 `fetch`/XHR、分析脚本、外部字体、用户素材上传或云端生成。网站托管服务仍会收到访问网页所必需的 HTTP 请求。

## AI 接入边界

`dist/provider.js` 定义 `capabilities`、`submit`、`status`、`cancel` 接口。当前实现明确报 `AI_PROVIDER_NOT_CONFIGURED`，不接受密钥、不发送文件。

真正接通还需要：用户授权模型/费用/素材外发，服务端密钥管理和鉴权，上传/轮询/取消/下载实现，预算限额与数据删除策略，以及真实宠物身份、动作、背景保持测试。仅填写 API key 不会让当前静态网站自动具备 AI 替换能力。候选官方端点和价格见 [RESEARCH.md](RESEARCH.md)。

## 开发与测试

```bash
npm ci
npm run check
# 另一个终端保持 python3 server.py 运行
npm test
node tests/regression.mjs
```

测试使用系统安装的 Google Chrome，通过实际页面入口点击、上传、生成、下载和播放，不调用模型。测试自制素材、报告、截图、视频写入忽略的 `artifacts/`。`TEST_URL=https://…/ npm test` 可对部署入口重跑。

运行时文件已包含在 `dist/`，不需要 npm。WebM 元数据库遵循 MIT，许可证位于 `dist/vendor/LICENSE.txt`。重新生成 vendor：

```bash
npx esbuild tests/vendor-entry.mjs --bundle --format=esm --outfile=dist/vendor/fix-webm.js
```

## 部署

直接将 `dist/` 托管到任意静态 HTTPS 服务即可。已发布位置及验证见 [DELIVERY.md](DELIVERY.md)。不需要数据库、上传存储或付费 API。
