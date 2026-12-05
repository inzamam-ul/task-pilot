import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { AgentService } from './agent.service';
import { DailyPlanService } from './daily-plan.service';
import { AuthenticatedRequest, GoogleSessionGuard } from './google-session.guard';

@Controller('agent')
@UseGuards(GoogleSessionGuard)
export class AgentController {
  constructor(
    private agent: AgentService,
    private dailyPlan: DailyPlanService,
  ) {}

  @Post('chat')
  chat(
    @Body('message') message: string,
    @Body('conversationId') conversationId: string | undefined,
    @Body('timeZone') timeZone: string | undefined,
    @Req() request: AuthenticatedRequest,
  ) {
    if (!message?.trim()) throw new BadRequestException('message is required');
    return this.agent.chat(request.authUser.id, message.trim(), conversationId, timeZone);
  }

  @Post('chat/stream')
  async chatStream(
    @Body('message') message: string,
    @Body('conversationId') conversationId: string | undefined,
    @Body('timeZone') timeZone: string | undefined,
    @Req() request: AuthenticatedRequest,
    @Res() res: Response,
  ) {
    if (!message?.trim()) throw new BadRequestException('message is required');
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();
    for await (const event of this.agent.chatStream(request.authUser.id, message.trim(), conversationId, timeZone)) {
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    }
    res.end();
  }

  @Get('daily-plan')
  getDailyPlan(@Req() request: AuthenticatedRequest) {
    return this.dailyPlan.getToday(request.authUser.id);
  }

  @Post('daily-plan/refresh')
  refreshDailyPlan(@Req() request: AuthenticatedRequest) {
    return this.dailyPlan.generateFor(request.authUser.id);
  }

  @Get('conversations')
  conversations(@Req() request: AuthenticatedRequest) {
    return this.agent.conversations(request.authUser.id);
  }

  @Get('conversations/:id')
  async conversation(@Param('id') id: string, @Req() request: AuthenticatedRequest) {
    const convo = await this.agent.conversation(id, request.authUser.id);
    if (!convo) throw new NotFoundException('Conversation not found');
    return convo;
  }
}
