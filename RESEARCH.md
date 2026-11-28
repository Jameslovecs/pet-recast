# 视频替换接入核查

核查日：2026-11-27（美国太平洋时间）。仅查阅官方文档与官方 SDK；未发送素材，未购买积分，未调用生成服务。接口存在不代表宠物身份/动作保持已经验证。

## 官方候选与实际输入

所有下述 Runway 候选使用 `POST /v1/video_to_video`，但输入模式不同。

| 候选 | 源视频 A | 照片 B / 多参考图 | 额外视频 B | 适用判断 |
|---|---|---|---|---|
| Aleph 2.0 `aleph2` | `videoUri` | 最多 5 张定时 `keyframes`，是目标画面引导，不能等同独立身份照 | 此请求类型未提供第二参考视频字段 | 更适合先编辑关键帧再传播到视频 |
| Kling O3 Standard/Pro | `promptVideo` | `references` 最多 4 张 | 所核查类型未提供第二参考视频字段 | 可作为 A + 身份照片候选 |
| Seedance 2.5 | `promptVideo`，必须用 `mode: edit`、`duration: auto`，不能同时指定 ratio | `references` 最多 30 张 | `referenceVideos`，参考视频合计不超过 30 秒 | A + 图片/视频 B 的候选；需实际测试身份和动作保持 |

来源：[官方 Python SDK 请求类型](https://github.com/runwayml/sdk-python/blob/main/src/runwayml/types/video_to_video_create_params.py)。这里的字段支持判断依据 schema，不是实测生成结果。

[官方视频编辑指南](https://dev.runway.com/learn/edit-and-finish-video-api)给出 Aleph 2.0 的 2–30 秒输入与最高 1080p 输出；关键帧最好先做成“目标主体已经在原场景中的画面”。同一指南明确区分编辑源视频与用视频作为新片参考，因此不能把任意 video-to-video 宣称为精确换宠。Seedance 2.5 的 reference 默认模式也不能误当 edit。

## 费用

[官方价格表](https://docs.dev.runwayml.com/guides/pricing/)：1 credit = US$0.01。Aleph 2.0 为 28 credits/秒、最低 56；3–8 秒基础生成约 US$0.84–2.24。Kling O3 Standard 为 13 credits/秒，Pro 为 17，视频编辑按输入时长计费；3–8 秒约 US$0.39–1.04 / US$0.51–1.36。上述不含税、重试、前置关键帧生成、存储和高级输出附加费。其他候选应按最终分辨率/输入重新报价，不假设免费额度，也不自动充值。

## 素材与数据

[官方临时上传](https://docs.dev.runwayml.com/assets/uploads/)：需要已购买积分，文件 512 bytes–200 MB，`runway://` URI 有效 24 小时，有上传频率限制。URI 到期不等于已证明所有日志/备份已删除。API 使用将把素材发送到供应商；若选择第三方模型，还涉及下游处理者。

[企业第三方模型 FAQ](https://help.runwayml.com/hc/en-us/articles/51248305153683-Enterprise-FAQ-Third-party-Models-in-Runway)说明企业合同的数据约束。不能把企业承诺自动推广到用户尚未选择的普通账户；当前未验证该用户账户的保留期、训练使用、地区或删除条款。接入前需针对实际账户核对并取得素材外发许可。

## 实现决定

当前仅交付免费本地 Canvas 合成，不连接任何生成 API。候选文档不能作为“真实宠物已替换成功”的证据。真正端到端缺少授权凭证/预算/外发许可、服务端适配器以及真实宠物一致性测试。`dist/provider.js` 只是可插拔契约，不是已工作的供应商集成。

## OpenAI Sora 排除项

[OpenAI 官方退役列表](https://developers.openai.com/api/docs/deprecations/)列出 Videos API、Sora 2 与 Sora 2 Pro 已于 2026-09-24 关闭，且没有一对一替代方案。因此本次不把旧 Sora 端点作为可用实现，也不沿用旧接口价格。
