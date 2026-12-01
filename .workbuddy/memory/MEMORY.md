# 快手广告工作台 —— 长期项目记忆

## 定位与技术栈
磁力引擎开放平台（MAPI/DSP）批量上计划+盯盘工作台。React18+TS+Vite+AntD5+ECharts / NestJS10+Prisma5+SQLite / `packages/shared` 为枚举·限额·错误分类唯一来源。Electron 直接 fork 后端进程。版本已发行至 **0.6.2**。
**运行形态（2026-11-17 起：无窗口后台）**：双击 `启动网页版.cmd`（纯 ASCII，仅调 `node tools/web-launch.cjs`）→ 脚本先把「服务+看护」转交给一个**无可见窗口**的后台进程（PowerShell `Start-Process -WindowStyle Hidden` 起自己带 `--hidden`），自身立即退出 → 黑窗口自动关闭、自动开浏览器。服务已在跑时双击只开网页秒退。`--keep-console` 保留窗口排查。数据 `DATA_DIR=%APPDATA%/快手投放工作台`、`WEB_DIST=apps/web/dist`、7801 同源托管。**桌面版与网页版不可同时运行**（token 轮换互踢）。停止：`停止网页版.cmd`（先 `taskkill /T` 杀 `.runtime/launcher-7801.pid` 的看护树，再杀端口；只杀端口会被守护 6s 拉回）。
🚫 安全策略禁用 `Add-Type` / `wscript.exe`（LOLBin），别再用它们做窗口隐藏；`schtasks.exe` 在工具沙箱内也被禁。
⚠️ 批处理坑：**.cmd 必须纯 ASCII + CRLF 换行**。中文路径/中文提示在 GBK 控制台下会被读花（曾出现 DATA_DIR 静默失效→连到空开发库、前端 404；LF 换行→单词被截断报 `'ishou' 不是内部命令`）。所有中文路径逻辑放 Node 脚本里（Node 固定 UTF-8）。
已推 Gitee 私有仓库 `Sakura777777/kuaishou-batch-setup`（凭据在 Windows 凭据管理器，直接 git push 即可）。
**双远端**：`origin`=Gitee、`github`=GitHub 私有 `bnali275236/kuaishou-batch-setup`（本机凭据管理器已有 GitHub PAT，scopes: gist/read:org/repo/workflow，无需再要令牌）。同步命令：`git push origin master && git push github master`。
⚠️ 工具会话里起的后端进程会被回收，长驻服务必须由用户双击启动（或做开机自启）。

## 架构三原则
1 密钥不过河（secret/token 只在后端）2 一切外部调用走统一 MapiGateway 3 本地库是唯一事实源（先落库再执行）

## 授权模型
`AuthGrant(1)──<OauthAccount(N)`，token 只存 AuthGrant。授权页 `developers.e.kuaishou.com/tools/authorize`，**oauth_type 必填**（advertiser/agent/ad_social/series）。
入口：`LUOPAN`（推荐，罗盘+用户授权覆盖全部账户）/ `ADVERTISER`（磁力智投账户授权）/ `AGENT`（agent，强制 USER）。authType 随 state 带出：USER=全部账户 / ACCOUNT=勾选账户；state=`<随机>.<entry>.<type>`（解析兼容两段）。批量接入=LUOPAN+罗盘+「基于用户授权」；账户清单每日 07:10 自动对齐。

## ⚠️ token 生命周期
access 1 天 / refresh 30 天，**刷新即轮换（旧的立即失效）**→ 不能多设备复制 token，只能共享一个后端。约 3 周不启动 refresh 到点就死（NEED_REAUTH + 402005）；`refreshTokenExpiresAt` 不可当真实有效期（刷新失败时被写成 now+30d）。可用性只看 `AuthGrant.status`/`lastError`/返回码（402005 refresh 错 / 402012 应用下线）。**数据全空先查 grant status**，OauthAccount 全 ACTIVE 不代表能用。

