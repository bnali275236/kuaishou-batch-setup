import { Body, Controller, Post } from '@nestjs/common';
import { IsIn, IsNotEmpty, IsString } from 'class-validator';
import { ManageLevel, ManageService } from './manage.service';

class StructureDto {
  advertiserId!: string;
  level!: ManageLevel;
  campaignId?: string;
  unitId?: string;
}

class StructureByIdsDto {
  advertiserId!: string;
  level!: ManageLevel;
  ids!: string[];
}

class StatusDto {
  advertiserId!: string;
  level!: ManageLevel;
  ids!: string[];
  // eslint-disable-next-line @typescript-eslint/no-misused-prop-types
  action!: 'RUN' | 'PAUSE' | 'DELETE';
}

class CampaignBudgetDto {
  advertiserId!: string;
  campaignId!: string;
  /** 单位：元（0 = 不限），服务端转厘 */
  budgetYuan!: number;
}

class UnitBudgetDto {
  advertiserId!: string;
  unitId!: string;
  budgetYuan!: number;
}

class UnitBidDto {
  advertiserId!: string;
  unitIds!: string[];
  bidYuan!: number;
}

class AdvertiserBudgetDto {
  advertiserId!: string;
  /** 单位：元（0 = 不限），服务端转厘 */
  budgetYuan!: number;
}

class UnitScheduleDto {
  advertiserId!: string;
  unitId!: string;
  /** 24*7 的 0/1 串，从周一零点开始 */
  scheduleTime!: string;
}

class CreativeCreateDto {
  advertiserId!: string;
  unitId!: string;
  items!: Array<{
    photoId: string;
    name?: string;
    description?: string;
    actionBarText?: string;
    clickTrackUrl?: string;
    imageToken?: string;
    fields?: Record<string, unknown>;
  }>;
}

class UnitCreateDto {
  advertiserId!: string;
  campaignId!: string;
  fields!: Record<string, unknown>;
}

class WordCreateDto {
  advertiserId!: string;
  unitId!: string;
  /** 组所属计划 ID（平台 v2/word_info/create 必传，缺了报 600064 计划ID传参错误） */
  campaignId?: string;
  /** 关键词列表：word ≤20 字，matchType 1 精确 / 2 短语 / 3 广泛（缺省 3） */
  words!: Array<{ word: string; matchType?: number }>;
}

class WordDeleteDto {
  advertiserId!: string;
  unitId!: string;
  /** 要删除的关键词列表（单词 ≤20 字） */
  words!: string[];
}

class UnitUpdateDto {
  advertiserId!: string;
  unitId!: string;
  /** 要更新的字段（target 等全量替换语义的字段必须传完整对象） */
  fields!: Record<string, unknown>;
}

class WordStatusDto {
  advertiserId!: string;
  /** 关键词 ID 列表（word_info_id，单次内部按 20 个一批切分） */
  wordInfoIds!: string[];
  /** 1=投放 2=暂停 */
  @IsIn([1, 2])
  putStatus!: 1 | 2;
}

class RenameDto {
  advertiserId!: string;
  @IsIn(['campaign', 'unit', 'creative'])
  level!: 'campaign' | 'unit' | 'creative';
  @IsString()
  @IsNotEmpty()
  id!: string;
  @IsString()
  @IsNotEmpty()
  name!: string;
}

/** 批量改预算：计划/组，逐条下发（平台无批量预算接口） */
class BatchBudgetDto {
  advertiserId!: string;
  @IsIn(['campaign', 'unit'])
  level!: 'campaign' | 'unit';
  items!: Array<{ id: string; budgetYuan: number }>;
}

/** 批量改出价：仅广告组，逐条下发（每条价格可不同） */
class BatchBidDto {
  advertiserId!: string;
  items!: Array<{ unitId: string; bidYuan: number }>;
}

/** 批量改名：最终名字由前端算好（前缀/后缀/替换） */
class BatchRenameDto {
  advertiserId!: string;
  @IsIn(['campaign', 'unit', 'creative'])
  level!: 'campaign' | 'unit' | 'creative';
  items!: Array<{ id: string; name: string }>;
}

@Controller('api/manage')
export class ManageController {
  constructor(private readonly manage: ManageService) {}

  /** 拉层级结构（名称/状态/预算/出价/时段），配合报表指标在盯盘里逐层下钻 */
  @Post('structure')
  structure(@Body() body: StructureDto) {
    return this.manage.listStructure(body.advertiserId, body.level, {
      campaignId: body.campaignId,
      unitId: body.unitId,
    });
  }

