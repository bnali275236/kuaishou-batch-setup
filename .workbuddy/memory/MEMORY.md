# 快手广告工作台 —— 长期项目记忆

## 定位/栈/运行
磁力引擎（MAPI/DSP）批量上计划 + 盯盘工作台。React18+TS+Vite+AntD5+ECharts / NestJS10+Prisma5+SQLite；`packages/shared` 是枚举·限额·错误分类唯一来源。已发行 0.6.2。
**运行形态（2026-11-17 起无窗口）**：双击 `启动网页版.cmd`（纯 ASCII，只调 `node tools/web-launch.cjs`）→ 把「服务+看护」交给 `Start-Process -WindowStyle Hidden --hidden` 的后台进程后自身退出、自动开浏览器；服务在跑时只开网页秒退。`--keep-console` 排查。`DATA_DIR=%APPDATA%/快手投放工作台`、`WEB_DIST=apps/web/dist`、7801 同源。**桌面版与网页版不能同时跑**（token 轮换互踢）。停止 `停止网页版.cmd`（先 `taskkill /T` 杀 `.runtime/launcher-7801.pid` 看护树再杀端口；只杀端口 6s 被拉回）。后端重启用 `POST /api/system/restart`（写重启标记后 exit，看护拉起新 dist）。
🚫 安全策略禁 `Add-Type`/`wscript.exe`；沙箱禁 `schtasks.exe`。
⚠️ .cmd 必须纯 ASCII + CRLF（GBK 下中文路径会读花→连空库/前端 404；LF→单词截断 `'ishou' 不是内部命令`）。中文路径逻辑全放 Node。
双远端：`origin`=Gitee `Sakura777777/kuaishou-batch-setup`、`github`=`bnali275236/kuaishou-batch-setup`（凭据管理器已有 PAT）。`git push origin master && git push github master`（GitHub 偶发连接重置，重试即可）。
⚠️ 工具会话起的后端会被回收，长驻服务须用户双击启动。

## 架构/授权/token
三原则：密钥不过河（secret/token 只在后端）；一切外部调用走 MapiGateway；本地库唯一事实源（先落库再执行）。
`AuthGrant(1)──<OauthAccount(N)`，token 只存 grant。授权 `developers.e.kuaishou.com/tools/authorize`，**oauth_type 必填**。入口 LUOPAN（推荐，罗盘+用户授权覆盖全部账户）/ ADVERTISER / AGENT（强制 USER）；authType：USER=全部账户、ACCOUNT=勾选账户；state=`<随机>.<entry>.<type>`。批量接入=LUOPAN+罗盘+「基于用户授权」；账户清单每日 07:10 对齐。
access 1 天 / refresh 30 天，**刷新即轮换**→ 只能共享一个后端。约 3 周不启动 refresh 会死（NEED_REAUTH+402005）；`refreshTokenExpiresAt` 不可信。可用性只看 `AuthGrant.status/lastError/返回码`（402005 refresh 错 / 402012 应用下线）。**数据全空先查 grant status**。账户名同步（0.6.2）：`OauthAccount.nameSyncedAt`，先补缺失再刷 >24h 最旧；行内「刷新名称」`POST /api/oauth/accounts/:id/refresh-name`。

## 平台硬约束
计划/组无批量创建（仅创意 batch_update）→ 自研任务状态机；实时报表仅近 7 天（T-1 次日 09:00 定稿）→ 落库+异步补历史；限流 1000 QPM（创编 600/400/200）；异步报表 20 次/日；金额单位厘（yuanToLi/liToYuan）；业务接口 base=`ad.e.kuaishou.com`，token 放 `Access-Token` 头（放 body 报 402003）。