## 平台硬约束
计划/组层无批量创建接口（仅创意 batch_update）→ 自研本地任务状态机；实时报表仅近 7 天（T-1 次日 09:00 更新）→ 本地落库+异步补历史；限流 1000 QPM（创编 600/400/200）；异步报表任务 20 次/日；金额单位厘（yuanToLi/liToYuan）；scope 三段一次全申请；业务接口 Access-Token 头。

## 接口实测（勿凭文档臆断）
- approval/list 参数全放 JSON body；外壳 `{result,message,data}`，返回 details+isEnd，page≤200
- 401000=业务校验不通过（已按官方 13.2 补 30+ 条，别关键字兜底）；402012=应用下线
- 状态更新只传复数主键（单复数同传报 401000 重复id）；必须检查响应 `errors`（否则部分失败被瞒成成功）
- 平台会静默改写字段（scene_id/app_id/image_token）→ 回读只比对名称
- ⚠️ **版位 scene_id 铁律**（2026-11-06 实测纠错）：**只传 `scene_id:[6]`（上下滑大屏）能建成功**；
  传 `[6,7]` 或 `[7]` 报 401000「信息流广告位已下线」——**这句文案会误导成 6 下线，实际是 7 不可用**。
  `[1]` 优选可用但账户在联盟优选白名单时会**静默扩成 [1,10]**（10=联盟，用户明确拒绝）。
  → 结论：要纯站内信息流，只填 `[6]`，绝不带 1 或 7；组列表/详情用 `scene_id`（**单数**）回读核验。
- **前缀陷阱**：创建/查询 `gw/dsp/{campaign,unit,creative}/*`；状态更新 `v1/{campaign,ad_unit,creative}/update/status`，不可互相外推；三层入参一致：advertiser_id+批量字段+put_status(1/2/3)
- **报表口径**：show=封面曝光（勿用）；**aclick=素材曝光=展示数**（点击率/千展分母）；photo_click 勿用；bclick=点击数；click_1k_cost=千展。三列须可互相验算
- 素材报表 material_report：view_type=5 必传、page≤1000、近 7 天、无素材名
- 业务接口 base=`ad.e.kuaishou.com`；token 放 Access-Token 头（放 body 报 402003）
- 异步任务三件套 create/list/download；view_type：1 账户 / 5 视频（**素材维度可补 6 个月**，photo_ids 仅 5/7/8 可用）；CSV 坑：无投放返回 blank content 要写零行、stat_hour=0 落库转 -1、ad_scene 拆多行按日聚合
- 视频 photo_id 19 位超 JS 安全整数→字符串透传；创意里 photo_id=视频 ID、image_token=封面
- 文档直连：POST `developers.e.../platform/document/detail`，须带 Origin+Referer，body `{docType:"DSP",documentId}`；常用 2259/2262/2265/2080/1992/2017/2057/2096
- `AccountNotAuthorizedError`/`TokenExpiredError` 继承 MapiError，网关保留已分类异常不降级 UNKNOWN

## 盯盘/层级操作
`ReportDailyStat`（账户+日期+statHour 唯一，**-1=日行**）；缺失日写零行占位；定时启动 90s / 每小时 :40 / 09:20。`MaterialDailyStat` 整段替换。改时段须先回读组（unit_name+bid_type 必填）；组出价可批量；组/计划预算单组（计划 0=不限）。🚫 所有账户写操作过 readOnly 拦截。UAX 账户创意列表空正常、组出价 0。
⚠️ **T-1 定稿落库链路（2026-11-26 修）**：`overview` 只对「缺失日」回补，已有日行永不刷新；T-1 定稿修正**只能靠 09:20 syncWindow**。该窗口原取 today-7，而平台实时边界是 today-6 → assertRange 每户抛错（日志「失败 21 个」），等于定稿从没刷过。已改 today-(LOOKBACK-1) 并在 syncHistory 内夹边界。**核对日报表必须回平台取定稿**（`tools/sync-daily-sheet.cjs --all`），别信本地库/工作台页面数字。