  /** 批量改投放状态：RUN 投放 / PAUSE 暂停 / DELETE 删除（删除需前端二次确认） */
  @Post('status')
  status(@Body() body: StatusDto) {
    return this.manage.setStatus(body.advertiserId, body.level, body.ids ?? [], body.action);
  }

  /** 按 ID 批量查层级状态（全量列表会漏常规计划，状态自查一律走这里） */
  @Post('structure/by-ids')
  structureByIds(@Body() body: StructureByIdsDto) {
    return this.manage.listByIds(body.advertiserId, body.level, body.ids ?? []);
  }

  /** 改计划日预算 */
  @Post('campaign-budget')
  campaignBudget(@Body() body: CampaignBudgetDto) {
    return this.manage.updateCampaignBudget(body.advertiserId, body.campaignId, body.budgetYuan);
  }

  /** 改组日预算 */
  @Post('unit-budget')
  unitBudget(@Body() body: UnitBudgetDto) {
    return this.manage.updateUnitBudget(body.advertiserId, body.unitId, body.budgetYuan);
  }

  /** 改账户日预算 */
  @Post('advertiser-budget')
  advertiserBudget(@Body() body: AdvertiserBudgetDto) {
    return this.manage.updateAdvertiserBudget(body.advertiserId, body.budgetYuan);
  }

  /** 查账户日预算 */
  @Post('advertiser-budget/get')
  advertiserBudgetGet(@Body() body: { advertiserId: string }) {
    return this.manage.getAdvertiserBudget(body.advertiserId);
  }

  /** 批量改组出价 */
  @Post('unit-bid')
  unitBid(@Body() body: UnitBidDto) {
    return this.manage.updateUnitBid(body.advertiserId, body.unitIds ?? [], body.bidYuan);
  }

  /** 改组投放时段（24*7 网格） */
  @Post('unit-schedule')
  unitSchedule(@Body() body: UnitScheduleDto) {
    return this.manage.updateUnitSchedule(body.advertiserId, body.unitId, body.scheduleTime);
  }

  /** 往已存在的组里追加创意（每条创意一个视频素材），用于补未上过计划的素材 */
  @Post('creative-create')
  creativeCreate(@Body() body: CreativeCreateDto) {
    return this.manage.createCreatives(body.advertiserId, body.unitId, body.items ?? []);
  }

  /** 在已有计划下新建广告组（字段从现有组克隆） */
  @Post('unit-create')
  unitCreate(@Body() body: UnitCreateDto) {
    return this.manage.createUnit(body.advertiserId, body.campaignId, body.fields ?? {});
  }

  /** 搜索广告组批量灌关键词（v2/word_info/create，单次 ≤1000 词） */
  @Post('word-create')
  wordCreate(@Body() body: WordCreateDto) {
    return this.manage.createWords(body.advertiserId, body.unitId, body.words ?? [], body.campaignId);
  }

  /** 搜索广告组关键词列表（v2/word_info/list，用于挑出要下线的词 ID） */
  @Post('word-list')
  wordList(@Body() body: WordDeleteDto) {
    return this.manage.listWords(body.advertiserId, body.unitId);
  }

  /** 批量改关键词投放状态（v2/word_info/update/status，单次 ≤20 内部自动切批；1=投放 2=暂停） */
  @Post('word-status')
  wordStatus(@Body() body: WordStatusDto) {
    return this.manage.updateWordStatus(body.advertiserId, body.wordInfoIds ?? [], body.putStatus);
  }  /** 组通用字段更新（unit_name/bid_type 自动补齐；target 为全量替换语义须传完整对象） */
  @Post('unit-update')
  unitUpdate(@Body() body: UnitUpdateDto) {
    return this.manage.updateUnitFields(body.advertiserId, body.unitId, body.fields ?? {});
  }

  /** 改计划/组名称 */
  @Post('rename')
  rename(@Body() body: RenameDto) {
    return this.manage.rename(body.advertiserId, body.level, body.id, body.name);
  }

  /* —— 批量操作（看板多选后用） —— */

  /** 批量改预算（计划/组；逐条下发，返回每条结果） */
  @Post('batch-budget')
  batchBudget(@Body() body: BatchBudgetDto) {
    return this.manage.batchBudget(body.advertiserId, body.level, body.items ?? []);
  }

  /** 批量改出价（广告组；逐条下发，返回每条结果） */
  @Post('batch-bid')
  batchBid(@Body() body: BatchBidDto) {
    return this.manage.batchBid(body.advertiserId, body.items ?? []);
  }

  /** 批量改名（最终名字由前端算好传进来） */
  @Post('batch-rename')
  batchRename(@Body() body: BatchRenameDto) {
    return this.manage.batchRename(body.advertiserId, body.level, body.items ?? []);
  }
}
