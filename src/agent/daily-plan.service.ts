import { GatewayTimeoutException, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { APIConnectionTimeoutError } from 'openai';
import { PrismaService } from '../prisma/prisma.service';
import { AiService } from '../ai/ai.service';
import { CalendarService, formatDateInZone, resolveTimeZone } from './calendar.service';
import { getWeather } from './tools';
import { DAILY_PLAN_PROMPT } from './prompt';

@Injectable()
export class DailyPlanService {
  private readonly logger = new Logger(DailyPlanService.name);

  constructor(
    private prisma: PrismaService,
    private ai: AiService,
    private calendar: CalendarService,
  ) {}

  @Cron(process.env.DAILY_PLAN_CRON || '0 8 * * *')
  async generateAll() {
    const users = await this.prisma.user.findMany({ select: { id: true } });
    this.logger.log(`daily plan: generating for ${users.length} user(s)`);
    for (const { id: userId } of users) {
      try {
        await this.generateFor(userId);
      } catch (err) {
        this.logger.warn(`daily plan failed for "${userId}": ${(err as Error).message}`);
      }
    }
  }

  async getToday(userId: string) {
    const date = todayKey();
    const existing = await this.prisma.dailyPlan.findUnique({
      where: { userId_date: { userId, date } },
    });
    if (existing) return existing;
    return this.generateFor(userId);
  }

  async generateFor(userId: string) {
    const date = todayKey();

    const tasks = await this.prisma.task.findMany({
      where: { userId, done: false },
      orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
      select: { title: true, dueDate: true },
    });

    const weather = await getWeather(process.env.DAILY_PLAN_CITY || 'Dhaka').catch(() => null);
    const events = await this.calendar.eventsOnDate(userId, date, resolveTimeZone());

    let content = '';
    try {
      const stream = await this.ai.client.chat.completions.create({
        model: this.ai.chatModel,
        temperature: 0.4,
        max_tokens: 300,
        stream: true,
        messages: [
          { role: 'system', content: DAILY_PLAN_PROMPT },
          {
            role: 'user',
            content: JSON.stringify({
              today: date,
              openTasks: tasks.map((t) => ({ title: t.title, dueDate: t.dueDate })),
              weather,
              calendarEvents: events,
            }),
          },
        ],
      });
      for await (const chunk of stream) {
        content += chunk.choices[0]?.delta?.content ?? '';
      }
    } catch (error) {
      if (!(error instanceof APIConnectionTimeoutError)) throw error;

      this.logger.warn(`daily plan timed out using model "${this.ai.chatModel}"`);
      throw new GatewayTimeoutException('AI provider timed out while generating the daily plan. Please retry.');
    }

    content =
      content.trim() ||
      `Good morning! You have ${tasks.length} open task(s) today. Start with the most urgent one.`;

    const plan = await this.prisma.dailyPlan.upsert({
      where: { userId_date: { userId, date } },
      create: { userId, date, content },
      update: { content },
    });
    this.logger.log(`daily plan generated for "${userId}"`);
    return plan;
  }
}

function todayKey(): string {
  return formatDateInZone(new Date(), resolveTimeZone());
}
