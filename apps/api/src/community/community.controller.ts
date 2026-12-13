import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import type { CreatePostRequest, CreateReplyRequest, ModerateRequest, ReportRequest, VoteRequest } from '@mama-care/shared';
import { AnyUser, CurrentCaller, type Caller } from '../auth/current-user';
import { ContractBody } from '../common/zod.pipe';
import { CommunityService } from './community.service';

/**
 * The community (contract v2.9). Mothers, next of kin and staff all come here, so these routes take either token
 * (AnyUser) and the service decides what each may do. The report queue and moderation take staff tokens only.
 */
@Controller('community')
export class CommunityController {
  constructor(private readonly community: CommunityService) {}

  @AnyUser() @Get('me') me(@CurrentCaller() c: Caller) { return this.community.me(c); }
  @AnyUser() @Get('rooms') rooms() { return this.community.rooms(); }

  @AnyUser() @Get('posts')
  posts(@CurrentCaller() c: Caller, @Query('room') room?: string, @Query('q') q?: string, @Query('sort') sort?: string, @Query('cursor') cursor?: string) {
    return this.community.posts(c, { room, q, sort, cursor });
  }

  @AnyUser() @Get('posts/:id') thread(@CurrentCaller() c: Caller, @Param('id', ParseUUIDPipe) id: string) { return this.community.thread(c, id); }

  @AnyUser() @Post('posts') @HttpCode(200)
  createPost(@CurrentCaller() c: Caller, @Body(new ContractBody('POST /community/posts')) b: CreatePostRequest) { return this.community.createPost(c, b); }

  @AnyUser() @Delete('posts/:id') remove(@CurrentCaller() c: Caller, @Param('id', ParseUUIDPipe) id: string) { return this.community.remove(c, 'POST', id); }

  @AnyUser() @Post('posts/:id/replies') @HttpCode(200)
  reply(@CurrentCaller() c: Caller, @Param('id', ParseUUIDPipe) id: string, @Body(new ContractBody('POST /community/posts/:id/replies')) b: CreateReplyRequest) {
    return this.community.createReply(c, id, b);
  }

  @AnyUser() @Delete('replies/:id') removeReply(@CurrentCaller() c: Caller, @Param('id', ParseUUIDPipe) id: string) { return this.community.remove(c, 'REPLY', id); }

  @AnyUser() @Put('posts/:id/vote')
  votePost(@CurrentCaller() c: Caller, @Param('id', ParseUUIDPipe) id: string, @Body(new ContractBody('PUT /community/posts/:id/vote')) b: VoteRequest) { return this.community.vote(c, 'POST', id, b.value); }

  @AnyUser() @Put('replies/:id/vote')
  voteReply(@CurrentCaller() c: Caller, @Param('id', ParseUUIDPipe) id: string, @Body(new ContractBody('PUT /community/replies/:id/vote')) b: VoteRequest) { return this.community.vote(c, 'REPLY', id, b.value); }

  @AnyUser() @Post('posts/:id/report') @HttpCode(200)
  reportPost(@CurrentCaller() c: Caller, @Param('id', ParseUUIDPipe) id: string, @Body(new ContractBody('POST /community/posts/:id/report')) b: ReportRequest) { return this.community.report(c, 'POST', id, b); }

  @AnyUser() @Post('replies/:id/report') @HttpCode(200)
  reportReply(@CurrentCaller() c: Caller, @Param('id', ParseUUIDPipe) id: string, @Body(new ContractBody('POST /community/replies/:id/report')) b: ReportRequest) { return this.community.report(c, 'REPLY', id, b); }

  @AnyUser() @Post('check') @HttpCode(200)
  check(@Body(new ContractBody('POST /community/check')) b: { text: string }) { return this.community.check(b.text); }

  @AnyUser() @Get('notices') notices(@CurrentCaller() c: Caller) { return this.community.notices(c); }
  @AnyUser() @Post('notices/read') @HttpCode(200) read(@CurrentCaller() c: Caller) { return this.community.markRead(c); }

  /** Staff only: no AnyUser, so a mother's token is refused before the handler runs. */
  @Get('reports') async reports(@CurrentCaller() c: Caller) { return this.community.reports(c); }

  @Post('posts/:id/moderate') @HttpCode(200)
  moderatePost(@CurrentCaller() c: Caller, @Param('id', ParseUUIDPipe) id: string, @Body(new ContractBody('POST /community/posts/:id/moderate')) b: ModerateRequest) { return this.community.moderate(c, 'POST', id, b); }

  @Post('replies/:id/moderate') @HttpCode(200)
  moderateReply(@CurrentCaller() c: Caller, @Param('id', ParseUUIDPipe) id: string, @Body(new ContractBody('POST /community/replies/:id/moderate')) b: ModerateRequest) { return this.community.moderate(c, 'REPLY', id, b); }
}
