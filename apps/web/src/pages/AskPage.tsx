import {
  ApiOutlined,
  ClearOutlined,
  CopyOutlined,
  KeyOutlined,
  SendOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Card, Empty, Input, Modal, Space, Spin, Tag, Tooltip, Typography } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api/client';
import MiniMarkdown, { toPlain } from '../components/MiniMarkdown';

/**
 * 平台口径查询。
 *
 * 解决的是「同一个参数我到底是凭记忆写的还是平台确实这么规定」的问题 ——
 * 素材规格、广告位枚举、定向与跑量建议、审核规范，直接问平台知识库。
 *
 * 明确不做的事：不查账户数据、不改计划。想知道某个账户为什么跑不动，
 * 仍然要回盯盘看板看报表。
 */

interface QsStatus {
  configured: boolean;
  source: 'env' | 'data' | 'skill' | null;
  baseUrl: string;
  hint: string;
}

interface QsAnswer {
  answer: string;
  unsupported: boolean;
  tookMs: number;
}

interface Msg {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  tookMs?: number;
  unsupported?: boolean;
  failed?: boolean;
  /** 失败时保留原问题，便于一键重试 */
  retryQuery?: string;
  pending?: boolean;
}

const STORE_KEY = 'wkbd-ask-history';
const MAX_KEEP = 40;

/** 预置高频问题 —— 都是这个工作台真实踩过的点，点一下就能问 */
const PRESETS: Array<{ group: string; items: string[] }> = [
  {
    group: '素材与审核',
    items: [
      '信息流视频素材的分辨率、码率和时长要求是什么',
      '广告视频被拒审的常见原因有哪些',
      '广告文案里哪些属于违禁词或绝对化用语',
    ],
  },
  {
    group: '定向与跑量',
    items: [
      '人群包定向下计划跑不动、曝光少怎么优化',
      '年龄定向的各档位分别代表什么年龄段',
      '搜索广告支持年龄定向和人群包定向吗',
    ],
  },
  {
    group: '版位与出价',
    items: [
      '信息流广告位 scene_id 分别代表什么',
      '最大转化出价（MCB）计划创建有什么前提条件',
      '计划预算和账户预算有什么区别，怎么设置',
      '稳定周期投放的计划可以随时启停吗',
    ],
  },
  {
    group: '账户与应用',
    items: ['共享视频库是什么，跨账户怎么用', '应用商店直投支持哪些应用商店'],
  },
];

let seq = 0;
const nextId = () => `${Date.now()}-${(seq += 1)}`;

function loadHistory(): Msg[] {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw) as Msg[];
    return Array.isArray(arr) ? arr.filter((m) => !m.pending).slice(-MAX_KEEP) : [];
  } catch {
    return [];
  }
}

