import { BadRequestException, HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { paths } from '../../common/paths';

/**
 * 青松知识库问答 —— 平台口径查询。
 *
 * 用途：素材规格、广告位枚举、定向与跑量建议、审核规范这类「官方怎么规定」的问题，
 * 直接问平台自己的问答服务，比凭印象写参数靠谱。
 *
 * 能力边界（必须清楚）：
 *   - 只能问答，**拿不到任何账户数据、不能改计划**；
 *   - 答案是通用口径，具体账户的表现仍看报表；
 *   - 接口层错误码细节（401000 的具体子原因）它不一定覆盖，以实测为准。
 *
 * 接口：POST {baseUrl}/rest/dsp/portal/jarvis/skill/chat
 *   body 固定 req_type=KNOWLEDGE_CHAT / skill_name=qingsong_ads_qa
 *   鉴权 Authorization: Bearer <app-key>
 */

const ENDPOINT = '/rest/dsp/portal/jarvis/skill/chat';
const DEFAULT_BASE_URL = 'https://ad.e.kuaishou.com';
const DEFAULT_SKILL = 'qingsong_ads_qa';
const TIMEOUT_MS = 90_000;

interface KeyFile {
  appKey?: string;
  baseUrl?: string;
}

export interface QingsongStatus {
  configured: boolean;
  /** 密钥来源，便于排查「为什么没读到」 */
  source: 'env' | 'data' | 'skill' | null;
  baseUrl: string;
  hint: string;
}

export interface QingsongAnswer {
  answer: string;
  /** 平台明确表示「暂不支持该意图」时为 true */
  unsupported: boolean;
  tookMs: number;
}

@Injectable()
export class QingsongService {
  private readonly logger = new Logger('Qingsong');

  /** 工作台自己的密钥文件（桌面版 / 换机后仍可用） */
  private get dataKeyFile(): string {
    return path.join(paths.dataDir, 'qingsong.json');
  }

  /** skill 脚本的默认配置位置（用户已配好时可直接复用） */
  private get skillKeyFile(): string {
    return path.join(os.homedir(), '.codex', 'kuaishou-ads-qingsong-skills', 'config.json');
  }

  private readJson(file: string): KeyFile | null {
    try {
      if (!fs.existsSync(file)) return null;
      return JSON.parse(fs.readFileSync(file, 'utf8')) as KeyFile;
    } catch {
      return null;
    }
  }

  /** 三级读取：环境变量 → 工作台数据目录 → skill 默认配置 */
  private resolveKey(): { appKey: string; baseUrl: string; source: QingsongStatus['source'] } {
    const fromEnv = process.env.ADS_QA_APP_KEY?.trim();
    if (fromEnv) {
      return {
        appKey: fromEnv.replace(/^Bearer\s+/i, ''),
        baseUrl: (process.env.ADS_QA_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, ''),
        source: 'env',
      };
    }
    const fromData = this.readJson(this.dataKeyFile);
    if (fromData?.appKey?.trim()) {
      return {
        appKey: fromData.appKey.trim().replace(/^Bearer\s+/i, ''),
        baseUrl: (fromData.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, ''),
        source: 'data',
      };
    }
    const fromSkill = this.readJson(this.skillKeyFile);
    if (fromSkill?.appKey?.trim()) {
      return {
        appKey: fromSkill.appKey.trim().replace(/^Bearer\s+/i, ''),
        baseUrl: (fromSkill.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, ''),
        source: 'skill',
      };
    }
    return { appKey: '', baseUrl: DEFAULT_BASE_URL, source: null };
  }

  status(): QingsongStatus {
    const { appKey, baseUrl, source } = this.resolveKey();
    return {
      configured: Boolean(appKey),
      source,
      baseUrl,
      hint: appKey
        ? source === 'skill'
          ? '当前复用了 skill 脚本里的 app-key，换机后需要重新配置'
          : '已连接青松知识库'
        : '未配置 app-key，请点右侧「配置密钥」填入',
    };
  }

  /** 保存 app-key 到工作台数据目录（chmod 600，仅本机可读） */
  saveKey(appKeyRaw: string, baseUrlRaw?: string): QingsongStatus {
    const appKey = (appKeyRaw ?? '').trim().replace(/^Bearer\s+/i, '');
    if (!appKey) throw new BadRequestException('app-key 不能为空');
    const baseUrl = (baseUrlRaw || DEFAULT_BASE_URL).trim().replace(/\/+$/, '');
    fs.writeFileSync(this.dataKeyFile, JSON.stringify({ appKey, baseUrl }, null, 2), { encoding: 'utf8', mode: 0o600 });
    this.logger.log(`已更新 app-key（${appKey.slice(0, 4)}***），来源改为 data`);
    return this.status();
  }

  async ask(queryRaw: string, enableThink = false): Promise<QingsongAnswer> {
    const query = (queryRaw ?? '').trim();
    if (!query) throw new BadRequestException('问题不能为空');
    if (query.length > 500) throw new BadRequestException('问题过长，请精简到 500 字以内');

    const { appKey, baseUrl } = this.resolveKey();
    if (!appKey) {
      throw new HttpException(
        { statusCode: HttpStatus.SERVICE_UNAVAILABLE, message: '未配置青松知识库 app-key', code: 'QS_NO_KEY' },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    const startedAt = Date.now();
    let res: Response;
    try {
      res = await fetch(`${baseUrl}${ENDPOINT}`, {
        method: 'POST',
        headers: {
          accept: 'application/json, text/plain, */*',
          'content-type': 'application/json',
          authorization: `Bearer ${appKey}`,
        },
        body: JSON.stringify({
          req_type: 'KNOWLEDGE_CHAT',
          skill_name: DEFAULT_SKILL,
          tenant_id: 1,
          query,
          enable_think: enableThink,
          from_pc_or_mini_program: 2,
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`请求失败：${msg}`);
      throw new HttpException(
        { statusCode: HttpStatus.BAD_GATEWAY, message: `连不上青松问答服务：${msg}`, code: 'QS_NETWORK' },
        HttpStatus.BAD_GATEWAY,
      );
    }

    const text = await res.text();
    let payload: Record<string, unknown> | null = null;
    try {
      payload = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    } catch {
      payload = null;
    }

    if (!res.ok) {
      const detail = payload ? String((payload.message as string) ?? text) : text;
      this.logger.warn(`HTTP ${res.status}：${detail.slice(0, 200)}`);
      throw new HttpException(
        {
          statusCode: HttpStatus.BAD_GATEWAY,
          message: res.status === 401 || res.status === 403 ? `app-key 无效或已过期（HTTP ${res.status}）` : `问答服务返回 HTTP ${res.status}：${detail.slice(0, 200)}`,
          code: res.status === 401 || res.status === 403 ? 'QS_AUTH' : 'QS_API',
        },
        HttpStatus.BAD_GATEWAY,
      );
    }
    if (!payload) {
      throw new HttpException(
        { statusCode: HttpStatus.BAD_GATEWAY, message: '问答服务返回了非 JSON 内容', code: 'QS_API' },
        HttpStatus.BAD_GATEWAY,
      );
    }

    // 网关外壳：{result:1, data:{...}}；有的分支直接平铺 {code:0, ...}
    if (payload.result !== undefined && payload.result !== 1) {
      throw new HttpException(
        {
          statusCode: HttpStatus.BAD_GATEWAY,
          message: String(payload.errorMessage ?? payload.message ?? '问答服务返回失败'),
          code: 'QS_API',
        },
        HttpStatus.BAD_GATEWAY,
      );
    }
    if (payload.result === undefined && payload.code !== undefined && payload.code !== 0) {
      throw new HttpException(
        { statusCode: HttpStatus.BAD_GATEWAY, message: String(payload.message ?? '问答服务返回失败'), code: 'QS_API' },
        HttpStatus.BAD_GATEWAY,
      );
    }

    const data = (payload.data ?? payload) as Record<string, unknown>;
    const answer = String(data.final_answer ?? data.finalAnswer ?? data.message ?? '').trim();
    const unsupported =
      data.supported === false ||
      data.is_supported === false ||
      data.intent_supported === false ||
      /不支持|暂不支持|unsupported/i.test(answer);

    const tookMs = Date.now() - startedAt;
    this.logger.log(`「${query.slice(0, 30)}」→ ${answer.length} 字 / ${tookMs}ms${unsupported ? '（不支持意图）' : ''}`);
    return { answer: answer || '（平台没有返回内容）', unsupported, tookMs };
  }
}
