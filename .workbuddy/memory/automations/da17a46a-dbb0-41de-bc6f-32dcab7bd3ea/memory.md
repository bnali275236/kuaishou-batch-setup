# 23:00 四户盯盘推送（automation da17a46a）

## 执行记录
- 2026-11-30 23:00：`node tools/push-hourly.cjs --label=23:00 --suffix=-1130 --only=619,620,621,622 --quiet` 首次即成功，钉钉群「盼之电竞监控日报群」推送 ok=true。
- 拉数耗时 1.5s，在投 4/4。

## 关键结论（后续复用）
- 合计 555.84 元 / 展示 14715 / 激活 18 / 付费 0。相比 21:30 基线（2.02 元 / 86 展示）为爆发式起量。
- **消耗几乎全部来自镜像计划 PZ619-…-1130M-2（campaign 13004246919）：550 元、13394 展示、15 激活、激活成本 36.67 元**。原计划 1130-2（有人群包 177032899）仅 19 展示 0 消耗 → 人群包掐量假设基本证实（但镜像同时改了年龄 18-49，非严格单变量）。
- 镜像创意审核已通过：put_status=1「投放中」、raw status=3、无 reject 快照，update_time 22:13:56（21:30 时还是 41 审核中）。平台实际返回码是 3 不是 52。
- 620 镜像同方向但量小：1416 展示 / 2.63 元 / 2 点击 / 0 付费；付费链路仍未验证。
- 621（搜索·激活）全天 0 展示 0 消耗，计划 putStatus=1 在投 → 疑似搜索词审核或搜索量问题，待查 status=102 占比。

## 排查经验
- 计划级实时报表接口 `POST /api/report/level/campaign`（body: advertiserId/startDate/endDate/granularity/pageSize）；返回行里**没有名称字段**，要靠 `/api/manage/structure`（level=campaign）自建 campaignId→name 映射。
- `/api/manage/structure/detail` 不存在（404），别浪费调用。
- structure 返回里的 `charge` 恒为 0，判断计划消耗必须走报表接口。
- 镜像计划命名 `-1130M-2`，正则要用 `-1130[A-Z]?(?:-\d+)?$` 才不漏。