## P1 创编
一行=计划→组→创意链路（type 2/7/5）；任务引擎 seq=层×10000+行，父失败子 SKIP、断点续跑、幂等键。只有**组**能创建时带 put_status → 计划/创意收尾补调 update/status，失败降级警告（[警告] 前缀）。UAX 三件套：auto_adjust=1+auto_build=1+auto_build_name_rule（须含[日期][序号]）。**payload 建任务时冻结** → 重试前必须 `refreshFailedPayloads()` 重建。

## 工程约定
新平台调用须登记 `MAPI_PATHS`；ID 一律 String 存储（toId 还原）；server tsconfig `incremental:false`；发版递增 electron 版本号；xlsx chunk 体积警告良性。迁移用 `prisma migrate deploy`（CLI 在根 `node_modules/prisma/build/index.js`）。

**命名铁律（2026-11-23 用户拍板）**：计划/组名 = `PZ<户号>-<素材批次>-<出价方式>-<投放类型>-<转化目标>-<MMDD>`，例 `PZ618-新素材-最大转化-常规-激活-1123`（最大转化=MCB / 出价=OCPX；常规=站内信息流 [6] / UAX；激活=ocpx180）。多组从 `-02` 起。**创意名 = 素材名去扩展名**，绝不能留 `新建自定义创意_...` 默认名。统一由 `tools/naming.cjs` 生成，别在脚本里手拼。创意改名走 `PLAN_PATHS.CREATIVE_UPDATE`（只传 advertiser_id+creative_id+creative_name 即可，增量更新；回读有 5~8s 延迟）。

## ⚠️ 打包护栏（单次调用删>50 文件即抛错）
vite emptyOutDir 关掉、由 stage.js `pruneUnreferencedAssets()` 清（须扫全部文本防误删 xlsx chunk）；staging 不跑 prisma generate 改 copyOver（打包前先 db:generate）；electron-builder 尾部 exit 1 无害，只看 `release/快手投放工作台 Setup <ver>.exe` 是否生成。

## ⚠️ 升级白屏（0.5.1 事故已根治）
根因 express.static 缓存 index.html → 新 bundle hash 失配 → MIME 白屏。三层根治：no-store / clearCacheOnUpgrade / 加载失败兜底提示。排障用 `--remote-debugging-port`+CDP；GUI 验活用 `Start-Process explorer.exe`。诊断脚本在 `.tmp-diag/`。

## 账户现状
124276382 已失效（**token 有效 ≠ 账户在授权范围内**）。现用罗盘凭证 #6（LUOPAN+USER）127 账户 ACTIVE。账户名称同步（0.6.2）：`OauthAccount.nameSyncedAt`，回填先补缺失、再刷 >24h 最旧优先；账户行有「刷新名称」按钮（POST /api/oauth/accounts/:id/refresh-name）。

## ✅ 素材本地上传 + 应用中心（2026-11-17）
- 素材：`POST /api/plan/assets/videos/upload`（**裸二进制** octet-stream，query 带 advertiserId/name/fileName，500MB 上限）+ 前端 `api/client.uploadBinary()`（XHR 进度）。不引 multer，`common/raw-body.ts` 流式读取。入口在「选择素材」弹窗。
- 应用中心：`/appcenter` 页 + `modules/appcenter`。链路 upload/apk（拿 `blob_store_key`）→ app/create/android（app_info+app_privacy_info+package_info）→ 平台审核 → app/release（发布后 package_id 才可绑单元）→ app/online/offline。
- ⚠️ `app/list` 的 `list_type` **必填**（省了报 401000「list_type 填写有误」）；「全部」要并发查 1 自有 + 2 共享再按 package_id 去重。资产口径是 `app/list`，创编口径才是 `app/release/list`（只含已发布）。
- 写操作统一 `assertWritable()`：代投白名单账户禁止上传/创建。

