/**
 * 极简 Markdown 渲染 —— 只服务「平台口径查询」这一处。
 *
 * 为什么不用 react-markdown：整个前端没有这个依赖，为了一个页面引入
 * 一整棵 unified 生态不划算。这里的答案格式很稳定（标题 / 列表 / 粗体 /
 * 行内代码 / 链接），手写覆盖足够，且**先转义再替换**，不存在注入风险。
 */

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** 行内：粗体、行内代码、链接；顺带清掉平台引用的 [^1] 角标 */
function inline(raw: string): string {
  return escapeHtml(raw)
    .replace(/\[\^\d+\]/g, '')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
}

const H_STYLE: Record<number, string> = {
  1: 'font-size:16px;font-weight:600;margin:14px 0 8px',
  2: 'font-size:15px;font-weight:600;margin:14px 0 8px',
  3: 'font-size:14px;font-weight:600;margin:12px 0 6px',
  4: 'font-size:13px;font-weight:600;margin:10px 0 6px',
};

function toHtml(md: string): string {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let listType: 'ul' | 'ol' | null = null;
  let para: string[] = [];

  const closeList = () => {
    if (listType) {
      out.push(`</${listType}>`);
      listType = null;
    }
  };
  const flushPara = () => {
    if (para.length) {
      out.push(`<p style="margin:8px 0;line-height:1.75">${para.join('<br/>')}</p>`);
      para = [];
    }
  };

  for (const line of lines) {
    const t = line.trim();

    if (!t) {
      flushPara();
      closeList();
      continue;
    }

    // 分隔线
    if (/^(-{3,}|\*{3,})$/.test(t)) {
      flushPara();
      closeList();
      out.push('<hr style="border:none;border-top:1px solid rgba(128,128,128,.2);margin:14px 0"/>');
      continue;
    }

    // 标题
    const h = /^(#{1,4})\s+(.*)$/.exec(t);
    if (h) {
      flushPara();
      closeList();
      const level = Math.min(h[1].length + 1, 5); // # → h2，视觉上不要抢页面标题
      out.push(`<h${level} style="${H_STYLE[h[1].length]}">${inline(h[2])}</h${level}>`);
      continue;
    }

    // 引用块
    const quote = /^>\s?(.*)$/.exec(t);
    if (quote) {
      flushPara();
      closeList();
      out.push(
        `<div style="margin:8px 0;padding:6px 10px;border-left:3px solid #534AB7;background:rgba(83,74,183,.06);border-radius:4px">${inline(quote[1])}</div>`,
      );
      continue;
    }

    // 无序列表
    const ul = /^[-*+]\s+(.*)$/.exec(t);
    if (ul) {
      flushPara();
      if (listType !== 'ul') {
        closeList();
        out.push('<ul style="margin:6px 0;padding-left:20px;line-height:1.8">');
        listType = 'ul';
      }
      out.push(`<li>${inline(ul[1])}</li>`);
      continue;
    }

    // 有序列表
    const ol = /^\d+[.)]\s+(.*)$/.exec(t);
    if (ol) {
      flushPara();
      if (listType !== 'ol') {
        closeList();
        out.push('<ol style="margin:6px 0;padding-left:22px;line-height:1.8">');
        listType = 'ol';
      }
      out.push(`<li>${inline(ol[1])}</li>`);
      continue;
    }

    // 表格行先按普通段落处理（答案里出现频次低，不做完整表格渲染）
    closeList();
    para.push(inline(t));
  }

  flushPara();
  closeList();
  return out.join('');
}

export default function MiniMarkdown({ text }: { text: string }) {
  return (
    <div
      style={{ fontSize: 13, wordBreak: 'break-word' }}
      dangerouslySetInnerHTML={{ __html: toHtml(text) }}
    />
  );
}

/** 纯文本版（复制到剪贴板用）：去掉 Markdown 记号，保留换行 */
export function toPlain(md: string): string {
  return md
    .replace(/\[\^\d+\]/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1（$2）')
    .trim();
}
