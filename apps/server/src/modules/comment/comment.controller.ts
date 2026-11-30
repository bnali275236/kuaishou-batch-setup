import { Body, Controller, Post } from '@nestjs/common';
import {
  CommentService,
  type BatchReplyItem,
  type BatchShieldItem,
  type CommentQuery,
  type ReplyItem,
  type ShieldItem,
} from './comment.service';

/** 评论区维护：列表 / 楼中楼 / 回复 / 屏蔽 / 置顶 */
@Controller('api/comment')
export class CommentController {
  constructor(private readonly comments: CommentService) {}

  /** 拉评论（多账户扇出，服务层合并按时间倒序） */
  @Post('list')
  list(@Body() body: CommentQuery) {
    return this.comments.list(body);
  }

  /** 楼中楼 */
  @Post('tree')
  tree(@Body() body: { advertiserId: string; commentId: string }) {
    return this.comments.tree(body.advertiserId, body.commentId);
  }

  /** 批量回复（逐条校验平台返回结果） */
  @Post('reply')
  reply(@Body() body: { advertiserId: string; items: ReplyItem[] }) {
    return this.comments.reply(body.advertiserId, body.items);
  }

  /** 批量屏蔽（单向，无解禁接口） */
  @Post('shield')
  shield(@Body() body: { advertiserId: string; items: ShieldItem[] }) {
    return this.comments.shield(body.advertiserId, body.items);
  }

  /** 置顶 / 取消置顶 */
  @Post('top')
  top(@Body() body: { advertiserId: string; commentId: string; photoId: string; top: boolean }) {
    return this.comments.toggleTop(body.advertiserId, body.commentId, body.photoId, body.top);
  }

  /** 批量屏蔽（跨账户，服务端按账户分组 + 50 条分片） */
  @Post('shield-batch')
  shieldBatch(@Body() body: { items: BatchShieldItem[] }) {
    return this.comments.shieldBatch(body.items);
  }

  /** 批量回复（同一文案回多条，跨账户分组，逐条核对结果） */
  @Post('reply-batch')
  replyBatch(@Body() body: { items: BatchReplyItem[] }) {
    return this.comments.replyBatch(body.items);
  }
}
