import { Injectable } from '@nestjs/common';
import { PrismaService } from './prisma.service';

/**
 * 创意属性（广告语 / 创意标签 / 分类 / 行动号召）落库的**唯一入口**。
 *
 * 为什么必须有这一层：平台 `creative/list` 接口**不回传广告语**（description），
 * `creative/detail` 也不回。也就是说创意一旦建完，文案就再也读不回来了 ——
 * 唯一可靠的来源是**创建时收到的入参**。因此任何创建创意的路径都必须在这里
 * 落一份快照，否则那条创意在本地就是「文案未知」，报表无法按文案拆数。
 *
 * 历史上踩过的坑：任务引擎（/api/plan/tasks）创建创意时漏调本方法，只有手工
 * 创建（/api/manage/creative-create）落了库，导致 1130 批次 44 个创意全部无文案。
 * 现在两条路径统一走这里，禁止再各自实现。
 */
@Injectable()
export class CreativeAttrStore {
  constructor(private readonly prisma: PrismaService) {}

  async upsertFromCreate(
    advertiserId: string,
    creativeId: string,
    fields: {
      creativeName?: string | null;
      unitId?: string | null;
      campaignId?: string | null;
      description?: string | null;
      plcDescription?: string | null;
      tags?: string[];
      categoryId?: number | string | null;
      categoryName?: string | null;
      actionBarText?: string | null;
    },
  ): Promise<void> {
    if (!creativeId) return;
    const row = {
      advertiserId,
      creativeId,
      creativeName: fields.creativeName ?? null,
      campaignId: fields.campaignId ?? null,
      unitId: fields.unitId ?? null,
      description: fields.description ?? null,
      plcDescription: fields.plcDescription ?? null,
      categoryName:
        fields.categoryName ?? (fields.categoryId != null ? String(fields.categoryId) : null),
      tagsJson: fields.tags?.length ? JSON.stringify(fields.tags) : null,
      actionBarText: fields.actionBarText ?? null,
    };
    await this.prisma.creativeAttribute.upsert({
      where: { advertiserId_creativeId: { advertiserId, creativeId } },
      create: row,
      // 本次没传的字段（null）不覆盖已有值，避免重试/回填把已知文案抹成空
      update: Object.fromEntries(Object.entries(row).filter(([, v]) => v !== null)),
    });
  }

  /**
   * 从**已冻结的创建 payload** 提取属性落库。
   * 任务引擎用这个：payloadJson 是建任务时的原始请求体，字段名与平台一致
   * （description / creative_name / creative_category / creative_tag / action_bar_text）。
   */
  async upsertFromPayload(
    advertiserId: string,
    creativeId: string,
    payload: Record<string, unknown>,
    opts: { campaignId?: string | null; unitId?: string | null } = {},
  ): Promise<void> {
    const tags = Array.isArray(payload.creative_tag)
      ? (payload.creative_tag as unknown[]).map(String)
      : undefined;
    await this.upsertFromCreate(advertiserId, creativeId, {
      creativeName: payload.creative_name != null ? String(payload.creative_name) : null,
      unitId: opts.unitId ?? (payload.unit_id != null ? String(payload.unit_id) : null),
      campaignId: opts.campaignId ?? (payload.campaign_id != null ? String(payload.campaign_id) : null),
      description: payload.description != null ? String(payload.description) : null,
      plcDescription:
        payload.native_plc_description != null ? String(payload.native_plc_description) : null,
      categoryId: payload.creative_category as number | undefined,
      tags,
      actionBarText: payload.action_bar_text != null ? String(payload.action_bar_text) : null,
    });
  }
}
