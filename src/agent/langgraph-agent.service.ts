import { Injectable, Logger } from '@nestjs/common';
import { ChatOpenAI } from '@langchain/openai';
import { createReactAgent } from '@langchain/langgraph/prebuilt';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { AIMessage, HumanMessage, SystemMessage } from '@langchain/core/messages';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service';
import { AiService } from '../ai/ai.service';
import { CalendarService, resolveTimeZone } from './calendar.service';
import { executeTool, ToolStep } from './tools';
import { SYSTEM_PROMPT } from './prompt';

@Injectable()
export class LangGraphAgentService {
  private readonly logger = new Logger(LangGraphAgentService.name);

  constructor(
    private prisma: PrismaService,
    private ai: AiService,
    private calendar: CalendarService,
  ) {}

  async chat(
    userId: string,
    history: { role: string; content: string }[],
    timeZone?: string,
  ): Promise<{ answer: string; steps: ToolStep[] }> {
    const ctx = { prisma: this.prisma, userId, calendar: this.calendar, timeZone: resolveTimeZone(timeZone) };
    const steps: ToolStep[] = [];

    const llm = new ChatOpenAI({
      model: this.ai.chatModel,
      apiKey: process.env.AI_API_KEY || 'ollama',
      configuration: { baseURL: process.env.AI_BASE_URL || 'http://localhost:11435/v1' },
      temperature: 0.2,
      timeout: 120_000,
      maxRetries: 1,
    });

    const wrap = <T extends z.ZodRawShape>(name: string, description: string, shape: T) =>
      new DynamicStructuredTool({
        name,
        description,
        schema: z.object(shape),
        func: async (input) => {
          this.logger.log(`tool call: ${name}(${JSON.stringify(input)})`);
          const result = await executeTool(name, input as Record<string, unknown>, ctx);
          steps.push({ tool: name, args: input as Record<string, unknown>, result });
          return JSON.stringify(result);
        },
      });

    const tools = [
      wrap(
        'manageTasks',
        "Manage the user's to-do list. Use 'list' to see tasks, 'create' to add one, 'complete' or 'delete' with a taskId from a previous list call.",
        {
          action: z.enum(['list', 'create', 'complete', 'delete']),
          taskId: z.string().optional().describe('Task id (needed for complete/delete)'),
          title: z.string().optional().describe('Task title (needed for create)'),
          dueDate: z.string().optional().describe('ISO date, e.g. 2026-12-06 (optional, for create)'),
        },
      ),
      wrap(
        'getWeather',
        "Get current weather and tomorrow's forecast for a city. Always call this when planning the user's day. If no city is specified, omit city to use the configured default.",
        {
          city: z.string().optional().describe('City name, e.g. "Dhaka" (optional; defaults to DAILY_PLAN_CITY)'),
        },
      ),
      wrap(
        'getCurrentDateTime',
        'Get the current date and time. ALWAYS call this before creating tasks with relative dates like "tomorrow" or "next Friday".',
        {},
      ),
      wrap(
        'listCalendarEvents',
        "List events from the user's private TaskPilot calendar for a day. Use for questions about meetings, schedule or availability.",
        {
          date: z.string().optional().describe('ISO date, e.g. 2026-12-06. Defaults to today.'),
          maxResults: z.number().optional().describe('Max events to return (default 10)'),
        },
      ),
      wrap(
        'manageCalendarEvents',
        "Create, update or delete events on the user's private TaskPilot calendar (meetings, appointments, scheduled activities). Use this — never manageTasks — when the user asks to schedule or add an event to their calendar.",
        {
          action: z.enum(['create', 'update', 'delete']),
          eventId: z.string().optional().describe('Event id from listCalendarEvents (needed for update/delete)'),
          title: z.string().optional().describe('Event title (required for create)'),
          date: z.string().optional().describe('Local date in YYYY-MM-DD format (required for create)'),
          startTime: z.string().optional().describe('Local start time in HH:mm 24-hour format, e.g. "10:00" (required for create unless allDay)'),
          endTime: z.string().optional().describe('Local end time in HH:mm 24-hour format (optional; defaults to 1 hour after startTime)'),
          allDay: z.boolean().optional().describe('True for all-day events with no specific time (optional, default false)'),
          location: z.string().optional().describe('Event location (optional)'),
          description: z.string().optional().describe('Event description or notes (optional)'),
        },
      ),
    ];

    const agent = createReactAgent({ llm, tools });
    const result = await agent.invoke(
      {
        messages: [
          new SystemMessage(SYSTEM_PROMPT),
          ...history.map((m) =>
            m.role === 'assistant' ? new AIMessage(m.content) : new HumanMessage(m.content),
          ),
        ],
      },
      { recursionLimit: 12 },
    );

    const last = result.messages[result.messages.length - 1];
    const answer =
      typeof last.content === 'string'
        ? last.content
        : (last.content as { text?: string }[]).map((c) => c.text ?? '').join('');
    return { answer, steps };
  }
}
