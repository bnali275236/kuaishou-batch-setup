import { Body, Controller, Get, Post } from '@nestjs/common';
import { QingsongService } from './qingsong.service';

/** 平台口径查询（青松知识库问答） */
@Controller('api/qingsong')
export class QingsongController {
  constructor(private readonly qingsong: QingsongService) {}

  /** 密钥是否就绪、来源与提示 */
  @Get('status')
  status() {
    return this.qingsong.status();
  }

  /** 保存 app-key（仅本机写入数据目录，前端不回显完整值） */
  @Post('key')
  saveKey(@Body() body: { appKey: string; baseUrl?: string }) {
    return this.qingsong.saveKey(body?.appKey, body?.baseUrl);
  }

  /** 提问 */
  @Post('ask')
  ask(@Body() body: { query: string; enableThink?: boolean }) {
    return this.qingsong.ask(body?.query, Boolean(body?.enableThink));
  }
}