export default function AskPage() {
  const { message } = App.useApp();
  const [msgs, setMsgs] = useState<Msg[]>(() => loadHistory());
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [keyModal, setKeyModal] = useState(false);
  const [keyDraft, setKeyDraft] = useState('');
  const [baseDraft, setBaseDraft] = useState('');
  const endRef = useRef<HTMLDivElement | null>(null);

  const { data: status, refetch: refetchStatus } = useQuery<QsStatus>({
    queryKey: ['qingsong-status'],
    queryFn: () => api.get<QsStatus>('/api/qingsong/status'),
  });

  // 只持久化已完成的对话，避免刷新后卡在 loading 态
  useEffect(() => {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(msgs.filter((m) => !m.pending).slice(-MAX_KEEP)));
    } catch {
      /* 存储满了就算了，不影响使用 */
    }
  }, [msgs]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [msgs.length]);

  const ask = async (queryRaw?: string) => {
    const query = (queryRaw ?? input).trim();
    if (!query || busy) return;
    setInput('');
    setBusy(true);

    const placeholderId = nextId();
    setMsgs((prev) => [
      ...prev,
      { id: nextId(), role: 'user', text: query },
      { id: placeholderId, role: 'assistant', text: '', pending: true },
    ]);

    try {
      const res = await api.post<QsAnswer>('/api/qingsong/ask', { query });
      setMsgs((prev) =>
        prev.map((m) =>
          m.id === placeholderId
            ? { ...m, text: res.answer, tookMs: res.tookMs, unsupported: res.unsupported, pending: false }
            : m,
        ),
      );
    } catch (err) {
      const text = (err as { message?: string }).message ?? '请求失败';
      setMsgs((prev) =>
        prev.map((m) => (m.id === placeholderId ? { ...m, text, failed: true, retryQuery: query, pending: false } : m)),
      );
      if (text.includes('app-key')) setKeyModal(true);
    } finally {
      setBusy(false);
    }
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(toPlain(text));
      message.success('已复制');
    } catch {
      message.error('复制失败，请手动选中');
    }
  };

  const saveKey = async () => {
    try {
      await api.post('/api/qingsong/key', { appKey: keyDraft, baseUrl: baseDraft || undefined });
      setKeyModal(false);
      setKeyDraft('');
      await refetchStatus();
      message.success('已保存');
    } catch (err) {
      message.error((err as Error).message);
    }
  };

  const empty = msgs.length === 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: 'calc(100vh - 96px)' }}>
      <div className="page-header" style={{ marginBottom: 12 }}>
        <h2>平台口径查询</h2>
        <p>
          问平台自己的知识库：素材规格、广告位枚举、定向与跑量建议、审核规范。
          只回答「平台怎么规定」，不查账户数据、不改计划。
        </p>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
        {status?.configured ? (
          <Tag color="success" icon={<ApiOutlined />}>
            {status.source === 'skill' ? '已连接（复用 skill 配置）' : '已连接'}
          </Tag>
        ) : (
          <Tag color="warning">未配置密钥</Tag>
        )}
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {status?.hint}
        </Typography.Text>
        <Space style={{ marginLeft: 'auto' }}>
          <Button size="small" icon={<KeyOutlined />} onClick={() => setKeyModal(true)}>
            配置密钥
          </Button>
          {!empty && (
            <Button
              size="small"
              icon={<ClearOutlined />}
              onClick={() => {
                setMsgs([]);
                message.success('已清空会话');
              }}
            >
              清空会话
            </Button>
          )}
        </Space>
      </div>

      {empty ? (
        <Card size="small" variant="outlined" style={{ flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 12, fontWeight: 500 }}>
            <ThunderboltOutlined style={{ color: '#534AB7' }} />
            常用问题
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {PRESETS.map((g) => (
              <div key={g.group}>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {g.group}
                </Typography.Text>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 6 }}>
                  {g.items.map((q) => (
                    <Button
                      key={q}
                      size="small"
                      disabled={!status?.configured}
                      onClick={() => void ask(q)}
                      style={{ borderRadius: 14 }}
                    >
                      {q}
                    </Button>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description="也可以直接在下面输入你的问题"
            style={{ marginTop: 24 }}
          />
        </Card>
      ) : (
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 14, paddingBottom: 12 }}>
          {msgs.map((m) =>
            m.role === 'user' ? (
              <div key={m.id} style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <div
                  style={{
                    maxWidth: '78%',
                    background: '#534AB7',
                    color: '#fff',
                    padding: '8px 12px',
                    borderRadius: '12px 12px 2px 12px',
                    fontSize: 13,
                    lineHeight: 1.7,
                    whiteSpace: 'pre-wrap',
                  }}
                >
                  {m.text}
                </div>
              </div>
            ) : (
              <div key={m.id} style={{ display: 'flex', justifyContent: 'flex-start' }}>
                <div
                  style={{
                    maxWidth: '86%',
                    background: m.failed ? 'rgba(226,75,74,.06)' : 'rgba(128,128,128,.08)',
                    border: m.failed ? '1px solid rgba(226,75,74,.35)' : '1px solid rgba(128,128,128,.14)',
                    padding: '10px 14px',
                    borderRadius: '12px 12px 12px 2px',
                  }}
                >
                  {m.pending ? (
                    <Space size={8}>
                      <Spin size="small" />
                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                        正在问青松…
                      </Typography.Text>
                    </Space>
                  ) : (
                    <>
                      {m.failed ? (
                        <Typography.Text type="danger" style={{ fontSize: 13 }}>
                          {m.text}
                        </Typography.Text>
                      ) : (
                        <MiniMarkdown text={m.text} />
                      )}
                      {m.unsupported && (
                        <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 6 }}>
                          当前还在开发中，很快会支持其他意图。
                        </Typography.Text>
                      )}
                      <div style={{ display: 'flex', gap: 6, marginTop: 8, alignItems: 'center' }}>
                        {m.failed ? (
                          <Button size="small" type="link" style={{ padding: 0 }} onClick={() => void ask(m.retryQuery)}>
                            重试
                          </Button>
                        ) : (
                          <>
                            <Tooltip title="复制为纯文本">
                              <Button size="small" type="text" icon={<CopyOutlined />} onClick={() => void copy(m.text)} />
                            </Tooltip>
                            {m.tookMs !== undefined && (
                              <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                                {(m.tookMs / 1000).toFixed(1)}s
                              </Typography.Text>
                            )}
                          </>
                        )}
                      </div>
                    </>
                  )}
                </div>
              </div>
            ),
          )}
          <div ref={endRef} />
        </div>
      )}

      <div
        style={{
          position: 'sticky',
          bottom: 0,
          background: 'rgba(255,255,255,.92)',
          paddingTop: 10,
          paddingBottom: 4,
          backdropFilter: 'blur(6px)',
        }}
      >
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
          <Input.TextArea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              status?.configured
                ? '问平台口径，例如：信息流视频素材的码率要求是多少（Enter 发送，Shift+Enter 换行）'
                : '请先点右上角「配置密钥」填入青松 app-key'
            }
            autoSize={{ minRows: 1, maxRows: 5 }}
            disabled={!status?.configured}
            onPressEnter={(e) => {
              if (e.shiftKey) return;
              e.preventDefault();
              void ask();
            }}
          />
          <Button type="primary" icon={<SendOutlined />} loading={busy} onClick={() => void ask()} disabled={!input.trim()}>
            发送
          </Button>
        </div>
      </div>

      <Modal
        open={keyModal}
        title="配置青松 app-key"
        onCancel={() => setKeyModal(false)}
        onOk={() => void saveKey()}
        okText="保存"
        okButtonProps={{ disabled: !keyDraft.trim() }}
        destroyOnClose
      >
        <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>
          app-key 只保存在本机数据目录（qingsong.json，权限 600），不会外发。
          已装 skill 并配置过的机器会自动复用，无需重复填写。
        </Typography.Paragraph>
        <Space direction="vertical" style={{ width: '100%' }}>
          <Input.Password
            value={keyDraft}
            onChange={(e) => setKeyDraft(e.target.value)}
            placeholder="粘贴 app-key（可带 Bearer 前缀）"
          />
          <Input
            value={baseDraft}
            onChange={(e) => setBaseDraft(e.target.value)}
            placeholder={`接口地址（留空默认 ${status?.baseUrl ?? 'https://ad.e.kuaishou.com'}）`}
          />
        </Space>
      </Modal>
    </div>
  );
}
