# 620 付费户半小时播报 —— 执行记录

- 任务：每半小时跑 `node tools/push-620-halfhour.cjs`，报告今日累计消耗/激活/付费/成本；7801 无响应时先跑 `node tools/ensure-backend.cjs` 再重试。只推数据，不做投放操作。

## 历史
- 2026-11-24 22:00：一次成功（后端 7801 正常，无需 ensure-backend）。今日累计 消耗 504.16 / 激活 41 / 付费 0，CPA≈12.30，脚本内置推送 success:true。
