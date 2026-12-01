import { DeleteOutlined, PlusOutlined, ReloadOutlined, WarningOutlined } from '@ant-design/icons';
import { App, Button, Drawer, Input, Popconfirm, Select, Space, Switch, Tag, Tooltip, Typography } from 'antd';
import { CATEGORIES, lintTemplate, newTemplate, resetTemplates, type ReplyTemplate } from './replyTemplates';

interface Props {
  open: boolean;
  templates: ReplyTemplate[];
  onClose: () => void;
  onChange: (list: ReplyTemplate[]) => void;
}

/**
 * 回复模板管理：按评论类型分组的可编辑清单。
 * 每条模板实时做合规体检（命中"加微信/外链/手机号"这类风险词标红）。
 */
export function TemplateDrawer({ open, templates, onClose, onChange }: Props) {
  const { message } = App.useApp();

  const patch = (id: string, data: Partial<ReplyTemplate>) => {
    onChange(templates.map((t) => (t.id === id ? { ...t, ...data } : t)));
  };

  const remove = (id: string) => {
    onChange(templates.filter((t) => t.id !== id));
    message.success('已删除模板');
  };

  const add = (category: ReplyTemplate['category']) => {
    onChange([...templates, newTemplate(category)]);
  };

  const risky = templates.filter((t) => !lintTemplate(t.content).ok).length;

  return (
    <Drawer
      open={open}
      onClose={onClose}
      width={620}
      title="回复模板"
      extra={
        <Space size={6}>
          <Button
            size="small"
            icon={<ReloadOutlined />}
            onClick={() => {
              onChange(resetTemplates());
              message.success('已恢复默认模板');
            }}
          >
            恢复默认
          </Button>
          <Button size="small" type="primary" icon={<PlusOutlined />} onClick={() => add('other')}>
            新增
          </Button>
        </Space>
      }
    >
      <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 12 }}>
        模板按评论类型分组，一键回复时会自动挑对应分类的第一条启用模板；没命中分类就走「其他」兜底。
        <br />
        <b>合规提醒</b>：评论区回复不能引导下载 App、留联系方式、发外链或二维码，命中这类词会标红——
        平台审核标准同样约束评论互动内容。
      </Typography.Paragraph>

      {risky > 0 && (
        <div
          style={{
            marginBottom: 10,
            padding: '6px 10px',
            borderRadius: 8,
            background: 'rgba(226,75,74,.08)',
            color: '#A32D2D',
            fontSize: 12,
          }}
        >
          <WarningOutlined /> 有 {risky} 条模板命中风险词，建议改写后再用（不影响保存，但发出去可能被审核处理或引起用户反感）。
        </div>
      )}

      {CATEGORIES.map((cat) => {
        const list = templates.filter((t) => t.category === cat.key);
        return (
          <div key={cat.key} style={{ marginBottom: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
              <Tag color={cat.color}>{cat.label}</Tag>
              <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                {cat.hint}
              </Typography.Text>
              <Button
                size="small"
                type="link"
                icon={<PlusOutlined />}
                style={{ marginLeft: 'auto', fontSize: 12 }}
                onClick={() => add(cat.key)}
              >
                加一条
              </Button>
            </div>

            {list.length === 0 && (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                这个分类还没有模板
              </Typography.Text>
            )}

            {list.map((t) => {
              const lint = lintTemplate(t.content);
              return (
                <div
                  key={t.id}
                  style={{
                    border: `1px solid ${lint.ok ? 'rgba(128,128,128,.18)' : 'rgba(226,75,74,.45)'}`,
                    borderRadius: 8,
                    padding: 10,
                    marginBottom: 8,
                    background: lint.ok ? undefined : 'rgba(226,75,74,.04)',
                  }}
                >
                  <Space size={6} wrap style={{ marginBottom: 8 }}>
                    <Select
                      size="small"
                      value={t.category}
                      style={{ width: 118 }}
                      options={CATEGORIES.map((c) => ({ value: c.key, label: c.label }))}
                      onChange={(v) => patch(t.id, { category: v })}
                    />
                    <Input
                      size="small"
                      value={t.name}
                      style={{ width: 240 }}
                      placeholder="模板名称"
                      onChange={(e) => patch(t.id, { name: e.target.value })}
                    />
                    <Tooltip title={t.enabled ? '已启用（一键回复会用）' : '已停用'}>
                      <Switch
                        size="small"
                        checked={t.enabled}
                        onChange={(v) => patch(t.id, { enabled: v })}
                      />
                    </Tooltip>
                    <Popconfirm title="删除这条模板？" okText="删除" cancelText="取消" onConfirm={() => remove(t.id)}>
                      <Button size="small" type="text" danger icon={<DeleteOutlined />} />
                    </Popconfirm>
                    {t.builtin && <Tag style={{ transform: 'scale(.85)' }}>内置</Tag>}
                  </Space>
                  <Input.TextArea
                    value={t.content}
                    autoSize={{ minRows: 2, maxRows: 5 }}
                    maxLength={300}
                    showCount
                    placeholder="回复内容（不要出现微信/QQ/外链/二维码/下载链接）"
                    onChange={(e) => patch(t.id, { content: e.target.value })}
                  />
                  {!lint.ok && (
                    <div style={{ marginTop: 6, fontSize: 12, color: '#A32D2D' }}>
                      <WarningOutlined /> 风险：{lint.issues.join('、')}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        );
      })}
    </Drawer>
  );
}
