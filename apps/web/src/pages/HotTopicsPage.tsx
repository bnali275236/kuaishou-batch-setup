import { FireOutlined, ReloadOutlined, RiseOutlined, SyncOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Empty, Input, Segmented, Space, Spin, Table, Tabs, Tag, Tooltip, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useMemo, useState, type CSSProperties } from 'react';
import { api, explainError } from '../api/client';

interface HotKeyword {
  keyword: string;
  score: number;
  platforms: string[];
  count: number;
  samples: string[];
}

interface HotCluster {
  title: string;
  url: string | null;
  score: number;
  platforms: Array<{ id: string; rank: number; hotValue: string | null }>;
  keywords: string[];
}

interface KeywordBoard {
  updatedAt: string | null;
  platforms: Array<{ id: string; name: string; fetchedAt: string | null }>;
  keywords: HotKeyword[];
  clusters: HotCluster[];
}

interface HotItem {
  platform: string;
  rank: number;
  title: string;
  hotValue: string | null;
  url: string | null;
}

interface HotTopicResult {
  updatedAt: string | null;
  platforms: Array<{ id: string; name: string; fetchedAt: string | null; error?: string }>;
  items: HotItem[];
}

/** 「只看游戏/电竞」用的关键词：命中标题或热词即保留 */
const GAME_WORDS = [
  '王者荣耀', '和平精英', '英雄联盟', '电竞', '赛季', '皮肤', '版本', '主播', '开黑', '代练',
  '陪玩', '上分', '手游', '端游', '游戏', '吃鸡', '原神', '永劫', '三角洲', '金铲铲', '第五人格',
  '蛋仔', '星布谷地', 'LPL', 'KPL', '赛事', '战队', '选手', '抽卡', '氪金', '联动', '内测', '公测',
];

const PLATFORM_COLOR: Record<string, string> = {
  douyin: 'magenta',
  kuaishou: 'orange',
  weibo: 'red',
  baidu: 'blue',
  toutiao: 'volcano',
  bilibili: 'pink',
  zhihu: 'geekblue',
};

/** 热词字号：按排名给 3 档，别用连续函数（会小到看不清） */
const wordStyle = (idx: number, hits: number): CSSProperties => {
  const size = idx === 0 ? 26 : idx < 3 ? 22 : idx < 8 ? 18 : idx < 20 ? 15 : 13.5;
  const color = hits >= 4 ? '#C0392B' : hits >= 2 ? '#B9770E' : '#6B6B6B';
  return {
    fontSize: size,
    fontWeight: idx < 8 ? 600 : 400,
    color,
    cursor: 'pointer',
    lineHeight: 1.5,
    padding: '2px 4px',
    borderRadius: 4,
  };
};

