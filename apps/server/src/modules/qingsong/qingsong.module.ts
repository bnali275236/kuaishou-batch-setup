import { Module } from '@nestjs/common';
import { QingsongController } from './qingsong.controller';
import { QingsongService } from './qingsong.service';

/** 平台口径查询：转发青松知识库问答，不依赖账户 token */
@Module({
  controllers: [QingsongController],
  providers: [QingsongService],
  exports: [QingsongService],
})
export class QingsongModule {}
