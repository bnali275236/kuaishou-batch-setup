import { Global, Module } from '@nestjs/common';
import { CreativeAttrStore } from './creative-attr.store';
import { PrismaService } from './prisma.service';

@Global()
@Module({
  providers: [PrismaService, CreativeAttrStore],
  // CreativeAttrStore 全局导出：凡是会「创建创意」的模块（任务引擎、手工创建）
  // 都必须把广告语落库 —— 平台不回读，漏一次就永久缺文案。
  exports: [PrismaService, CreativeAttrStore],
})
export class PrismaModule {}