export default function HotTopicsPage() {
  const { message } = App.useApp();
  const [activeWord, setActiveWord] = useState('');
  const [keyword, setKeyword] = useState('');
  const [platformIds, setPlatformIds] = useState<string[]>([]);
  const [scope, setScope] = useState<'all' | 'game'>('all');
  const [tab, setTab] = useState<'keywords' | 'raw'>('keywords');
  const [refreshing, setRefreshing] = useState(false);
  const [rawPlatform, setRawPlatform] = useState<string>('douyin');
  const [rawKeyword, setRawKeyword] = useState('');

  const {
    data,
    isLoading,
    refetch: refetchKeywords,
  } = useQuery<KeywordBoard>({
    queryKey: ['hot-keywords'],
    queryFn: () => api.get<KeywordBoard>('/api/hot-topics/keywords'),
    // 后端每天 08:00 自动抓一次；页面开着时 30 分钟兜底刷新
    refetchInterval: 30 * 60_000,
  });

  const { data: raw, isLoading: rawLoading } = useQuery<HotTopicResult>({
    queryKey: ['hot-topics'],
    queryFn: () => api.get<HotTopicResult>('/api/hot-topics'),
    enabled: tab === 'raw',
    refetchInterval: 30 * 60_000,
  });

  const doRefresh = async () => {
    setRefreshing(true);
    try {
      await api.post('/api/hot-topics/refresh');
      await refetchKeywords();
      message.success('已重新抓取各平台热榜');
    } catch (err) {
      message.error(`刷新失败：${explainError(err)}`);
    } finally {
      setRefreshing(false);
    }
  };

  const nameOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of data?.platforms ?? []) m.set(p.id, p.name);
    return m;
  }, [data]);

  const isGame = (c: HotCluster) =>
    GAME_WORDS.some((w) => c.title.includes(w)) || c.keywords.some((k) => GAME_WORDS.includes(k));

  /** 平台过滤后的条目（热词墙也跟着收窄：只统计这些平台上的词） */
  const scopedClusters = useMemo(() => {
    const list = data?.clusters ?? [];
    return list.filter(
      (c) => (platformIds.length === 0 || c.platforms.some((p) => platformIds.includes(p.id))) && (scope === 'all' || isGame(c)),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, platformIds, scope]);

  const wall = useMemo(() => {
    // 没有平台/范围过滤时直接用后端算好的榜；有过滤就按命中的条目重排（保证词和下面是同一批）
    if (platformIds.length === 0 && scope === 'all') return (data?.keywords ?? []).slice(0, 40);
    const kwMap = new Map<string, { score: number; count: number; platforms: Set<string>; samples: string[] }>();
    for (const c of scopedClusters) {
      for (const w of c.keywords) {
        const e = kwMap.get(w) ?? { score: 0, count: 0, platforms: new Set<string>(), samples: [] };
        e.score += Math.min(c.score, 2.2);
        e.count += 1;
        for (const p of c.platforms) e.platforms.add(p.id);
        if (e.samples.length < 3) e.samples.push(c.title);
        kwMap.set(w, e);
      }
    }
    return [...kwMap.entries()]
      .map(([k, e]) => ({
        keyword: k,
        score: Math.round(e.score * 100) / 100,
        platforms: [...e.platforms],
        count: e.count,
        samples: e.samples,
      }))
      .filter((k) => k.count >= 2)
      .sort((a, b) => b.score - a.score)
      .slice(0, 40);
  }, [data, platformIds, scope, scopedClusters]);

  const kw = keyword.trim().toLowerCase();
  const list = useMemo(
    () =>
      scopedClusters.filter(
        (c) =>
          (!activeWord || c.title.includes(activeWord) || c.keywords.includes(activeWord)) &&
          (!kw || c.title.toLowerCase().includes(kw)),
      ),
    [scopedClusters, activeWord, kw],
  );

  const clusterColumns: ColumnsType<HotCluster> = [
    {
      title: '#',
      key: 'idx',
      width: 52,
      render: (_, __, i) => {
        const color = i < 3 ? '#E24B4A' : i < 10 ? '#EF9F27' : '#B4B2A9';
        return <span style={{ fontWeight: 500, color, fontVariantNumeric: 'tabular-nums' }}>{i + 1}</span>;
      },
    },
    {
      title: '全网热点',
      dataIndex: 'title',
      render: (v: string, r) =>
        r.url ? (
          <a href={r.url} target="_blank" rel="noreferrer" style={{ fontSize: 13 }}>
            {v}
          </a>
        ) : (
          <span style={{ fontSize: 13 }}>{v}</span>
        ),
    },
    {
      title: '上榜平台',
      dataIndex: 'platforms',
      width: 260,
      render: (v: HotCluster['platforms']) => (
        <Space size={3} wrap>
          {v.map((p) => (
            <Tooltip key={p.id} title={`${nameOf.get(p.id) ?? p.id} 第 ${p.rank} 名${p.hotValue ? ` · ${p.hotValue}` : ''}`}>
              <Tag color={PLATFORM_COLOR[p.id] ?? 'default'} style={{ marginInlineEnd: 0 }}>
                {(nameOf.get(p.id) ?? p.id).replace('热榜', '').replace('热搜', '')} #{p.rank}
              </Tag>
            </Tooltip>
          ))}
        </Space>
      ),
    },
    {
      title: '综合热度',
      dataIndex: 'score',
      width: 96,
      align: 'right',
      sorter: (a, b) => a.score - b.score,
      render: (v: number) => <span style={{ fontVariantNumeric: 'tabular-nums' }}>{v.toFixed(1)}</span>,
    },
  ];

  /* ---------------- 平台原榜（保留原来的单平台视图） ---------------- */
  const rawRows = useMemo(
    () => (raw?.items ?? []).filter((r) => r.platform === rawPlatform),
    [raw, rawPlatform],
  );
  const rawKw = rawKeyword.trim().toLowerCase();
  const rawFiltered = useMemo(
    () => (rawKw ? rawRows.filter((r) => r.title.toLowerCase().includes(rawKw)) : rawRows),
    [rawRows, rawKw],
  );

  const rawColumns: ColumnsType<HotItem> = [
    {
      title: '#',
      dataIndex: 'rank',
      width: 56,
      render: (v: number) => <span style={{ fontVariantNumeric: 'tabular-nums' }}>{v}</span>,
    },
    {
      title: '标题',
      dataIndex: 'title',
      render: (v: string, row) =>
        row.url ? (
          <a href={row.url} target="_blank" rel="noreferrer" style={{ fontSize: 13 }}>
            {v}
          </a>
        ) : (
          <span style={{ fontSize: 13 }}>{v}</span>
        ),
    },
    {
      title: '热度',
      dataIndex: 'hotValue',
      width: 110,
      align: 'right',
      render: (v: string | null) =>
        v ? <Tag style={{ marginInlineEnd: 0 }}>{v}</Tag> : <span style={{ color: '#B4B2A9' }}>—</span>,
    },
  ];

  return (
    <div>
      <div className="page-header">
        <h2>全网热词</h2>
        <p>
          抖音 / 快手 / 微博 / 百度 / 头条 / B站 / 知乎 七平台热榜，按标题合并去重后分词统计
          —— 一眼看出最近到底在流行什么，也能挖素材选题
        </p>
      </div>

      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
        <Segmented
          value={tab}
          onChange={(v) => setTab(v as typeof tab)}
          options={[
            { label: '全网热词', value: 'keywords' },
            { label: '平台原榜', value: 'raw' },
          ]}
        />
        {tab === 'keywords' ? (
          <>
            <Segmented
              value={scope}
              onChange={(v) => setScope(v as typeof scope)}
              options={[
                { label: '全部', value: 'all' },
                { label: '只看游戏/电竞', value: 'game' },
              ]}
            />
            <Input
              allowClear
              placeholder="搜索热点标题"
              prefix={<FireOutlined style={{ color: '#B4B2A9' }} />}
              style={{ width: 200 }}
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
            />
            {activeWord && (
              <Tag closable color="blue" onClose={() => setActiveWord('')}>
                热词：{activeWord}
              </Tag>
            )}
            <span style={{ fontSize: 12, color: '#8c8c8c' }}>平台：</span>
            <Space size={4} wrap>
              <Tag.CheckableTag checked={platformIds.length === 0} onChange={() => setPlatformIds([])}>
                全部
              </Tag.CheckableTag>
              {(data?.platforms ?? []).map((p) => (
                <Tag.CheckableTag
                  key={p.id}
                  checked={platformIds.includes(p.id)}
                  onChange={(on) =>
                    setPlatformIds((prev) => (on ? [...prev, p.id] : prev.filter((x) => x !== p.id)))
                  }
                >
                  {p.name}
                </Tag.CheckableTag>
              ))}
            </Space>
          </>
        ) : (
          <Input
            allowClear
            placeholder="按关键字过滤标题"
            prefix={<FireOutlined style={{ color: '#B4B2A9' }} />}
            style={{ width: 220 }}
            value={rawKeyword}
            onChange={(e) => setRawKeyword(e.target.value)}
          />
        )}
        <Button icon={<SyncOutlined />} loading={refreshing} onClick={() => void doRefresh()}>
          重新抓取
        </Button>
        <Typography.Text type="secondary" style={{ fontSize: 12, marginLeft: 'auto' }}>
          {data?.updatedAt ? `更新于 ${dayjs(data.updatedAt).format('MM-DD HH:mm')}` : '尚未抓取'}
        </Typography.Text>
      </div>

      {tab === 'keywords' ? (
        isLoading && !data ? (
          <div style={{ padding: 48, textAlign: 'center' }}>
            <Spin />
          </div>
        ) : (
          <>
            {/* 热词墙 */}
            <div
              style={{
                padding: '14px 16px',
                borderRadius: 10,
                border: '1px solid rgba(140,140,140,.18)',
                marginBottom: 14,
              }}
            >
              <div style={{ fontSize: 12, color: '#8c8c8c', marginBottom: 8 }}>
                <RiseOutlined /> 热词（字号越大越热，颜色越深跨的平台越多；点一下只看相关热点）
              </div>
              {wall.length === 0 ? (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前筛选下没有跨平台热词" />
              ) : (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'baseline' }}>
                  {wall.map((w, i) => (
                    <Tooltip
                      key={w.keyword}
                      title={
                        <div style={{ fontSize: 12 }}>
                          {w.count} 条热点 · {w.platforms.map((p) => nameOf.get(p) ?? p).join('、')}
                          {w.samples.slice(0, 2).map((s) => (
                            <div key={s} style={{ opacity: 0.85 }}>
                              · {s.length > 32 ? `${s.slice(0, 32)}…` : s}
                            </div>
                          ))}
                        </div>
                      }
                    >
                      <span
                        style={{
                          ...wordStyle(i, w.platforms.length),
                          background: activeWord === w.keyword ? 'rgba(22,119,255,.12)' : undefined,
                        }}
                        onClick={() => setActiveWord(activeWord === w.keyword ? '' : w.keyword)}
                      >
                        {w.keyword}
                      </span>
                    </Tooltip>
                  ))}
                </div>
              )}
            </div>

            <Typography.Text type="secondary" style={{ fontSize: 11, display: 'block', marginBottom: 8 }}>
              已合并 {scopedClusters.length} 条热点（同一件事在多个平台出现算一条），
              当前显示 {list.length} 条；综合热度 = 平台权重 × 名次加权求和。
            </Typography.Text>

            {list.length === 0 ? (
              <Empty description={activeWord || kw ? '没有匹配的热点' : '暂无数据'} />
            ) : (
              <Table<HotCluster>
                rowKey={(r) => r.title}
                size="small"
                columns={clusterColumns}
                dataSource={list.slice(0, 150)}
                pagination={false}
                sticky
                scroll={{ y: 'calc(100vh - 380px)' }}
              />
            )}
          </>
        )
      ) : (
        <Tabs
          activeKey={rawPlatform}
          onChange={setRawPlatform}
          items={(raw?.platforms ?? []).map((p) => ({
            key: p.id,
            label: <span style={p.error ? { color: '#B4B2A9' } : undefined}>{p.name}</span>,
            children: p.error ? (
              <Typography.Text type="secondary">{p.error}</Typography.Text>
            ) : rawLoading ? (
              <div style={{ padding: 40, textAlign: 'center' }}>
                <Spin />
              </div>
            ) : rawFiltered.length === 0 ? (
              <Empty description={rawKw ? '没有匹配的热点' : '暂无数据'} />
            ) : (
              <Table<HotItem>
                rowKey={(r) => `${r.platform}-${r.rank}`}
                size="small"
                columns={rawColumns}
                dataSource={rawFiltered}
                pagination={false}
                sticky
                scroll={{ y: 'calc(100vh - 380px)' }}
                onRow={(r) => ({
                  style: { cursor: r.url ? 'pointer' : 'default' },
                  onClick: () => {
                    if (r.url) window.open(r.url, '_blank');
                  },
                })}
              />
            ),
          }))}
        />
      )}
    </div>
  );
}