## 平台口径查询（2026-12-01）
左侧菜单「口径查询」`/ask`：前端 `apps/web/src/pages/AskPage.tsx` + 极简 md 渲染 `components/MiniMarkdown.tsx`；后端模块 `modules/qingsong`（controller `/api/qingsong/{status,key,ask}`）→ 转发青松知识库 `POST ad.e.kuaishou.com/rest/dsp/portal/jarvis/skill/chat`（Bearer app-key，req_type=KNOWLEDGE_CHAT，skill=qingsong_ads_qa，90s 超时）。
app-key 三级读取：`ADS_QA_APP_KEY` → `<DATA_DIR>/qingsong.json`（页面「配置密钥」写入，mode 600）→ `~/.codex/kuaishou-ads-qingsong-skills/config.json`（skill 默认位置，当前 source=skill）。
⚠️ 只做知识问答：拿不到账户数据、不能改计划、不走 MAPI 配额。CLI 等价入口 `node tools/ask-qs.cjs "问题"`。
实测口径（可直接引用）：素材 1080p / 码率≥1000kbps / 帧率≥20fps / 音频≥64kbps / 5s~10min；scene_id 1优选 6上下滑大屏 7双列（信息流）/ 5联盟 10联盟场景 24激励视频 27开屏 39搜索；人群包定向覆盖建议≥3000万、带包出价上浮 10~20%、在投单元≥10 且素材≥10。

## 待确认
告警通道（P2 用）：企微 / 飞书 / 邮件；素材看板 6 个月回溯方案已定未实施。

## ffmpeg 获取方式（2026-11-06 起）
官网包国内 23KB/s 下不动；用 ffmpeg-installer-win32-x64-4.1.0.tgz 12 秒拿到 ffmpeg.exe（4.1，含 libx264）。平台视频码率门槛≈1000kbps，重编码按 2000k 出。

## ✅ 任务引擎默认投放（2026-11-09 改）
`DEFAULT_INITIAL_STATUS` 已改为 **RUNNING**（用户拍板：账户日预算卡上限，创建即暂停只会白丢流量；风控交给事后关停）。POST /api/plan/tasks 不传 initialStatus 即直接投放；需要人工复核时显式传 `initialStatus:'PAUSED'`（此时 enforcePaused 收尾把计划压暂停，仅 CAMPAIGN 层）。仍建议脚本建完回读自查（scene/bid/文案一致性）+ 收尾再 RUN 一次幂等。
**状态查询必须用 `POST /api/manage/structure/by-ids`**：平台 campaign/list 全量列表在 UAX 账户下不返回常规计划（386 全量 372 条全是 UAX），全量列表查状态等于盲查。巡检 tools/monitor.cjs 的 ensureRunning()（A8）每小时核验近 36h 计划、发现暂停立即重开并告警，豁免名单 `.runtime/pause-exempt.json`。
自动执行器 tools/auto-exec.cjs（B档已授权)：K1≥36元0激活 / K2≥54元CPA≥18 关停，B1/B2/B3 出价区间 [8,10]；UNIT payload 的 cpa_bid 单位是厘。效果台账 tools/auto-effects.cjs：动作前后快照 + 6h/24h 宽松回看。
平台枚举坑：unit payload 的 `package_id` 是**数字包 ID**（1099685944711），不是包名 com.pzds.pzds。

## MCB/稳投/人群包 平台硬约束（2026-11-24 实测）
- MCB 计划：**计划层 bid_type=1 + 组层 bid_type=12**，缺计划层声明报「非MCB计划不能创建MCB广告组」；搜索广告同样适用。
- 周期稳投必须挂全自动投放（auto_manage=1）；**稳投计划 API 不能启停**（401000「稳定周期投放计划不能启停」），建出即投放态。
- 4030006「非目标用户人群包」是仅排除包（population 正向传被拒）；618 的两个自建标签包未共享到其他账户。
- UAX 行（autoManage=1）：引擎只建计划层，组/创意平台自动搭建；beginTime 等组字段仅过本地校验不下发。

## 素材共享库（2026-11-25 用户确认）
用户已开启快手**共享视频库**：素材只需上传 1 个账户，全部账户可见可用（实测同签名素材跨户同 photo_id）。**以后新素材只传一个户（默认 618）**，不要批量传 6 户。创意引用 photo_id 跨户直接可用。素材级报表仍按账户维度分别同步。

