import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../prisma/prisma.service';

/**
 * 实时热点模块。
 *
 * 设计取向（用户拍板）：最省事、不占内存——
 * - 不引 TrendRadar（Python/Docker/常驻进程），直接抓各平台公开热榜接口（与 newsnow 同源思路）；
 * - 只保留各平台「最新一版快照」，每次抓取按平台整表替换，数据库体积恒定（百来行）；
 * - 定时每天早上抓一次（手动「立即刷新」随时可用），失败的平台静默跳过、保留上一版数据；
 * - 入库前过滤时政类词条（用途是信息流广告选题，文娱/梗类才是有效素材）。
 */

interface HotItem {
  rank: number;
  title: string;
  hotValue: string | null;
  url: string | null;
}

interface FetchResult {
  items: HotItem[];
}

/** 单平台定义：id 与库中 platform 字段一致 */
export interface PlatformDef {
  id: string;
  name: string;
  fetch: () => Promise<FetchResult>;
}

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

/** 带超时与 UA 的 GET；非 2xx 抛错由上层按平台吞掉 */
async function getJson(url: string, headers: Record<string, string> = {}): Promise<any> {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'application/json', ...headers },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** 热度值统一成「12.3 万」这种短文本 */
function fmtHot(n: number | undefined | null): string | null {
  if (n === undefined || n === null || Number.isNaN(n)) return null;
  if (n >= 10000_0000) return `${(n / 10000_0000).toFixed(1)} 亿`;
  if (n >= 10000) return `${(n / 10000).toFixed(1)} 万`;
  return String(Math.round(n));
}

/**
 * 时政类关键词黑名单：命中即丢弃。
 * 用途是信息流广告素材选题，领导人/外交/军事/司法/政策类词条不适用。
 * 词汇刻意选「出现基本就是时政」的高置信词，避免误杀文娱内容（如「歌手」「电影」不碰）。
 * 想放宽/收紧直接增删这张表。
 */
const POLITICS_KEYWORDS = [
  // 领导人与党政机构
  '习近平', '李强', '总理', '总统', '主席', '国务院', '中央政', '中办', '国办',
  '党组织', '党员', '党纪', '纪委', '纪检', '监委', '反腐', '巡视', '组织部长',
  '人大', '政协', '两会', '党代会', '政治局', '书记处', '省委', '市委', '区委',
  // 政策与会议
  '一号文件', '公报', '决议', '意见稿', '征求意见', '白皮书', '纲要', '规划纲要',
  '国务院联防', '新闻发布会', '国新办', '吹风会', '指示', '批示', '部署',
  // 外交与国际政治
  '外交部', '外长', '大使', '访华', '国事访问', '会晤', '峰会', 'G20', 'APEC',
  '金砖', '上合', '东盟', '联合国', '安理会', '制裁', '关税', '贸易战', '中美', '中俄',
  '中日', '中韩', '两岸', '台海', '统一大业', '一国两制', '涉港', '涉台', '涉疆', '涉藏',
  // 军事与安全
  '国防部', '解放军', '军演', '演习', '导弹', '核武', '火箭军', '东部战区', '南部战区',
  '台军', '美军', '北约', '无人机袭击', '停火', '停战', '宣战', '袭击',
  // 国际热点国家/地区（出现即大概率国际时政）
  '乌克兰', '俄罗斯', '以色列', '巴勒斯坦', '加沙', '伊朗', '叙利亚', '朝鲜', '韩国军方',
  '白宫', '五角大楼', '克宫', '克里姆林', '首相', '议会', '国会', '大选', '选举', '执政党',
  '脱欧', '政变', '戒严',
  // 外国政要（实测 2026-11-17：特朗普/金正恩类词条常上头条榜）
  '特朗普', '金正恩', '普京', '拜登', '泽连斯基', '内塔尼亚胡', '马克龙', '万斯', '哈里斯',
  '安倍', '默克尔', '卡斯特罗', '国宴',
  '特首', '行政长官', '李家超', '岑浩辉',
  // 国别表态类（「中方回应/美方称/日方」句式基本都属时政）
  '中方', '美方', '朝方', '日方', '韩方', '俄方', '伊方', '以外交',
  // 司法与案件通报
  '最高法', '最高检', '公安部', '法院', '检察院', '案情通报', '警方通报',
  '刑拘', '批捕', '开庭', '宣判', '判刑', '死刑', '判决书',
  // 2026-12-01 补：实测仍能漏过来的时政/领导人/外交类（热榜常客）
  '总书记', '朱德', '诞辰', '座谈会', '同志', '外交', '对华', '两国', '国旗', '天安门',
  '石破茂', '高市', '中朝', '访朝', '被判', '死缓', '受贿', '落马', '双开', '副省长',
  '省委书记', '副书记', '国情', '致电', '贺电', '白皮书',
];

