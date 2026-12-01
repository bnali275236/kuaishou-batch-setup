/* eslint-disable */
/**
 * 生成「盼之电竞 · 快手投放测试复盘」六框架页面（参照 @大树PPT灵感库 模板版式）
 * 用法：node tools/recap/gen.cjs
 * 输出：.runtime/tmp/recap/p1.html ... p8.html（1440×810，供 Edge headless 截图）
 */
const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, '..', '..', '.runtime', 'tmp', 'recap');
fs.mkdirSync(OUT, { recursive: true });

const CSS = fs.readFileSync(path.join(__dirname, 'style.css'), 'utf8');
const META = (no) =>
  `<div class="meta"><span>投放复盘</span><span>·</span><span>测试数据</span><span>·</span><span>优化建议</span><span class="pageno">${String(no).padStart(3, '0')}</span></div>`;

function html(inner, title) {
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>${title}</title>
<style>${CSS}</style></head><body>${inner}</body></html>`;
}

/* ---------------- 环形图 ---------------- */
const n0 = (v, d = 0) => Number(v).toLocaleString('zh-CN', { minimumFractionDigits: d, maximumFractionDigits: d });

function donut(items, size = 380, thickness = 56) {
  const r = (size - thickness) / 2;
  const cx = size / 2;
  const cy = size / 2;
  const C = 2 * Math.PI * r;
  let acc = 0;
  const segs = items.map((it) => {
    const len = C * it.pct;
    const mid = acc + len / 2;
    const ang = (mid / C) * 2 * Math.PI - Math.PI / 2;
    const lx = cx + Math.cos(ang) * (r + thickness / 2 - 12);
    const ly = cy + Math.sin(ang) * (r + thickness / 2 - 12);
    const s = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${it.color}" stroke-width="${thickness}"
      stroke-dasharray="${len - 3} ${C - len + 3}" stroke-dashoffset="${-acc}" transform="rotate(-90 ${cx} ${cy})"/>
      <text x="${lx}" y="${ly}" fill="#fff" font-size="15" font-weight="700" text-anchor="middle" dominant-baseline="middle">${it.label}</text>`;
    acc += len;
    return s;
  });
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${segs.join('')}</svg>`;
}

/* ================= P1 封面 ================= */
const p1 = html(
  `<div class="page cover">
    <div class="band">盼之电竞 · 快手信息流投放复盘</div>
    <div class="body">
      <div class="pill">2026.11.23 – 12.01 · 9 天 · 11 个测试批次</div>
      <h1>从 0 到 374 个注册</h1>
      <div class="sub" style="font-size:26px;line-height:1.9">把每一分钱花在哪说清楚<br/>
        <span style="font-size:20px">4 个在投账户 · 7 类素材 · 累计消耗 9,380 元 · 注册成本 25.08 元</span>
      </div>
    </div>
    <div class="stack">
      ${[0, 1, 2, 3, 4, 5].map((i) => `<i style="--i:${i}"></i>`).join('')}
    </div>
  </div>`,
  '封面',
);

/* ================= P2 目录 ================= */
const TOC = [
  ['01', '钥匙图', '核心成果'],
  ['02', '箭头图', '工作回顾'],
  ['03', '冰山图', '成长反思'],
  ['04', '对比图', '不足改进'],
  ['05', '鱼骨图', '问题解决'],
  ['06', '流程图', '未来计划'],
];
const p2 = html(
  `<div class="page cover">
    <div class="band" style="height:120px;font-size:38px">这份复盘按六个框架组织</div>
    <div class="body" style="padding:40px 64px 0">
      <div class="pill" style="font-size:20px">6 个框架</div>
      <h1 style="font-size:50px;margin:16px 0 0">9 天测试，跑出了什么</h1>
    </div>
    <div class="toc" style="position:absolute;left:0;right:0;top:288px;padding:0 120px">
      ${TOC.map(
        ([n, name, desc]) =>
          `<div class="row"><div class="num">${n}</div><div class="name">${name}</div><div class="desc">${desc}</div></div>`,
      ).join('')}
    </div>
  </div>`,
  '目录',
);

/* ================= P3 钥匙图 · 核心成果 ================= */
const MIX = [
  { name: '品牌背书', pct: 0.188, color: '#3c5e77', label: '19%', reg: 89, cost: 17.38 },
  { name: 'AIGC', pct: 0.225, color: '#5b7f97', label: '22%', reg: 76, cost: 24.37 },
  { name: 'AI 真人口播', pct: 0.211, color: '#7d9caf', label: '21%', reg: 84, cost: 20.65 },
  { name: '服务硬广', pct: 0.172, color: '#a8bcc8', label: '17%', reg: 53, cost: 26.76 },
  { name: '活动', pct: 0.102, color: '#d9a441', label: '10%', reg: 10, cost: 83.57 },
  { name: '混剪', pct: 0.044, color: '#e3bd75', label: '4%', reg: 16, cost: 22.49 },
  { name: '美女陪玩', pct: 0.014, color: '#ecd3a4', label: '1%', reg: 3, cost: 38.5 },
  { name: '未归因', pct: 0.044, color: '#cfc9bd', label: '4%', reg: 17, cost: 21.47 },
];
const p3 = html(
  `<div class="page">
    <div class="head"><h2>核心成果</h2>${META(1)}</div>
    <div class="section-kicker">9 天累计 · 消耗结构按素材类型拆分 · 单位：元</div>
    <div class="keywrap">
      <div class="donut">
        ${donut(MIX)}
        <div class="center"><b>9,381</b><span>累计消耗（元）</span></div>
      </div>
      <div class="key-shaft"></div>
      <div class="kpis">
        <div class="kpi"><b>374</b><i>个</i><span>累计注册（平台激活）</span></div>
        <div class="kpi"><b>25.08</b><i>元</i><span>平均注册成本</span></div>
        <div class="kpi"><b>15.02</b><i>元</i><span>最优批次成本（11-24 六户全量）</span></div>
        <div class="kpi" style="border-left-color:#4e8f7c"><b>4.95%</b><i>点击率</i><span>68.4 万曝光 → 3.38 万点击</span></div>
      </div>
    </div>
    <div class="legend">
      ${MIX.map(
        (m) =>
          `<div><i style="background:${m.color}"></i>${m.name} <span style="color:#9aa0a5">${m.label} · ${m.reg} 注册 · ${m.cost} 元</span></div>`,
      ).join('')}
    </div>
    <div class="footnote">口径：平台「激活」= 注册；消耗为账户实际扣费；11-23 当日创意维度缺失，单列为未归因。</div>
  </div>`,
  '核心成果',
);

/* ================= P4 箭头图 · 工作回顾 ================= */
const p4 = html(
  `<div class="page">
    <div class="head"><h2>工作回顾</h2>${META(2)}</div>
    <div class="section-kicker">四个阶段 · 每个阶段只改一个主变量 · 括号内为该阶段注册成本</div>
    <div class="quad">
      <div class="quad-grid">
        <div class="qcard">
          <div class="tag">11-23 → 11-24</div>
          <h3>冷启动：先把链路跑通</h3>
          <p>618 户 MCB 计划首投新素材 → 次日六户首轮全量搭建，覆盖 7 类素材 × 信息流/搜索 × 注册/付费。<br/>注册成本 <b>25.39 → 15.02 元</b>，是全程最低点。</p>
        </div>
        <div class="qcard">
          <div class="tag amber">11-25</div>
          <h3>放量：加预算看承压</h3>
          <p>全素材加量、部分计划叠人群包，单日消耗推到 <b>2,229 元</b>（全程峰值）。<br/>注册 128 个，成本 <b>18.24 元</b>，量增但成本未失控。</p>
        </div>
        <div class="qcard">
          <div class="tag">11-26 → 11-27</div>
          <h3>定向：人群包与搜索词</h3>
          <p>四户重搭挂人群包 + 灌搜索词，并做「不投包 + 18-35 岁」对照组。<br/>成本反弹到 <b>28.25</b> 与 <b>85.72 元</b>，人群包收窄是主因。</p>
        </div>
        <div class="qcard">
          <div class="tag amber">11-28 → 12-01</div>
          <h3>验证：把变量拆开</h3>
          <p>全素材铺量 → 同素材做「带包 / 不带包」同日对照 → 保留人群包再放开全天时段复刻。<br/>最终确认 <b>人群包 177032899 卡量</b>。</p>
        </div>
      </div>
    </div>
    <div class="arrowbar">
      <div style="background:#3c5e77"><b>11</b><span>个测试批次</span></div>
      <div style="background:#4b7089"><b>38</b><span>个在投计划</span></div>
      <div style="background:#5b7f97"><b>7</b><span>类素材风格</span></div>
      <div style="background:#d9a441"><b>374</b><span>个累计注册</span></div>
    </div>
    <div class="footnote">批次含 11-26 对照组与 11-30 带包/不带包两组同源实验；计划数为有消耗计划口径。</div>
  </div>`,
  '工作回顾',
);

/* ================= P5 冰山图 · 成长反思 ================= */
const p5 = html(
  `<div class="page">
    <div class="head"><h2>成长反思复盘</h2>${META(3)}</div>
    <div class="section-kicker">看到的是成本，看不到的是结构与链路</div>
    <div class="iceberg">
      <div class="waterline"></div>
      <div class="ice-layer ice-1"></div>
      <div class="ice-layer ice-2"></div>
      <div class="ice-layer ice-3"></div>
      <div class="ice-layer ice-1" style="background:none;display:flex;align-items:center;justify-content:center;padding-bottom:26px">
        <div><div class="big">20%</div><div class="lbl">表面问题</div></div>
      </div>
      <div class="ice-layer ice-2" style="background:none;display:flex;align-items:center;justify-content:center;padding-bottom:26px">
        <div><div class="big">30%</div><div class="lbl">潜在原因</div></div>
      </div>
      <div class="ice-layer ice-3" style="background:none;display:flex;align-items:center;justify-content:center;padding-bottom:26px">
        <div><div class="big">50%</div><div class="lbl">根本原因</div></div>
      </div>

      <div class="ice-note l1"><b>① 注册成本 25.08 元</b><br/>高于 18 元的目标线 39%</div>
      <div class="ice-note l2"><b>② 付费回传 0 单</b><br/>9 天里平台侧始终没有付费转化</div>
      <div class="ice-note l3"><b>③ 素材点击率持续衰减</b><br/>CTR 从 10.03% 掉到 2.61%，衰减 74%</div>
      <div class="ice-note l4"><b>④ 人群包把量卡死</b><br/>同日对照：带包 2,056 曝光 / 不带包 118,417</div>
      <div class="ice-note l5"><b>⑤ 测试变量不单一</b><br/>多数批次同时改了出价 + 定向 + 素材，结论无法归因</div>
      <div class="ice-note l6"><b>⑥ 付费链路从未验证</b><br/>出价到了 300 元仍 0 单，不是出价问题，是链路问题</div>
    </div>
  </div>`,
  '成长反思',
);

/* ================= P6 对比图 · 不足改进 ================= */
const p6 = html(
  `<div class="page">
    <div class="head"><h2>不足改进</h2>${META(4)}</div>
    <div class="section-kicker">11-30 同日同素材同出价 · 唯一变量：是否叠加人群包 177032899</div>
    <div class="compare">
      <div class="side bad">
        <h3>叠加人群包 177032899</h3>
        <div class="cap">4 个计划 · 619/620/621/622 · 时段 18:00–01:00</div>
        <div class="crow"><span>消耗</span><b>19.59 元</b></div>
        <div class="crow"><span>曝光</span><b>2,056</b></div>
        <div class="crow"><span>点击</span><b>26</b></div>
        <div class="crow"><span>注册</span><b>0</b></div>
        <div class="crow"><span>注册成本</span><b>—</b></div>
      </div>
      <div class="vs"><span>VS</span></div>
      <div class="side good">
        <h3>不叠人群包（通投）</h3>
        <div class="cap">2 个计划 · 619/620 · 其余条件完全一致</div>
        <div class="crow"><span>消耗</span><b>761.30 元</b></div>
        <div class="crow"><span>曝光</span><b>118,417</b></div>
        <div class="crow"><span>点击</span><b>2,093</b></div>
        <div class="crow"><span>注册</span><b>19</b></div>
        <div class="crow"><span>注册成本</span><b>40.09 元</b></div>
      </div>
    </div>
    <div class="verdict">
      同一天、同一批素材、同一出价，<b>带包版本花 19.59 元就停下了，不带包版本花出 761 元、拿到 19 个注册</b>——曝光差 57 倍。
      结论：人群包 177032899（「三角洲 × 消费群体+东东」，覆盖 957 万的交集包）不是量级不够，是<b>交集后实际可投面被收死</b>。
      12-01 保留人群包、把时段放开到全天复刻，消耗 366 元只拿到 7 个注册（成本 52 元），进一步排除「时段太窄」这个解释。
    </div>
    <div class="footnote">12-01 复刻数据为当日实时口径，截至 12-01 17:00；注册数含计划级未归因部分。</div>
  </div>`,
  '不足改进',
);

/* ================= P7 鱼骨图 · 问题解决 ================= */
const RIBS_UP = [
  { x: 300, color: '#3c5e77', head: '素材', txt: '7 类素材都在跑，但同质化严重；同一批素材连投 5 天后 CTR 从 10.03% 跌到 2.61%' },
  { x: 640, color: '#b8892f', head: '定向', txt: '人群包选的是交集包（957 万），叠加后曝光被压到 2,056；搜索户还额外叠加了包' },
  { x: 980, color: '#3d7566', head: '出价', txt: '阶梯出价 4–8 元批次成本 85.72 元；付费目标出到 300 元仍 0 单，出价不是瓶颈' },
];
const RIBS_DOWN = [
  { x: 300, color: '#3c5e77', head: '素材轮换', txt: '改为每周 10 条新素材，4 类风格（品牌背书 / 真人口播 / AIGC / 服务硬广）轮换投放' },
  { x: 640, color: '#b8892f', head: '定向瘦身', txt: '弃用 177032899，改用 1.33 亿的「射击竞技+陪玩护航」；付费目标优先 2,209 万潜在付费包' },
  { x: 980, color: '#3d7566', head: '分目标出价', txt: '激活 8–10 元起量、付费 150–200 元试投；付费链路打通前不再堆出价' },
];
const p7 = html(
  `<div class="page">
    <div class="head"><h2>问题解决方案</h2>${META(5)}</div>
    <div class="section-kicker">要解决的问题：注册成本从 25.08 元压到 18 元以内，同时把付费链路跑出第一单</div>
    <div style="padding:0 60px">
    <div class="fish">
      <div class="spine"></div>
      <div class="spine-label"><div>问题</div><div>措施</div></div>
      ${RIBS_UP.map(
        (r) => `<div class="rib-note" style="left:${r.x - 150}px;top:10px"><b style="color:${r.color}">${r.head}</b>${r.txt}</div>
        <div class="rib" style="left:${r.x}px;top:130px;height:116px"></div>
        <div class="rib-head" style="left:${r.x - 150}px;top:88px;background:${r.color}">${r.head}</div>`,
      ).join('')}
      ${RIBS_DOWN.map(
        (r) => `<div class="rib" style="left:${r.x}px;top:260px;height:22px"></div>
        <div class="rib-head" style="left:${r.x - 150}px;top:282px;background:${r.color}">${r.head}</div>
        <div class="rib-note" style="left:${r.x - 150}px;top:340px"><b style="color:${r.color}">怎么改</b>${r.txt}</div>`,
      ).join('')}
    </div>
    </div>
    <div class="footnote">鱼骨主干是目标，上排是「为什么没做到」，下排是对应改法；三组原因按对成本的影响从大到小排列。</div>
  </div>`,
  '问题解决',
);

/* ================= P8 流程图 · 未来计划 ================= */
const FLOW = [
  { n: '01', t: '素材迭代', d: '每周 10 条新素材<br/>4 类风格轮换', up: true },
  { n: '02', t: '定向瘦身', d: '弃用 957 万交集包<br/>换 1.33 亿大包', up: false, amber: true },
  { n: '03', t: '出价分层', d: '激活 8–10 元<br/>付费 150–200 元', up: true },
  { n: '04', t: '付费打通', d: '核验回传事件<br/>跑出首日 ROI', up: false, amber: true },
  { n: '05', t: '放量验证', d: '日预算 500→1000<br/>单户双计划并行', up: true },
  { n: '06', t: '稳定运营', d: '成本 < 20 元<br/>ROI > 1.2', up: false },
];
const p8 = html(
  `<div class="page">
    <div class="head"><h2>未来工作计划</h2>${META(6)}</div>
    <div class="section-kicker">六步走 · 每步都带可验证的退出条件</div>
    <div class="flow">
      <div class="flow-line"></div>
      ${FLOW.map((f, i) => {
        const left = 120 + i * 220;
        return `<div class="node ${f.amber ? 'amber' : ''}" style="left:${left}px">${f.n}</div>
        <div class="fcard ${f.up ? 'up' : 'down'} ${f.amber ? 'amber' : ''}" style="left:${left - 95}px">
          <div class="ttl">${f.t}</div>
          <div class="txt">${f.d}</div>
          <div class="stub"></div>
        </div>`;
      }).join('')}
    </div>
    <div class="footnote">07 之后的迭代按周复盘：成本达标即放量，连续 3 天超 25 元则回退上一阶段。</div>
  </div>`,
  '未来计划',
);

const pages = [p1, p2, p3, p4, p5, p6, p7, p8];
pages.forEach((p, i) => {
  fs.writeFileSync(path.join(OUT, `p${i + 1}.html`), p, 'utf8');
});
console.log(`已生成 ${pages.length} 个页面 → ${OUT}`);