## 接口实测（勿凭文档臆断）
- 外壳 `{result,message,data}`；approval/list 参数全放 body，details+isEnd，page≤200。
- 401000=业务校验不通过；**状态更新只传复数主键**（单复数同传报 401000 重复 id）；必须检查响应 `errors`，否则部分失败被瞒成成功。
- 平台会静默改写字段（scene_id/app_id/image_token）→ 回读只比对名称。
- **前缀陷阱**：创建/查询 `gw/dsp/{campaign,unit,creative}/*`；状态更新 `v1/{campaign,ad_unit,creative}/update/status`，不可外推。三层入参：advertiser_id + 批量字段 + put_status(1/2/3)。
- ⚠️ **版位**：只传 `scene_id:[6]` 能建；`[6,7]`/`[7]` 报 401000「信息流广告位已下线」（**7 不可用**）；`[1]` 在联盟优选白名单会静默扩成 `[1,10]`（用户拒绝）。组列表/详情用 `scene_id` 单数回读。
- **报表口径**：show=封面曝光（勿用）；**aclick=素材曝光=展示数**（点击率/千展分母）；photo_click 勿用；bclick=点击数；click_1k_cost=千展。三列须互相验算。
- 素材报表 view_type=5 必传、page≤1000、近 7 天、无素材名。异步任务 create/list/download：view_type 1 账户 / 5 视频（素材维度可补 6 个月，photo_ids 仅 5/7/8）；CSV 坑：无投放 blank content 要写零行、stat_hour=0 落库转 -1、ad_scene 拆多行按日聚合。
- 视频 photo_id 19 位超 JS 安全整数→字符串透传；创意里 photo_id=视频 ID、image_token=封面。
- 文档直连 POST `developers.e.../platform/document/detail`（带 Origin+Referer，body `{docType:"DSP",documentId}`）；常用 2259/2260/2262/2263/2265/2080/1992/2017/2057/2096。
- `AccountNotAuthorizedError`/`TokenExpiredError` 继承 MapiError，网关保留分类不降级 UNKNOWN。
- **更新接口可改字段**：计划 `campaign/update`=campaign_name/day_budget（≥500 元、≥当日花费 120% 与改前较小者、≥组出价、0=不限）/day_budget_schedule；组 `unit/update`=unit_name/put_status/bid/cpa_bid/deep_conversion_bid/起止时间/schedule_time/day_budget/roi_ratio/target(全量替换)/im_message_mount/adv_card，**bid_type 不可改、组下有创意时 scene_id 不可改**；创意 `creative/update` 增量。**只有状态是批量接口**，出价/预算/改名必须逐条。

## 创编引擎/命名
一行=计划→组→创意（type 2/7/5）；seq=层×10000+行，父失败子 SKIP、断点续跑、幂等键。只有**组**能创建时带 put_status → 计划/创意收尾补调 update/status，失败降级 `[警告]`。UAX：auto_adjust=1+auto_build=1+auto_build_name_rule（含[日期][序号]）。**payload 建任务时冻结** → 重试前 `refreshFailedPayloads()`。
命名铁律（2026-11-23 拍板）：`PZ<户号>-<素材批次>-<出价方式>-<投放类型>-<转化目标>-<MMDD>`（如 `PZ618-新素材-最大转化-常规-激活-1123`；最大转化=MCB、出价=OCPX、常规=站内信息流[6]/UAX、激活=ocpx180），多组从 `-02`；**创意名=素材名去扩展名**，禁 `新建自定义创意_...`。统一 `tools/naming.cjs`。创意改名走 `PLAN_PATHS.CREATIVE_UPDATE`（advertiser_id+creative_id+creative_name 增量，回读延迟 5~8s）。
MCB/稳投：MCB 需**计划层 bid_type=1 + 组层 bid_type=12**（搜索同样）；周期稳投必须 auto_manage=1 且 **API 不能启停**；4030006「非目标用户人群包」是仅排除包；UAX 行只建计划层。
`package_id` 用数字包 ID（1099685944711），不是包名。