/** 标题命中时政黑名单则过滤掉；返回是否被过滤 */
function isPolitical(title: string): boolean {
  return POLITICS_KEYWORDS.some((k) => title.includes(k));
}

export const HOT_PLATFORMS: PlatformDef[] = [
  {
    id: 'douyin',
    name: '抖音热榜',
    // 实测（2026-12-01）：iesdouyin 的 billboard/word 免登录可用；www.douyin.com 的 web 接口返回空体
    fetch: async () => {
      const j = await getJson('https://www.iesdouyin.com/web/api/v2/hotsearch/billboard/word/', {
        Referer: 'https://www.douyin.com/',
      });
      const list: any[] = j?.word_list ?? [];
      const items: HotItem[] = list
        .filter((r) => r?.word)
        .slice(0, 50)
        .map((r, i) => ({
          rank: i + 1,
          title: String(r.word).trim(),
          hotValue: fmtHot(Number(r.hot_value)),
          url: `https://www.douyin.com/search/${encodeURIComponent(String(r.word))}`,
        }));
      return { items };
    },
  },
  {
    id: 'kuaishou',
    name: '快手热榜',
    // 实测（2026-12-01）：GraphQL visionHotRank，POST + Referer 必需；hotValue 已是「1130.2万」文本
    fetch: async () => {
      const query = `query visionHotRank($page: String) {
        visionHotRank(page: $page) { result items { id name hotValue } }
      }`;
      const res = await fetch('https://www.kuaishou.com/graphql', {
        method: 'POST',
        headers: {
          'User-Agent': UA,
          'Content-Type': 'application/json',
          Referer: 'https://www.kuaishou.com/',
        },
        body: JSON.stringify({ operationName: 'visionHotRank', query, variables: { page: 'home' } }),
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = (await res.json()) as any;
      const list: any[] = j?.data?.visionHotRank?.items ?? [];
      const items: HotItem[] = list
        .filter((r) => r?.name)
        .slice(0, 50)
        .map((r, i) => ({
          rank: i + 1,
          title: String(r.name).trim(),
          hotValue: typeof r.hotValue === 'string' ? r.hotValue.replace('万', ' 万') : null,
          url: `https://www.kuaishou.com/search/video?searchKey=${encodeURIComponent(String(r.name))}`,
        }));
      return { items };
    },
  },
  {
    id: 'weibo',
    name: '微博热搜',
    // 实测：不带 Referer + X-Requested-With 会 403（2026-11-17）
    fetch: async () => {
      const j = await getJson('https://weibo.com/ajax/side/hotSearch', {
        Referer: 'https://weibo.com',
        'X-Requested-With': 'XMLHttpRequest',
      });
      const list: any[] = j?.data?.realtime ?? [];
      const items: HotItem[] = list
        .filter((r) => r?.word && !r.is_ad)
        .slice(0, 50)
        .map((r, i) => ({
          rank: i + 1,
          title: String(r.word),
          hotValue: fmtHot(Number(r.num)),
          url: r.word_scheme ? `https://s.weibo.com/weibo?q=${encodeURIComponent(r.word_scheme)}` : null,
        }));
      return { items };
    },
  },
  {
    id: 'baidu',
    name: '百度热搜',
    // 实测（2026-11-17）：接口只回 tabTextList 纯榜单（word+url，无热度值），名次即热度序
    fetch: async () => {
      const j = await getJson('https://top.baidu.com/api/board?platform=wise&tab=realtime', {
        Referer: 'https://top.baidu.com/board?tab=realtime',
      });
      const raw = j?.data?.cards?.[0]?.content?.[0]?.content;
      const list: any[] = raw ? (Array.isArray(raw) ? raw : Object.values(raw)) : [];
      const items: HotItem[] = list
        .map((r, i) => ({
          rank: i + 1,
          title: String(r?.word ?? '').trim(),
          hotValue: r?.hotScore ? fmtHot(Number(r.hotScore)) : null,
          url: r?.url ?? (r?.word ? `https://www.baidu.com/s?wd=${encodeURIComponent(r.word)}` : null),
        }))
        .filter((x) => x.title)
        .slice(0, 50);
      return { items };
    },
  },
  {
    id: 'toutiao',
    name: '今日头条',
    fetch: async () => {
      const j = await getJson('https://www.toutiao.com/hot-event/hot-board/?origin=toutiao_pc');
      const list: any[] = j?.data ?? [];
      const items: HotItem[] = list
        .filter((r) => r?.Title)
        .slice(0, 50)
        .map((r, i) => ({
          rank: i + 1,
          title: String(r.Title),
          hotValue: fmtHot(Number(r.HotValue)),
          url: r.Url ? String(r.Url) : null,
        }));
      return { items };
    },
  },
  {
    id: 'bilibili',
    name: 'B站热搜',
    fetch: async () => {
      const j = await getJson('https://api.bilibili.com/x/web-interface/search/square?limit=50');
      const list: any[] = j?.data?.trending?.list ?? [];
      const items: HotItem[] = list
        .filter((r) => r?.keyword)
        .slice(0, 50)
        .map((r, i) => ({
          rank: Number(r.position) || i + 1,
          title: String(r.show_name ?? r.keyword),
          hotValue: fmtHot(Number(r.hot_score)),
          url: r.link ? String(r.link) : `https://search.bilibili.com/all?keyword=${encodeURIComponent(r.keyword)}`,
        }));
      return { items };
    },
  },
  {
    id: 'zhihu',
    name: '知乎热榜',
    fetch: async () => {
      const j = await getJson('https://api.zhihu.com/topstory/hot-list?limit=50');
      const list: any[] = j?.data ?? [];
      const items: HotItem[] = list
        .slice(0, 50)
        .map((r, i) => {
          const t = r?.target ?? {};
          const title = String(t.title ?? t.title_area?.text ?? '').trim();
          const api = typeof t.url === 'string' ? t.url : '';
          // api.zhihu.com/questions/123 → www.zhihu.com/questions/123
          const web = api.replace('://api.zhihu.com', '://www.zhihu.com');
          return {
            rank: i + 1,
            title,
            hotValue: typeof r.detail_text === 'string' ? r.detail_text.replace('万热度', ' 万').replace('亿热度', ' 亿') : null,
            url: web || null,
          };
        })
        .filter((x) => x.title);
      return { items };
    },
  },
];

/* ---------------- 全网热词：跨平台合并 + 分词 ---------------- */

/** 平台权重：抖音/快手是短视频主战场，权重最高（素材选题更贴） */
const PLATFORM_WEIGHT: Record<string, number> = {
  douyin: 1.25,
  kuaishou: 1.2,
  weibo: 1,
  baidu: 1,
  toutiao: 0.9,
  bilibili: 0.85,
  zhihu: 0.8,
};

/** 行业词典：不灌进去，jieba 会把「王者荣耀」切成「王者/荣耀」 */
const DOMAIN_WORDS = [
  '王者荣耀', '和平精英', '英雄联盟', '永劫无间', '三角洲行动', '原神', '崩坏星穹铁道', '绝区零',
  '金铲铲之战', '云顶之弈', '第五人格', '蛋仔派对', '逆水寒', '暗区突围', '无畏契约', 'CS2',
  '电竞', '赛事', '联赛', '主播', '直播间', '代练', '陪玩', '开黑', '上分', '新皮肤', '赛季',
  '版本更新', '联动', '联名', '二次元', '手游', '端游', '外挂', '脚本', '氪金', '抽卡', '星布谷地',
];

/**
 * 停用词：只放「出现在几乎每条标题里、单独看没有信息量」的词。
 * 名词类的通用词（事件/原因/消息）也丢，否则热词榜会被它们占满。
 */
const STOPWORDS = new Set([
  // 虚词 / 高频功能词
  '什么', '怎么', '为什么', '如何', '哪些', '多少', '这个', '那个', '这些', '那些', '这样', '那样',
  '这么', '那么', '我们', '你们', '他们', '她们', '自己', '大家', '网友', '现在', '今天', '昨天',
  '明天', '今年', '去年', '明年', '可以', '已经', '还是', '就是', '不是', '没有', '一起', '一直',
  '一定', '非常', '特别', '真的', '好像', '可能', '竟然', '直接', '开始', '结束', '进行', '出现',
  '成为', '引发', '登上', '冲上', '目前', '其中', '首次', '最后', '一个', '一次', '第一', '一个月', '一年',
  // 新闻套话 / 媒体验证
  '表示', '回应', '发布', '宣布', '曝光', '官方', '消息', '新闻', '最新', '视频', '现场', '详情',
  '合集', '完整版', '原因', '事件', '情况', '问题', '时候', '东西', '地方', '事情', '评论', '热搜',
  '热榜', '全网', '今日', '相关', '记者', '报道', '看点', '热点', '大事', '画面', '通报', '声明',
  // 通用名词 / 国名地名（单独看没有选题价值）
  '中国', '世界', '全球', '美国', '日本', '韩国', '印度', '俄罗斯', '英国', '法国', '德国', '外国',
  '国际', '全国', '国内', '经济', '市场', '增长', '数据', '价格', '信号', '努力', '泡沫', '清洁',
  '厉害', '前瞻', '亮相', '公开', '姑娘', '女子', '男子', '孩子', '老人', '专家', '医生', '患者',
  '感染', '死亡', '失联', '失踪', '车祸', '遇难', '涉案', '亿元', '万元', '警方', '嫌犯', '嫌疑人',
  '调查', '起诉', '比赛', '战胜', '击败', '上涨', '下跌', '涨价',
  // 2026-12-01 实测补：仍是噪声的通用词/地名/分词碎片
  '成功', '人类', '阵容', '手机', '名单', '争议', '上线', '医院', '四川', '海南', '泰国', '继承人',
  '财团', '竹杠', '精疲力竭', '法令', '会友', '国王', '女王', '亿元', '公里',
  '观众', '游客', '女儿', '儿子', '王子', '巨头', '银行', '对话', '创始人', '河南', '受访',
  '商务', '商业', '概率', '信息', '激活', '评价', '感染者', '之刃', '爆料', '影视', '系列活动',
]);

interface TaggedWord {
  word: string;
  tag: string;
}

let cutter: { tag: (s: string, hmm?: boolean) => TaggedWord[] } | null = null;
let cutterTried = false;

/**
 * jieba 是原生模块（@node-rs/jieba）。打包到 Electron 时如果原生二进制没跟上，
 * 这里会抛错 —— 所以用 require 懒加载 + 兜底：拿不到就用 Intl.Segmenter 按词切，
 * 效果差一点，但页面不会因为缺依赖而崩。
 */
function getCutter(): { tag: (s: string, hmm?: boolean) => TaggedWord[] } | null {
  if (cutterTried) return cutter;
  cutterTried = true;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { Jieba } = require('@node-rs/jieba');
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { dict } = require('@node-rs/jieba/dict');
    const jb = Jieba.withDict(dict);
    try {
      jb.loadDict(Buffer.from(DOMAIN_WORDS.map((w) => `${w} 30000 nz`).join('\n')));
    } catch {
      /* 自定义词典加载失败不影响主流程 */
    }
    cutter = jb;
  } catch (e) {
    console.warn(`[hot-topics] jieba 不可用，退回 Intl.Segmenter：${(e as Error).message}`);
    cutter = null;
  }
  return cutter;
}

/** 兜底分词：ICU 按词切，没有词性，统一当名词处理 */
function fallbackTag(text: string): TaggedWord[] {
  try {
    const seg = new Intl.Segmenter('zh-CN', { granularity: 'word' });
    return [...seg.segment(text)]
      .filter((s) => s.isWordLike)
      .map((s) => ({ word: s.segment, tag: 'n' }));
  } catch {
    return [];
  }
}

/** 标题 → 关键词（保名词/形容词，动词只留行业词，丢掉虚词与单字） */
function tokenize(title: string): string[] {
  const out: string[] = [];
  const c = getCutter();
  for (const w of c ? c.tag(title, true) : fallbackTag(title)) {
    const t = w.word.trim();
    if (t.length < 2) continue;
    if (/^[\d.]+$/.test(t)) continue;
    if (STOPWORDS.has(t)) continue;
    if (isPolitical(t)) continue;
    const tag = w.tag || '';
    // 动词大多是「击败/亮相/表示」这类没有信息量的，只有行业词（开黑/上分）保留
    if (!/^(n|a|i|l)/.test(tag) && !DOMAIN_WORDS.includes(t)) continue;
    out.push(t);
  }
  return out;
}

/** 合并用的标题归一化：去 #、空格、标点，统一小写 */
function normTitle(s: string): string {
  return s
    .replace(/[#＃]/g, '')
    .replace(/[\s\u3000]+/g, '')
    .replace(/[，。！？、：；""''（）()《》【】\[\]…—\-·,.!?:;"'|/\\]/g, '')
    .toLowerCase();
}

export interface HotKeyword {
  keyword: string;
  /** 综合分：命中的标题按其平台权重与名次累加 */
  score: number;
  /** 出现在哪些平台 */
  platforms: string[];
  /** 命中多少个合一条目 */
  count: number;
  /** 命中标题样例（最多 3 条） */
  samples: string[];
}

export interface HotCluster {
  title: string;
  url: string | null;
  score: number;
  platforms: Array<{ id: string; rank: number; hotValue: string | null }>;
  /** 该条目命中的关键词（最多 6 个，供前端高亮） */
  keywords: string[];
}

@Injectable()
export class HotTopicsService {
  private readonly logger = new Logger(HotTopicsService.name);
  private refreshing: Promise<{ ok: string[]; failed: string[] }> | null = null;

  constructor(private readonly prisma: PrismaService) {}

  /** 定时刷新：每天 08:00 抓一次（首次 GET 空库时也会兜底抓；页面「立即刷新」随时可用） */
  @Cron('0 8 * * *')
  async scheduledRefresh(): Promise<void> {
    await this.refresh();
  }

  /** 抓取全部平台并整表替换；并发执行，单平台失败不影响其他平台。进行中时复用同一 Promise */
  async refresh(): Promise<{ ok: string[]; failed: string[] }> {
    if (!this.refreshing) {
      this.refreshing = this.doRefresh().finally(() => {
        this.refreshing = null;
      });
    }
    return this.refreshing;
  }

  private async doRefresh(): Promise<{ ok: string[]; failed: string[] }> {
    const ok: string[] = [];
    const failed: string[] = [];
    await Promise.all(
      HOT_PLATFORMS.map(async (p) => {
        try {
          const { items } = await p.fetch();
          // 过滤时政类后重新连续编名次（保留榜单的热度顺序，去掉中间的空洞）
          const kept = items.filter((it) => !isPolitical(it.title));
          const dropped = items.length - kept.length;
          if (dropped > 0) this.logger.log(`[${p.name}] 过滤时政词条 ${dropped} 条，剩 ${kept.length} 条`);
          if (kept.length === 0) throw new Error('返回空榜单');
          const fetchedAt = new Date();
          const data = kept.map((it, i) => ({
            platform: p.id,
            rank: i + 1,
            title: it.title.slice(0, 300),
            hotValue: it.hotValue,
            url: it.url,
            fetchedAt,
          }));
          await this.prisma.$transaction([
            this.prisma.hotTopicItem.deleteMany({ where: { platform: p.id } }),
            this.prisma.hotTopicItem.createMany({ data }),
          ]);
          ok.push(p.id);
        } catch (err) {
          failed.push(p.id);
          this.logger.warn(`热点抓取失败 [${p.name}]：${(err as Error).message}`);
        }
      }),
    );
    return { ok, failed };
  }

  /** 读快照：库里没有任何数据时自动先抓一次（首次打开页面就有内容） */
  async list(refresh = false): Promise<{
    updatedAt: string | null;
    platforms: Array<{ id: string; name: string; fetchedAt: string | null; error?: string }>;
    items: Array<{ platform: string; rank: number; title: string; hotValue: string | null; url: string | null }>;
  }> {
    if (refresh) await this.refresh();

    let rows = await this.prisma.hotTopicItem.findMany({ orderBy: [{ platform: 'asc' }, { rank: 'asc' }] });
    if (rows.length === 0) {
      await this.refresh();
      rows = await this.prisma.hotTopicItem.findMany({ orderBy: [{ platform: 'asc' }, { rank: 'asc' }] });
    }

    const byPlatform = new Map<string, typeof rows>();
    for (const r of rows) {
      const arr = byPlatform.get(r.platform) ?? [];
      arr.push(r);
      byPlatform.set(r.platform, arr);
    }

    const platforms = HOT_PLATFORMS.map((p) => {
      const arr = byPlatform.get(p.id);
      return {
        id: p.id,
        name: p.name,
        fetchedAt: arr?.[0]?.fetchedAt?.toISOString() ?? null,
        error: arr?.length ? undefined : '暂无数据（抓取失败或尚未抓取）',
      };
    });

    const latest = rows.reduce<string | null>((acc, r) => {
      const iso = r.fetchedAt?.toISOString() ?? null;
      return !acc || (iso && iso > acc) ? iso : acc;
    }, null);

    return {
      updatedAt: latest,
      platforms,
      items: rows.map((r) => ({
        platform: r.platform,
        rank: r.rank,
        title: r.title,
        hotValue: r.hotValue,
        url: r.url,
      })),
    };
  }

  /**
   * 全网热词看板：
   *   1. 各平台快照按「归一化标题」合并 —— 同一条热点在微博/抖音/快手都上榜时并成一条；
   *   2. 合并后按「平台权重 × 名次」算综合分排序；
   *   3. 用 jieba 对合并标题分词，统计跨条目的高频词，得到「最近在流行什么」。
   * 只读本地快照，不额外请求平台；分词结果按快照缓存，避免每次刷新页面重算。
   */
  async keywordBoard(refresh = false): Promise<{
    updatedAt: string | null;
    platforms: Array<{ id: string; name: string; fetchedAt: string | null }>;
    keywords: HotKeyword[];
    clusters: HotCluster[];
  }> {
    if (refresh) await this.refresh();
    let rows = await this.prisma.hotTopicItem.findMany({
      orderBy: [{ platform: 'asc' }, { rank: 'asc' }],
    });
    if (rows.length === 0) {
      await this.refresh();
      rows = await this.prisma.hotTopicItem.findMany({ orderBy: [{ platform: 'asc' }, { rank: 'asc' }] });
    }

    const cacheKey = `${rows.length}:${rows[0]?.fetchedAt?.getTime() ?? 0}`;
    const cached = this.boardCache.get(cacheKey);
    if (cached) return cached;

    type Row = (typeof rows)[number];
    const grouped = new Map<string, Row[]>();
    for (const r of rows) {
      const key = normTitle(r.title);
      if (!key) continue;
      const arr = grouped.get(key) ?? [];
      arr.push(r);
      grouped.set(key, arr);
    }

    const clusters: HotCluster[] = [];
    for (const list of grouped.values()) {
      const weightOf = (p: string) => PLATFORM_WEIGHT[p] ?? 0.7;
      const best = list.reduce((a, b) => (weightOf(b.platform) >= weightOf(a.platform) ? b : a));
      const score = list.reduce((s, it) => s + weightOf(it.platform) * (1 + 1 / Math.sqrt(it.rank)), 0);
      const title = list.reduce((a, b) => (b.title.length > a.title.length ? b : a)).title;
      clusters.push({
        title,
        url: best.url ?? null,
        score: Math.round(score * 100) / 100,
        platforms: list
          .map((it) => ({ id: it.platform, rank: it.rank, hotValue: it.hotValue }))
          .sort((a, b) => a.rank - b.rank),
        keywords: [],
      });
    }
    clusters.sort((a, b) => b.score - a.score);

    const kw = new Map<
      string,
      { score: number; count: number; platforms: Set<string>; samples: string[]; bestRank: number }
    >();
    for (const c of clusters) {
      const tokens = [...new Set(tokenize(c.title))];
      c.keywords = tokens.slice(0, 6);
      const bestRank = Math.min(...c.platforms.map((p) => p.rank));
      // 单条最多贡献 2.2 分：否则同一话题的一堆近似标题会把某个词顶上天
      const contrib = Math.min(c.score, 2.2);
      for (const t of tokens) {
        const e = kw.get(t) ?? { score: 0, count: 0, platforms: new Set<string>(), samples: [], bestRank: 99 };
        e.score += contrib;
        e.count += 1;
        for (const p of c.platforms) e.platforms.add(p.id);
        e.bestRank = Math.min(e.bestRank, bestRank);
        if (e.samples.length < 3) e.samples.push(c.title);
        kw.set(t, e);
      }
    }

    const keywords: HotKeyword[] = [...kw.entries()]
      .map(([keyword, e]) => ({
        keyword,
        score: Math.round(e.score * 100) / 100,
        platforms: [...e.platforms],
        count: e.count,
        samples: e.samples,
      }))
      // 至少在 2 条不同热点里出现才算热词；只上过一条榜的基本是噪声
      .filter((k) => k.count >= 2)
      .sort((a, b) => b.score - a.score)
      .slice(0, 80);

    const latest = rows.reduce<string | null>((acc, r) => {
      const iso = r.fetchedAt?.toISOString() ?? null;
      return !acc || (iso && iso > acc) ? iso : acc;
    }, null);

    const platforms = HOT_PLATFORMS.map((p) => {
      const hit = rows.find((r) => r.platform === p.id);
      return { id: p.id, name: p.name, fetchedAt: hit?.fetchedAt?.toISOString() ?? null };
    });

    const result = { updatedAt: latest, platforms, keywords, clusters: clusters.slice(0, 200) };
    this.boardCache.clear();
    this.boardCache.set(cacheKey, result);
    return result;
  }

  private boardCache = new Map<string, Awaited<ReturnType<HotTopicsService['keywordBoard']>>>();
}
