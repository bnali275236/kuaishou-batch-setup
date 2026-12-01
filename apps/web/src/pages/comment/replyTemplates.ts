/**
 * 评论区回复模板 + 评论自动分类。
 *
 * 为什么要分类：不同评论要用不同话术（问价格的讲配置、求下载的讲入口、差评的先安抚），
 * 全部套同一段"感谢支持"既没转化也容易被用户看出是机器回复。
 *
 * ⚠️ 合规红线（平台口径，2026-12-01 向轻松知识库确认）：
 * 评论区回复**不允许**引导下载 App、留联系方式、发外部链接。
 * 所以默认模板只做"视频内/主页入口"这类平台内引导，绝不出现微信、QQ、手机号、URL、二维码。
 * 用户自建模板同样过 `lintTemplate()` 检查，命中风险词会在 UI 上标红提示。
 */

export type CommentCategory =
  | 'price'
  | 'download'
  | 'praise'
  | 'negative'
  | 'tutorial'
  | 'competitor'
  | 'other';

export interface CategoryMeta {
  key: CommentCategory;
  label: string;
  color: string;
  /** 分类说明，模板管理里给用户看 */
  hint: string;
}

export const CATEGORIES: CategoryMeta[] = [
  { key: 'price', label: '问价格', color: 'gold', hint: '多少钱 / 价格 / 优惠 / 收费' },
  { key: 'download', label: '求下载', color: 'blue', hint: '怎么下载 / 在哪里下 / 安装包 / 苹果安卓' },
  { key: 'tutorial', label: '求教程', color: 'purple', hint: '怎么玩 / 不会用 / 怎么设置' },
  { key: 'negative', label: '负面', color: 'red', hint: '骗人 / 卡顿 / 闪退 / 退款 / 差评' },
  { key: 'praise', label: '好评', color: 'green', hint: '好用 / 支持 / 太强 / 喜欢' },
  { key: 'competitor', label: '同行引流', color: 'volcano', hint: '加微信 / QQ / 代练接单 / 合作' },
  { key: 'other', label: '其他', color: 'default', hint: '未命中以上关键词' },
];

export const categoryMeta = (key: CommentCategory): CategoryMeta =>
  CATEGORIES.find((c) => c.key === key) ?? CATEGORIES[CATEGORIES.length - 1];

export interface ReplyTemplate {
  id: string;
  category: CommentCategory;
  name: string;
  content: string;
  enabled: boolean;
  /** 内置模板：可编辑可禁用，但"恢复默认"会还原 */
  builtin?: boolean;
}