## 盯盘/报表/巡检/自动执行
`ReportDailyStat`（账户+日期+statHour 唯一，**-1=日行**）；缺失日写零行；定时启动 90s / 每小时 :40 / 09:20。`MaterialDailyStat` 整段替换。改时段先回读组（unit_name+bid_type 必填）；组出价可批量；🚫 写操作全过 readOnly 拦截；UAX 创意列表空正常、组出价 0。
⚠️ **T-1 定稿链路（2026-11-26 修）**：`overview` 只回补「缺失日」，已有日行永不刷新 → 定稿只能靠 09:20 syncWindow；原取 today-7 而平台边界 today-6，assertRange 每户抛错（等于从没刷过）。已改 today-(LOOKBACK-1) 并夹边界。**核对日报表要回平台取定稿**（`tools/sync-daily-sheet.cjs --all`）。
`DEFAULT_INITIAL_STATUS=RUNNING`（2026-11-09 拍板）；POST /api/plan/tasks 不传 initialStatus 即投放，需复核传 `'PAUSED'`。
**状态查询用 `POST /api/manage/structure/by-ids`**：UAX 账户下 campaign/list 不返回常规计划，全量查状态=盲查。巡检 `tools/monitor.cjs` ensureRunning（A8）每小时核验近 36h 计划并重开，豁免 `.runtime/pause-exempt.json`（兼容 ids 数组与「ID: 说明」映射，滤 `_note`）。
自动执行 `tools/auto-exec.cjs`（K1≥36 元 0 激活 / K2≥54 元 CPA≥18 关停；B1/B2/B3 出价 [8,10]；cpa_bid 单位厘）；台账 `tools/auto-effects.cjs`。
盯盘四层（账户/计划/组/创意）勾选 + 启停：**生效状态 = 自身 putStatus ∧ 所属计划 putStatus**；层级行 key `${advertiserId}-${creativeId ?? unitId ?? campaignId}`。账户明细抽屉有多选 + 批量改预算/出价/改名（`/api/manage/{batch-budget,batch-bid,batch-rename}`，服务端并发池逐条下发，本地先拦平台下限：计划 500 / 组 100、出价 ≤0 或 >3000）。

## ✅ 一键优化（2026-12-01）
`modules/optimize`：`GET/POST /api/optimize/rules`（落 `<DATA_DIR>/optimize-rules.json`）、`POST /preview`（只读扫描）、`POST /apply`（按账户+层级分组调 manage.setStatus 暂停）。规则：区间 1/3/7 天、口径激活/转化数/付费、层级计划/组/创意、空耗（消耗≥阈值且**激活+转化+付费全为 0**——只看激活会把付费计划全判空耗）、成本过高（消耗≥X 且转化≥N 且单体成本≥Y）、只处理在投、跳过豁免名单、只读账户跳过。默认 空耗 30 元 / 成本 50 元·≥3 个·≥30 元。21 户全量扫描约 10s（并发 3）。

## 素材/应用中心/共享库
素材上传 `POST /api/plan/assets/videos/upload`（裸二进制 octet-stream，query 带 advertiserId/name/fileName，500MB）+ `api/client.uploadBinary()`（XHR 进度），`common/raw-body.ts` 流式读取（不引 multer）。
应用中心 `/appcenter`：upload/apk（blob_store_key）→ app/create/android → 审核 → app/release（发布后 package_id 才能绑单元）→ online/offline。⚠️ `app/list` 的 `list_type` 必填；「全部」= 并发查 1 自有 + 2 共享再按 package_id 去重；资产口径 `app/list`，创编口径 `app/release/list`。
**共享视频库已开**（2026-11-25）：新素材只传一个户（默认 618），跨户 photo_id 通用；素材报表仍按账户同步。
ffmpeg：用 `ffmpeg-installer-win32-x64-4.1.0.tgz`（官网 23KB/s 下不动）；平台门槛≈1000kbps，重编码按 2000k。

