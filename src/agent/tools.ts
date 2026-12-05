import type { PrismaService } from '../prisma/prisma.service';
import {
  formatDateInZone,
  formatDateTimeInZone,
  resolveTimeZone,
  zonedDateTimeToUtc,
  type CalendarService,
} from './calendar.service';

export interface ToolStep {
  tool: string;
  args: Record<string, unknown>;
  result: unknown;
}

export interface ToolContext {
  prisma: PrismaService;
  userId: string;
  calendar: CalendarService;
  timeZone: string;
}

export const AGENT_TOOLS = [
  {
    type: 'function' as const,
    function: {
      name: 'manageTasks',
      description:
        "Manage the user's to-do list. Use 'list' to see tasks, 'create' to add one, 'complete' or 'delete' with a taskId from a previous list call.",
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'create', 'complete', 'delete'] },
          taskId: { type: 'string', description: 'Task id (needed for complete/delete)' },
          title: { type: 'string', description: 'Task title (needed for create)' },
          dueDate: { type: 'string', description: 'ISO date, e.g. 2026-12-06 (optional, for create)' },
        },
        required: ['action'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'getWeather',
      description:
        "Get current weather and tomorrow's forecast for a city. Always call this when planning the user's day. If no city is specified, omit city to use the configured default.",
      parameters: {
        type: 'object',
        properties: {
          city: { type: 'string', description: 'City name, e.g. "Dhaka" (optional; defaults to DAILY_PLAN_CITY)' },
        },
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'getCurrentDateTime',
      description:
        'Get the current date and time. ALWAYS call this before creating tasks with relative dates like "tomorrow" or "next Friday".',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'listCalendarEvents',
      description:
        "List events from the user's private TaskPilot calendar for a day. Use when asked about their schedule, meetings or events. For today, omit date.",
      parameters: {
        type: 'object',
        properties: {
          date: { type: 'string', description: 'ISO date, e.g. 2026-12-06. Defaults to today.' },
          maxResults: { type: 'number', description: 'Max events to return (default 10)' },
        },
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'manageCalendarEvents',
      description:
        "Create, update or delete events on the user's private TaskPilot calendar (meetings, appointments, scheduled activities). Use this — never manageTasks — when the user asks to schedule or add an event to their calendar.",
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['create', 'update', 'delete'] },
          eventId: { type: 'string', description: 'Event id from listCalendarEvents (needed for update/delete)' },
          title: { type: 'string', description: 'Event title (required for create)' },
          date: { type: 'string', description: 'Local date in YYYY-MM-DD format (required for create)' },
          startTime: { type: 'string', description: 'Local start time in HH:mm 24-hour format, e.g. "10:00" (required for create unless allDay)' },
          endTime: { type: 'string', description: 'Local end time in HH:mm 24-hour format (optional; defaults to 1 hour after startTime)' },
          allDay: { type: 'boolean', description: 'True for all-day events with no specific time (optional, default false)' },
          location: { type: 'string', description: 'Event location (optional)' },
          description: { type: 'string', description: 'Event description or notes (optional)' },
        },
        required: ['action'],
      },
    },
  },
];

export async function executeTool(
  name: string,
  args: Record<string, unknown>,
  ctx: ToolContext,
): Promise<unknown> {
  try {
    switch (name) {
      case 'manageTasks':
        return await manageTasks(args, ctx.prisma, ctx.userId);
      case 'getWeather':
        return await getWeather(args.city ? String(args.city) : undefined);
      case 'getCurrentDateTime': {
        const now = new Date();
        const timeZone = resolveTimeZone(ctx.timeZone);
        return {
          now: now.toISOString(),
          localDate: formatDateInZone(now, timeZone),
          localTime: new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' }).format(now),
          weekday: new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'long' }).format(now),
          timeZone,
        };
      }
      case 'listCalendarEvents':
        return {
          events: (await ctx.calendar.eventsOnDate(
            ctx.userId,
            args.date ? String(args.date) : undefined,
            ctx.timeZone,
          )).slice(0, typeof args.maxResults === 'number' ? Math.max(1, args.maxResults) : 10),
        };
      case 'manageCalendarEvents':
        return await manageCalendarEvents(args, ctx);
      default:
        return { error: `Unknown tool: ${name}` };
    }
  } catch (err) {
    return { error: (err as Error).message };
  }
}

async function manageTasks(args: Record<string, unknown>, prisma: PrismaService, userId: string) {
  switch (args.action) {
    case 'list': {
      const tasks = await prisma.task.findMany({
        where: { userId },
        orderBy: [{ done: 'asc' }, { dueDate: 'asc' }],
      });
      return { tasks: tasks.map((t) => ({ id: t.id, title: t.title, done: t.done, dueDate: t.dueDate })) };
    }
    case 'create': {
      if (!args.title) return { error: 'title is required to create a task' };
      const task = await prisma.task.create({
        data: {
          userId,
          title: String(args.title),
          dueDate: args.dueDate ? new Date(String(args.dueDate)) : null,
        },
      });
      return { created: { id: task.id, title: task.title, dueDate: task.dueDate } };
    }
    case 'complete': {
      if (!args.taskId) return { error: 'taskId is required (call list first)' };
      const task = await prisma.task.update({ where: { id: String(args.taskId) }, data: { done: true } });
      return { completed: task.title };
    }
    case 'delete': {
      if (!args.taskId) return { error: 'taskId is required (call list first)' };
      await prisma.task.delete({ where: { id: String(args.taskId) } });
      return { deleted: true };
    }
    default:
      return { error: `Unknown action: ${String(args.action)}` };
  }
}

