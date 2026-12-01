import { Body, Controller, Get, Post } from '@nestjs/common';
import { OptimizeLevel, OptimizeRules, OptimizeService } from './optimize.service';

class PreviewDto {
  /** 空 = 全部 ACTIVE 账户 */
  advertiserIds?: string[];
  rules?: Partial<OptimizeRules>;
}

class ApplyDto {
  items!: Array<{ advertiserId: string; level: OptimizeLevel; id: string }>;
}

@Controller('api/optimize')
export class OptimizeController {
  constructor(private readonly optimize: OptimizeService) {}

  /** 读取已保存的优化规则（没存过则返回默认值） */
  @Get('rules')
  rules() {
    return this.optimize.getRules();
  }

  /** 保存规则；同时返回归一化后的值，前端直接用它刷新表单 */
  @Post('rules')
  saveRules(@Body() body: Partial<OptimizeRules>) {
    return this.optimize.saveRules(body);
  }

  /** 预览：扫一遍在投条目，列出命中规则的候选（不碰账户） */
  @Post('preview')
  preview(@Body() body: PreviewDto) {
    return this.optimize.preview(body?.advertiserIds ?? [], body?.rules);
  }

  /** 执行：对勾选的条目下发暂停 */
  @Post('apply')
  apply(@Body() body: ApplyDto) {
    return this.optimize.apply(body?.items ?? []);
  }

  /** 紧急暂停预览：列出范围内所有在投计划（计划层），只读扫描，不碰账户 */
  @Post('emergency-preview')
  emergencyPreview(@Body() body: PreviewDto) {
    return this.optimize.emergencyPreview(body?.advertiserIds ?? []);
  }
}