## 评论区（2026-11-30）
`/rest/openapi/v1/comment/{list,tree,reply,shield,setTop,cancelTop}`；入口 `/comments`（`modules/comment`）。
⚠️ page_size **上限 100**（200 静默 total_count=0）；跨账户同 comment_id 需去重合并；**自己发的回复也在 list 里**（`comment_author_id == photo_author_id`，自身 reply_status=1）必须剔除，被回复的一级评论会置 2；tree 保留并打 isSelf。接口**没有负面标记**，靠 `replyTemplates.ts` 的 `shieldVerdict()` 本地 7 分类（同行引流/竞品拉踩/负面/辱骂/灰产/外链/维权）；`shield_type` 是屏蔽方式（1 关键词自动 3 手动 4 平台隐藏）。无删除接口，屏蔽不可撤销。
筛选档位：全部/未回复/已回复/已屏蔽（未回复·已回复强制 shield_status=1；平台传 1 仍返回 shield_type=4，服务端按字段兜一遍）；默认只看一级评论。

## 口径查询（2026-12-01）
`/ask`（`AskPage`+`MiniMarkdown`）→ `modules/qingsong` → `POST ad.e.kuaishou.com/rest/dsp/portal/jarvis/skill/chat`（Bearer app-key，KNOWLEDGE_CHAT，skill=qingsong_ads_qa，90s）。key 三级：`ADS_QA_APP_KEY` → `<DATA_DIR>/qingsong.json` → `~/.codex/kuaishou-ads-qingsong-skills/config.json`（当前 source=skill）。只问答，拿不到账户数据、不占 MAPI 配额；CLI `tools/ask-qs.cjs`。
常用口径：素材 1080p/≥1000kbps/≥20fps/音频≥64kbps/5s~10min；scene_id 1 优选 6 上下滑 7 双列 5 联盟 10 联盟场景 24 激励 27 开屏 39 搜索；人群包覆盖≥3000 万、带包出价上浮 10~20%、在投单元≥10 且素材≥10。

## 数据推送（2026-11-27 拍板）
所有推送默认发钉钉私人小群（`monitor.config.json` 的 `dingtalk.groupId`「盼之电竞监控日报群」），不要再问。`tools/push-hourly.cjs`（`--label/--suffix/--dry/--quiet`）：四户当日数据+环比+实时组出价+在投校验+账户预算。`/api/report/overview` 对今天走平台实时接口并回写本地，每次推送都是新数，别用缓存。

## 定向（2026-11-26 纠错）
`ages_range_v2`（12 档 String[]）18/24/**31=31-35**/36/41/46/50/55/60/65/70/75（75=75-100）；18-35 传 `['18','24','31']`；老 `ages_range` 只有 5 档（31=31-40）。`age_v2={min,max}`（max-min≥5、18≤min≤75）与 v2 互斥且精度低。清定向须显式传 null。
⚠️ **搜索广告不支持年龄定向**（401000，需渠道加白）；搜索词「代练/陪玩」通用词必被拒，只有「XX电竞」品牌词能过 → 过滤 status=102 占比；官方建议搜索不设人群包。组 `status=20` 且 review_detail="投放中" 是正常在线，`status=1` 才是计划暂停导致失效。

## 工程约定
新平台调用登记 `MAPI_PATHS`；ID 一律 String（toId 还原）；server tsconfig `incremental:false`；发版递增 electron 版本；xlsx chunk 体积警告良性；迁移 `prisma migrate deploy`（CLI 在根 `node_modules/prisma/build/index.js`）。控制器统一写 `@Controller('api/xxx')`（无全局前缀）。

## ⚠️ 打包/升级
vite emptyOutDir 关掉，由 stage.js `pruneUnreferencedAssets()` 清（扫全部文本防误删 xlsx chunk）；staging 不跑 prisma generate 改 copyOver（打包前 db:generate）；electron-builder 尾部 exit 1 无害，只看 `release/快手投放工作台 Setup <ver>.exe`。单次调用删 >50 文件即抛错。
升级白屏（0.5.1 根治）：express.static 缓存 index.html → bundle hash 失配；三层修复 no-store / clearCacheOnUpgrade / 加载失败兜底。排障 `--remote-debugging-port`+CDP。

## 账户/待确认
124276382 已失效（token 有效 ≠ 在授权范围内）；现用罗盘凭证 #6（LUOPAN+USER）127 户 ACTIVE。
待确认：告警通道（企微/飞书/邮件）；素材看板 6 个月回溯方案已定未实施。