async function manageCalendarEvents(args: Record<string, unknown>, ctx: ToolContext) {
  const timeZone = resolveTimeZone(ctx.timeZone);
  const action = String(args.action ?? '');

  if (action === 'create') {
    if (!args.title) return { error: 'title is required to create an event' };
    if (!args.date) return { error: 'date (YYYY-MM-DD) is required to create an event' };
    const allDay = args.allDay === true;
    const day = String(args.date);
    const startAt = allDay
      ? zonedDateTimeToUtc(day, '00:00', 'UTC')
      : zonedDateTimeToUtc(day, String(args.startTime ?? ''), timeZone);
    const endAt = resolveEndTime(startAt, day, args.endTime, allDay, timeZone);
    const event = await ctx.calendar.create(ctx.userId, {
      title: String(args.title),
      description: args.description,
      location: args.location,
      startAt: startAt.toISOString(),
      endAt: endAt.toISOString(),
      allDay,
    });
    return { created: formatEventForAgent(event, timeZone) };
  }

  if (action === 'update' || action === 'delete') {
    if (!args.eventId) return { error: `eventId is required for ${action} (call listCalendarEvents first)` };
    const existing = await ctx.prisma.calendarEvent.findFirst({
      where: { id: String(args.eventId), userId: ctx.userId },
    });
    if (!existing) return { error: 'Event not found' };
    if (existing.source !== 'manual') return { error: 'Imported .ics events cannot be edited or deleted' };

    if (action === 'delete') {
      await ctx.calendar.remove(ctx.userId, existing.id);
      return { deleted: true, title: existing.title };
    }

    const allDay = args.allDay === undefined ? existing.allDay : args.allDay === true;
    const day = args.date ? String(args.date) : formatDateInZone(existing.startAt, timeZone);
    let startAt: Date;
    if (allDay) {
      startAt = zonedDateTimeToUtc(day, '00:00', 'UTC');
    } else if (args.startTime) {
      startAt = zonedDateTimeToUtc(day, String(args.startTime), timeZone);
    } else if (args.date || args.allDay !== undefined) {
      startAt = zonedDateTimeToUtc(day, formatDateTimeInZone(existing.startAt, timeZone).slice(11), timeZone);
    } else {
      startAt = existing.startAt;
    }
    const endAt = args.endTime || args.startTime || args.date || args.allDay !== undefined
      ? resolveEndTime(startAt, day, args.endTime, allDay, timeZone, existing.endAt.getTime() - existing.startAt.getTime())
      : existing.endAt;

    const event = await ctx.calendar.update(ctx.userId, existing.id, {
      title: args.title ? String(args.title) : existing.title,
      description: args.description === undefined ? existing.description : args.description,
      location: args.location === undefined ? existing.location : args.location,
      startAt: startAt.toISOString(),
      endAt: endAt.toISOString(),
      allDay,
    });
    return { updated: formatEventForAgent(event, timeZone) };
  }

  return { error: `Unknown action: ${action}` };
}

function resolveEndTime(
  startAt: Date,
  day: string,
  endTime: unknown,
  allDay: boolean,
  timeZone: string,
  fallbackDurationMs?: number,
): Date {
  if (allDay) return new Date(startAt.getTime() + 86_400_000);
  if (endTime) {
    let endAt = zonedDateTimeToUtc(day, String(endTime), timeZone);
    if (endAt <= startAt) endAt = new Date(endAt.getTime() + 86_400_000);
    return endAt;
  }
  return new Date(startAt.getTime() + (fallbackDurationMs && fallbackDurationMs > 0 ? fallbackDurationMs : 3_600_000));
}

function formatEventForAgent(
  event: { id: string; title: string; startAt: Date; endAt: Date; allDay: boolean; location: string | null },
  timeZone: string,
) {
  return {
    id: event.id,
    title: event.title,
    date: formatDateInZone(event.startAt, timeZone),
    ...(event.allDay
      ? { allDay: true }
      : {
          start: formatDateTimeInZone(event.startAt, timeZone),
          end: formatDateTimeInZone(event.endAt, timeZone),
        }),
    ...(event.location ? { location: event.location } : {}),
    timeZone,
  };
}

const WEATHER_CODES: Record<number, string> = {
  0: 'clear sky', 1: 'mainly clear', 2: 'partly cloudy', 3: 'overcast',
  45: 'fog', 48: 'depositing rime fog',
  51: 'light drizzle', 53: 'drizzle', 55: 'dense drizzle',
  61: 'light rain', 63: 'rain', 65: 'heavy rain',
  71: 'light snow', 73: 'snow', 75: 'heavy snow',
  80: 'light showers', 81: 'showers', 82: 'violent showers',
  95: 'thunderstorm', 96: 'thunderstorm with hail', 99: 'thunderstorm with heavy hail',
};

export async function getWeather(city?: string) {
  const targetCity = city?.trim() || process.env.DAILY_PLAN_CITY || 'Dhaka';

  const geo = await fetch(
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(targetCity)}&count=1`,
  ).then((r) => r.json());
  const place = geo?.results?.[0];
  if (!place) return { error: `City not found: ${targetCity}` };

  const wx = await fetch(
    `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}` +
      `&current=temperature_2m,weather_code,wind_speed_10m` +
      `&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=2`,
  ).then((r) => r.json());

  return {
    city: place.name,
    country: place.country,
    now: {
      temperatureC: wx.current?.temperature_2m,
      condition: WEATHER_CODES[wx.current?.weather_code] ?? `code ${wx.current?.weather_code}`,
      windKmh: wx.current?.wind_speed_10m,
    },
    tomorrow: {
      maxC: wx.daily?.temperature_2m_max?.[1],
      minC: wx.daily?.temperature_2m_min?.[1],
      rainChancePct: wx.daily?.precipitation_probability_max?.[1],
    },
  };
}