## 年龄定向（2026-11-26 实测纠错）
`ages_range_v2`（12 档 String[]）才是细分年龄：18=18-23 / 24=24-30 / **31=31-35** / 36=36-40 / 41=41-45 / 46=46-49 / 50 / 55 / 60 / 65 / 70 / 75=75-100。要 18-35 就传 `['18','24','31']`。老的 `ages_range` 只有 5 档（31=31-40），拿不到 35 断点。`age_v2={min,max}` 可自定义区间（max-min≥5、18≤min≤75）但与 ages_range_v2 互斥且精准度低。清定向字段必须显式传 null（缺省=平台保留原值）。
⚠️ **搜索广告不支持年龄定向**：UNIT 创建报 401000「搜索广告仅白名单用户支持定向年龄」，需渠道加白。凡是「搜索户 + 年龄」的需求先确认这一点。
⚠️ **搜索词审核（2026-11-30 实测）**：官方枚举 status 101删/102审核失败/103审核中/104暂停/105投放中/106待送审；review_status 1审核中/2通过/3未通过/7待送审。**「代练/陪玩」类通用词必被拒**（valorant代练、无畏契约陪玩、三角洲行动代练…），只有「XX电竞」品牌词能过 → 搜索户灌词后必查 status=102 占比，否则会把流量削到只剩品牌词而误判成「拒审/无素材」。官方另明确**搜索广告建议不设人群包定向**（主动搜索意图），词+人群包双重收窄会直接零曝光。
⚠️ **组 status 语义**：`status=20` 且 `review_detail="投放中"` 是**正常在线**；`status=1` 反而是「广告计划已暂停」导致的失效。别把 20 当拒审（拒审要看创意 `reject_video_snapshot` / 词 `status=102`）。

## 数据推送（2026-11-27 用户拍板）
**所有推送默认发到钉钉私人小群**（monitor.config.json 的 `dingtalk.groupId`，群名「盼之电竞监控日报群」，1 人私群），不要再问。
统一脚本 `tools/push-hourly.cjs`（`--label` 标题时间 / `--suffix` 计划日期后缀 / `--dry` / `--quiet`）：四户 619/620/621/622 当日数据 + 环比增量 + 实时组出价 + 在投校验 + 账户预算。
数据新鲜度：`/api/report/overview` 对**今天**走平台实时接口（过去日期读本地库），每次调用都重新拉平台并回写本地 → 每次推送都是新数；卡片头打印「数据时间 + 拉取耗时」。用户明确要求「一定要更新了再推准确数据」，别用本地缓存值。

## 评论区（2026-11-30）
MAPI 评论接口可用：list / tree / reply / shield / setTop / cancelTop（`/rest/openapi/v1/comment/*`）。
⚠️ page_size **上限 100**，传 200 静默返回 total_count=0。同一快手号跨账户投放同一视频时 comment_id 相同 → 必须按 comment_id 去重（否则 5 户 5 份）。
⚠️ **自己发的回复也会出现在 list 里**（`comment_author_id == photo_author_id`，其自身 reply_status=1）→ 必须剔除，否则「未回复」虚高、出现「回复自己」；被回复的一级评论 reply_status 会正确置 2。tree 保留但打 isSelf。
只覆盖广告视频评论；无删除接口，屏蔽单向不可解。工作台入口：左侧「评论区」`/comments`（模块 `apps/server/src/modules/comment`）。
⚠️ **接口没有「负面评论」标记**：回复/屏蔽都只能靠本地规则（`replyTemplates.ts` 的 `shieldVerdict()`，7 类：同行引流/竞品拉踩/负面差评/辱骂/灰产/外链/维权举报）；`shield_type` 是屏蔽方式（1=内容关键词自动 3=手动 4=平台隐藏），不是情绪判定。平台后台的「评论类型=负面」筛选取不到。