const nowId = () => `tpl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

/**
 * 内置模板：带引导性，但**全部在平台内**——
 * 只引导"看视频里的说明 / 视频下方入口 / 主页 / 在这条评论里问"，
 * 不出现任何外链、联系方式、二维码。
 */
export const DEFAULT_TEMPLATES: ReplyTemplate[] = [
  {
    id: 'tpl_default_price',
    category: 'price',
    name: '问价格 · 引导看视频说明',
    content:
      '这个是我们主推的配置，价格和活动都写在视频里那段说明里啦～具体想问哪一项？直接在这条评论里说，我一条条回你。',
    enabled: true,
    builtin: true,
  },
  {
    id: 'tpl_default_download',
    category: 'download',
    name: '求下载 · 指向视频下方入口',
    content:
      '入口就在视频下方，点进去按提示操作就行；装好之后从首页进来就能看到我们视频里的那个界面。哪一步卡住了直接回我。',
    enabled: true,
    builtin: true,
  },
  {
    id: 'tpl_default_tutorial',
    category: 'tutorial',
    name: '求教程 · 指向视频时间点',
    content:
      '第一次用的话，先看视频里设置那一段，按顺序点就可以了。还有不会的地方，把界面截图或者描述一下情况发在这条评论里，我教你怎么调。',
    enabled: true,
    builtin: true,
  },
  {
    id: 'tpl_default_negative',
    category: 'negative',
    name: '负面 · 先安抚再要细节',
    content:
      '抱歉让你有不好的体验，这个我们一定核实。方便说一下是哪个环节出问题、用的什么设备吗？我这边跟到底。',
    enabled: true,
    builtin: true,
  },
  {
    id: 'tpl_default_praise',
    category: 'praise',
    name: '好评 · 感谢 + 关注引导',
    content: '谢谢支持！后面还会继续更新实测和配置思路，关注一下不迷路～有想看的也可以直接留言。',
    enabled: true,
    builtin: true,
  },
  {
    id: 'tpl_default_competitor',
    category: 'competitor',
    name: '同行引流 · 中性回应',
    content: '感谢关注，我们只做自家产品的内容哈。关于产品本身的问题可以直接问，看到都会回。',
    enabled: true,
    builtin: true,
  },
  {
    id: 'tpl_default_other',
    category: 'other',
    name: '通用 · 兜底回应',
    content: '感谢留言～有具体想了解的可以直接在这条评论里说，我们会尽快回复。',
    enabled: true,
    builtin: true,
  },
];

/* ---------------- 关键词分类 ---------------- */

/** 每个类别的关键词（命中一个 +1 分，长词优先靠 weight 微调） */
const KEYWORDS: Record<Exclude<CommentCategory, 'other'>, Array<[string, number]>> = {
  price: [
    ['多少钱', 3], ['价格', 2], ['几块', 3], ['报价', 3], ['费用', 2], ['收费', 2],
    ['优惠', 2], ['活动价', 3], ['贵', 1], ['便宜', 2], ['预算', 1], ['氪', 1], ['首充', 2], ['返利', 2],
  ],
  download: [
    ['下载', 3], ['安装', 3], ['在哪下', 4], ['哪里下', 4], ['怎么下', 4], ['安装包', 3],
    ['链接', 2], ['入口', 2], ['苹果', 2], ['安卓', 2], ['ios', 2], ['app', 2], ['版本', 1], ['搜不到', 3],
  ],
  tutorial: [
    ['怎么玩', 4], ['教程', 4], ['不会', 2], ['新手', 3], ['怎么弄', 3], ['怎么设置', 4],
    ['教一下', 4], ['入门', 2], ['技巧', 2], ['怎么操作', 4], ['怎么调', 3], ['攻略', 3],
  ],
  negative: [
    ['骗', 3], ['垃圾', 3], ['坑', 2], ['闪退', 4], ['卡顿', 3], ['卡死', 3], ['退款', 4],
    ['举报', 3], ['假的', 3], ['失望', 2], ['差评', 3], ['无语', 2], ['封号', 4], ['外挂', 3],
    ['退钱', 4], ['什么破', 4], ['根本', 1],
    // 2026-12-01 补：常见「质疑真实 / 体验差」说法
    ['别信', 4], ['骗人', 4], ['智商税', 4], ['割韭菜', 4], ['骗钱', 4], ['坑钱', 4],
    ['太假', 3], ['假的吧', 4], ['水军', 3], ['托', 1], ['狗托', 4], ['难用', 3], ['废', 1],
    ['辣鸡', 4], ['恶心', 2], ['垃圾东西', 4], ['坑人', 4], ['不靠谱', 3], ['翻车', 3],
    ['卸载', 3], ['秒退', 4], ['进不去', 3], ['打不开', 4], ['充不进', 4], ['掉线', 3],
    ['不如', 1], ['白给', 2], ['浪费', 2], ['骗子', 4],
  ],
  praise: [
    ['太强', 3], ['牛逼', 3], ['厉害', 2], ['好用', 3], ['真香', 3], ['支持', 2],
    ['喜欢', 2], ['好评', 3], ['爱了', 3], ['牛', 1], ['帅', 1], ['顶', 1], ['可以啊', 2],
  ],
  competitor: [
    ['加我', 3], ['微信', 4], ['weixin', 4], ['vx', 3], ['qq', 3], ['扣扣', 3],
    ['电话', 3], ['代练', 3], ['接单', 3], ['合作', 1], ['代理', 2], ['私聊', 2], ['推广', 2],
    // 2026-12-01 补：同行拉人常见话术（阈值≥3 才算，避免「关注我」这类误伤太狠）
    ['来我直播间', 4], ['我这边有', 3], ['我这边更', 4], ['关注我', 3], ['进群', 3], ['加群', 3],
    ['看我主页', 3], ['私信我', 3], ['我这便宜', 4],
  ],
};

export interface ClassifyResult {
  category: CommentCategory;
  /** 命中得分，0 表示没命中任何关键词 */
  score: number;
  /** 命中的关键词（前端展示用，方便判断分类准不准） */
  hits: string[];
}

/** 纯关键词打分；同分时按 CATEGORIES 顺序取靠前的（负面优先于好评，避免把反讽归成好评） */
export function classifyComment(content: string): ClassifyResult {
  const text = (content ?? '').toLowerCase();
  if (!text.trim()) return { category: 'other', score: 0, hits: [] };
  let best: ClassifyResult = { category: 'other', score: 0, hits: [] };
  for (const meta of CATEGORIES) {
    if (meta.key === 'other') continue;
    const rules = KEYWORDS[meta.key as Exclude<CommentCategory, 'other'>];
    let score = 0;
    const hits: string[] = [];
    for (const [word, w] of rules) {
      if (text.includes(word.toLowerCase())) {
        score += w;
        hits.push(word);
      }
    }
    if (score > best.score) best = { category: meta.key, score, hits };
  }
  // 得分太低（只命中一个弱词）算未命中，交给兜底模板，避免乱回
  return best.score >= 2 ? best : { category: 'other', score: best.score, hits: best.hits };
}

/** 取某分类下第一条启用模板 */
export function pickTemplate(list: ReplyTemplate[], category: CommentCategory): ReplyTemplate | null {
  const same = list.filter((t) => t.enabled && t.category === category);
  if (same.length) return same[0];
  const fallback = list.filter((t) => t.enabled && t.category === 'other');
  return fallback[0] ?? null;
}

/* ---------------- 「该不该屏蔽」判定 ---------------- */

/**
 * 负面评论的细分类型（比模板分类更细，专门给「一键屏蔽」用）。
 *
 * 平台侧说明（2026-12-01 核实文档）：磁力引擎后台「评论管理」有「评论类型=负面」筛选，
 * 但**开放接口 comment/list 不返回任何情绪/负面标记**（返回字段只有 reply_status、
 * shield_status、shield_type 等）。`shield_type` 是「屏蔽方式」：1=评论内容关键词（平台自动）、
 * 3=手动屏蔽、4=平台侧隐藏，跟负面判定无关。
 * → 所以「平台判定的负面」在 API 上取不到，只能靠本地关键词规则近似；本函数就是这套规则。
 */
export type ShieldKind = 'competitor' | 'rival' | 'negative' | 'abuse' | 'scam' | 'spam' | 'complaint';

export interface ShieldKindMeta {
  key: ShieldKind;
  label: string;
  color: string;
  hint: string;
}

export const SHIELD_KINDS: ShieldKindMeta[] = [
  { key: 'competitor', label: '同行引流', color: 'volcano', hint: '加微信/QQ、代练接单、来我直播间、进群、看我主页' },
  { key: 'rival', label: '竞品拉踩', color: 'geekblue', hint: '点名竞品平台（东东/螃蟹/交易猫…）或"比你们家强"' },
  { key: 'negative', label: '负面差评', color: 'red', hint: '假的/骗子/智商税/垃圾/闪退/退钱/别信' },
  { key: 'abuse', label: '辱骂攻击', color: 'magenta', hint: '傻逼/脑残/智障/尼玛/滚 等人身攻击' },
  { key: 'scam', label: '灰产诈骗', color: 'purple', hint: '卖挂卖号、免费领福利、拉群、刷单、代练上分' },
  { key: 'spam', label: '联系方式/外链', color: 'orange', hint: '手机号、网址、二维码、"加V"等站外引流' },
  { key: 'complaint', label: '维权举报', color: 'gold', hint: '举报/315/消协/起诉/律师/曝光' },
];

export const shieldKindMeta = (k: ShieldKind): ShieldKindMeta =>
  SHIELD_KINDS.find((s) => s.key === k) ?? SHIELD_KINDS[0];

/**
 * 竞品/同行平台名（点名竞品即视为拉踩）。
 * 这一行最容易变，后续可以做成设置项；先按当前实际出现的写死。
 */
const RIVAL_BRANDS = ['东东', '螃蟹', '交易猫', '5173', '淘手游', '氪金兽', '悠悠有品'];

/** 强特征规则：命中即屏蔽（不依赖分类打分） */
const SHIELD_PATTERNS: Array<{ key: ShieldKind; re: RegExp; label: string }> = [
  { key: 'abuse', re: /(傻[逼比b]|沙比|煞笔|傻缺|脑残|智障|弱智|尼玛|你妈|草泥马|去死|狗东西|贱人|滚蛋|滚出|吃屎|废物)/i, label: '辱骂' },
  { key: 'scam', re: /(卖挂|买挂|卖号|买号|收号|出售账号|刷单|免费领|领福利|私信领|加群|进群|qq群|微信群|代练上分|包上分|接单|外挂|脚本|破解)/i, label: '灰产' },
  { key: 'spam', re: /(https?:\/\/|www\.|\.com|\.cn|\.net|1[3-9]\d{9}|加v|vx[:：]|扫码|二维码)/i, label: '联系方式/外链' },
  { key: 'complaint', re: /(举报|投诉|315|消协|工商局|起诉|律师函|维权|曝光|报警)/, label: '维权举报' },
  { key: 'rival', re: new RegExp(`(${RIVAL_BRANDS.join('|')})`), label: '点名竞品' },
];

export interface ShieldVerdict {
  /** null = 不建议屏蔽 */
  kind: ShieldKind | null;
  label: string;
  /** 命中依据（关键词或规则名），UI 上展示给人核对 */
  hits: string[];
}

/**
 * 判定一条评论是否「直接屏蔽、不用回复」。
 *
 * 保守优先：屏蔽不可撤销（平台没有取消屏蔽接口），所以宁可漏判也不乱判——
 * 负面/同行两类要求分类得分 ≥3，纯弱词命中（如单个「废」「托」）不算。
 */
export function shieldVerdict(content: string): ShieldVerdict {
  const text = (content ?? '').trim();
  if (!text) return { kind: null, label: '', hits: [] };

  for (const p of SHIELD_PATTERNS) {
    if (p.re.test(text)) return { kind: p.key, label: shieldKindMeta(p.key).label, hits: [p.label] };
  }

  const cls = classifyComment(text);
  if (cls.category === 'competitor' && cls.score >= 3) {
    return { kind: 'competitor', label: shieldKindMeta('competitor').label, hits: cls.hits };
  }
  if (cls.category === 'negative' && cls.score >= 3) {
    return { kind: 'negative', label: shieldKindMeta('negative').label, hits: cls.hits };
  }
  return { kind: null, label: '', hits: [] };
}

/** 便捷布尔版 */
export const isShieldWorthy = (content: string): boolean => shieldVerdict(content).kind !== null;

/* ---------------- 合规检查 ---------------- */

interface RiskRule {
  re: RegExp;
  label: string;
}

/**
 * 风险词：平台明确不允许在评论回复里做的几类事。
 * 命中不代表一定违规，但基本都会被审核/用户投诉盯上，所以 UI 上必须提示。
 */
const RISK_RULES: RiskRule[] = [
  { re: /(微信|weixin|v信|vx|威信|企微|加我|私信我发|加个好友)/i, label: '引导加微信/私下联系' },
  { re: /(qq|扣扣|企鹅号)/i, label: '引导加 QQ' },
  { re: /(1[3-9]\d{9})/, label: '出现手机号' },
  { re: /(https?:\/\/|www\.|\.com|\.cn|\.net|扫码|二维码)/i, label: '出现外部链接/二维码' },
  { re: /(下载链接|安装包|传给你|发你|网盘|百度云)/, label: '承诺发送安装包/网盘' },
  { re: /(保证|百分百|100%|绝对|包过|稳赚|必赚)/, label: '绝对化承诺' },
  { re: /(返利|充值返|代充|低价充值)/, label: '返利/代充类表述' },
];

export interface LintResult {
  ok: boolean;
  issues: string[];
}

/** 模板/回复内容的合规体检：返回命中的风险类型 */
export function lintTemplate(content: string): LintResult {
  const text = content ?? '';
  const issues: string[] = [];
  for (const r of RISK_RULES) {
    if (r.re.test(text)) issues.push(r.label);
  }
  // 纯链接式文本（比如只发个短链）也算
  if (/^[\s\S]{0,20}(https?:\/\/|t\.cn|dwz\.)/i.test(text)) issues.push('疑似纯链接回复');
  return { ok: issues.length === 0, issues: Array.from(new Set(issues)) };
}

/* ---------------- 本地持久化 ---------------- */

const STORAGE_KEY = 'wkbd_comment_templates_v1';

export function loadTemplates(): ReplyTemplate[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_TEMPLATES.map((t) => ({ ...t }));
    const arr = JSON.parse(raw) as ReplyTemplate[];
    if (!Array.isArray(arr) || arr.length === 0) return DEFAULT_TEMPLATES.map((t) => ({ ...t }));
    return arr
      .filter((t) => t && t.id && t.category && typeof t.content === 'string')
      .map((t) => ({ ...t, enabled: t.enabled !== false }));
  } catch {
    return DEFAULT_TEMPLATES.map((t) => ({ ...t }));
  }
}

export function saveTemplates(list: ReplyTemplate[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    /* 存不下就算了，下次打开回默认 */
  }
}

export function newTemplate(category: CommentCategory = 'other'): ReplyTemplate {
  return { id: nowId(), category, name: '新模板', content: '', enabled: true };
}

/** 合并默认模板与用户改动：默认模板被删了也不再补，交给"恢复默认"按钮 */
export function resetTemplates(): ReplyTemplate[] {
  const list = DEFAULT_TEMPLATES.map((t) => ({ ...t }));
  saveTemplates(list);
  return list;
}
