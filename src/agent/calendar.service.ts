import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import ICAL from 'ical.js';
import { PrismaService } from '../prisma/prisma.service';

const MAX_ICS_BYTES = 1_000_000;
const MAX_IMPORTED_EVENTS = 2000;
const RECURRENCE_START = 365 * 24 * 60 * 60 * 1000;
const RECURRENCE_END = 2 * 365 * 24 * 60 * 60 * 1000;

export interface CalendarEventInput {
  title?: unknown;
  description?: unknown;
  location?: unknown;
  startAt?: unknown;
  endAt?: unknown;
  allDay?: unknown;
}

interface ImportedEvent {
  title: string;
  description: string | null;
  location: string | null;
  allDay: boolean;
  source: string;
  externalUid: string;
  startAt: Date;
  endAt: Date;
}

@Injectable()
export class CalendarService {
  constructor(private prisma: PrismaService) {}

  async list(userId: string, from?: string, to?: string) {
    const start = parseDateBoundary(from, false);
    const end = parseDateBoundary(to, true);
    if (start && end && start >= end) {
      throw new BadRequestException('The calendar range end must be after its start.');
    }

    return this.prisma.calendarEvent.findMany({
      where: {
        userId,
        ...(start || end
          ? {
              startAt: end ? { lt: end } : undefined,
              endAt: start ? { gt: start } : undefined,
            }
          : {}),
      },
      orderBy: [{ startAt: 'asc' }, { title: 'asc' }],
    });
  }

  async create(userId: string, input: CalendarEventInput) {
    const event = validateEvent(input);
    return this.prisma.calendarEvent.create({
      data: { userId, ...event, source: 'manual' },
    });
  }

  async update(userId: string, id: string, input: CalendarEventInput) {
    const event = validateEvent(input);
    const result = await this.prisma.calendarEvent.updateMany({
      where: { id, userId, source: 'manual' },
      data: event,
    });
    if (!result.count) throw new NotFoundException('Event not found.');
    return this.prisma.calendarEvent.findFirstOrThrow({ where: { id, userId } });
  }

  async remove(userId: string, id: string) {
    const result = await this.prisma.calendarEvent.deleteMany({ where: { id, userId } });
    if (!result.count) throw new NotFoundException('Event not found.');
    return { deleted: true };
  }

  async importIcs(userId: string, ics: unknown) {
    if (typeof ics !== 'string' || !ics.trim()) {
      throw new BadRequestException('Choose a non-empty .ics file to import.');
    }
    if (Buffer.byteLength(ics, 'utf8') > MAX_ICS_BYTES) {
      throw new BadRequestException('The .ics file must be smaller than 1 MB.');
    }

    let calendar: ICAL.Component;
    try {
      calendar = ICAL.Component.fromString(ics);
    } catch {
      throw new BadRequestException('This file is not a valid iCalendar (.ics) file.');
    }
    if (calendar.name !== 'vcalendar') {
      throw new BadRequestException('This file does not contain a valid iCalendar.');
    }

    const components = calendar.getAllSubcomponents('vevent');
    if (!components.length) throw new BadRequestException('No events were found in this .ics file.');

    if (components.length > MAX_IMPORTED_EVENTS) {
      throw new BadRequestException(`The .ics file contains more than ${MAX_IMPORTED_EVENTS} events.`);
    }

    const imported = new Map<string, ImportedEvent>();
    for (const component of components) {
      const event = new ICAL.Event(component);
      if (!event.startDate) continue;
      const uid = event.uid || createHash('sha256').update(JSON.stringify(component.jCal)).digest('hex');
      const startDate = event.startDate;
      const allDay = startDate.isDate;
      const startAt = toEventDate(startDate, allDay);
      const rawEnd = event.endDate;
      const endAt = rawEnd
        ? toEventDate(rawEnd, allDay)
        : new Date(startAt.getTime() + (allDay ? 86_400_000 : 3_600_000));
      const duration = endAt.getTime() - startAt.getTime();
      if (duration <= 0) continue;

      const base = {
        title: event.summary?.trim() || 'Untitled event',
        description: event.description || null,
        location: event.location || null,
        allDay,
        source: 'ics',
      };

      if (!event.isRecurring()) {
        imported.set(uid, { ...base, externalUid: uid, startAt, endAt });
        if (imported.size > MAX_IMPORTED_EVENTS) {
          throw new BadRequestException(`The .ics file contains more than ${MAX_IMPORTED_EVENTS} importable events.`);
        }
        continue;
      }

      const after = new Date(Date.now() - RECURRENCE_START);
      const before = Date.now() + RECURRENCE_END;
      const afterDate = new Date(after);
      const iteratorStart = startDate.clone();
      if (startAt < after) {
        iteratorStart.resetTo(
          afterDate.getUTCFullYear(),
          afterDate.getUTCMonth() + 1,
          afterDate.getUTCDate(),
          startDate.hour,
          startDate.minute,
          startDate.second,
          startDate.zone,
        );
      }
      const iterator = event.iterator(iteratorStart);
      let generated = 0;
      for (let occurrence = iterator.next(); occurrence && generated < MAX_IMPORTED_EVENTS; occurrence = iterator.next()) {
        const occurrenceStart = toEventDate(occurrence, allDay);
        const occurrenceMs = occurrenceStart.getTime();
        if (occurrenceMs > before) break;
        if (occurrenceMs < after.getTime()) continue;
        const occurrenceUid = `${uid}:${occurrenceStart.toISOString()}`;
        imported.set(occurrenceUid, {
          ...base,
          externalUid: occurrenceUid,
          startAt: occurrenceStart,
          endAt: new Date(occurrenceMs + duration),
        });
        generated += 1;
        if (imported.size > MAX_IMPORTED_EVENTS) {
          throw new BadRequestException(`The .ics file contains more than ${MAX_IMPORTED_EVENTS} importable events.`);
        }
      }
    }

    if (!imported.size) {
      throw new BadRequestException('No importable events were found in this .ics file.');
    }
    if (imported.size > MAX_IMPORTED_EVENTS) {
      throw new BadRequestException(`The .ics file contains more than ${MAX_IMPORTED_EVENTS} importable events.`);
    }

    await this.prisma.$transaction(
      [...imported.values()].map((event) =>
        this.prisma.calendarEvent.upsert({
          where: { userId_externalUid: { userId, externalUid: event.externalUid } },
          create: { userId, ...event },
          update: event,
        }),
      ),
    );

    return { imported: imported.size };
  }

  async eventsOnDate(userId: string, date?: string, timeZone?: string) {
    const zone = resolveTimeZone(timeZone);
    const day = date ?? formatDateInZone(new Date(), zone);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
      Number.isNaN(Date.parse(`${day}T00:00:00Z`)) ||
      new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) !== day
    ) {
      throw new BadRequestException('Calendar date must use YYYY-MM-DD format.');
    }
    const start = startOfDayInZone(day, zone);
    const end = startOfDayInZone(shiftDayKey(day, 1), zone);
    const events = await this.prisma.calendarEvent.findMany({
      where: { userId, startAt: { lt: end }, endAt: { gt: start } },
      orderBy: { startAt: 'asc' },
    });
    return events.map((event) => ({
      id: event.id,
      title: event.title,
      date: formatDateInZone(event.startAt, zone),
      ...(event.allDay
        ? { allDay: true }
        : {
            start: formatDateTimeInZone(event.startAt, zone),
            end: formatDateTimeInZone(event.endAt, zone),
          }),
      ...(event.location ? { location: event.location } : {}),
      timeZone: zone,
    }));
  }
}

export function resolveTimeZone(timeZone?: string): string {
  if (timeZone) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone }).format();
      return timeZone;
    } catch {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    }
  }
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

function zonedParts(date: Date, timeZone: string): Record<string, number> {
  const values: Record<string, number> = {};
  for (const part of new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)) {
    if (part.type !== 'literal') values[part.type] = Number(part.value);
  }
  return values;
}

function zoneOffsetMs(instant: Date, timeZone: string): number {
  const parts = zonedParts(instant, timeZone);
  const wallAsUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return wallAsUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

function startOfDayInZone(day: string, timeZone: string): Date {
  const utcMidnight = new Date(`${day}T00:00:00.000Z`);
  const offset = zoneOffsetMs(utcMidnight, timeZone);
  const candidate = new Date(utcMidnight.getTime() - offset);
  const refinedOffset = zoneOffsetMs(candidate, timeZone);
  return refinedOffset === offset ? candidate : new Date(utcMidnight.getTime() - refinedOffset);
}

function shiftDayKey(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function zonedDateTimeToUtc(day: string, time: string, timeZone: string): Date {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!dateMatch || shiftDayKey(day, 0) !== day) {
    throw new BadRequestException('Event date must use YYYY-MM-DD format.');
  }
  const timeMatch = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (!timeMatch) throw new BadRequestException('Event time must use HH:mm (24-hour) format.');
  const utcGuess = new Date(Date.UTC(
    Number(dateMatch[1]),
    Number(dateMatch[2]) - 1,
    Number(dateMatch[3]),
    Number(timeMatch[1]),
    Number(timeMatch[2]),
    0,
  ));
  const offset = zoneOffsetMs(utcGuess, timeZone);
  const candidate = new Date(utcGuess.getTime() - offset);
  const refinedOffset = zoneOffsetMs(candidate, timeZone);
  return refinedOffset === offset ? candidate : new Date(utcGuess.getTime() - refinedOffset);
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

export function formatDateInZone(date: Date, timeZone: string): string {
  const parts = zonedParts(date, timeZone);
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`;
}

export function formatDateTimeInZone(date: Date, timeZone: string): string {
  const parts = zonedParts(date, timeZone);
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)} ${pad(parts.hour)}:${pad(parts.minute)}`;
}

function validateEvent(input: CalendarEventInput) {
  if (typeof input.title !== 'string' || !input.title.trim()) {
    throw new BadRequestException('Event title is required.');
  }

  const startAt = parseEventDate(input.startAt, 'start');
  const endAt = parseEventDate(input.endAt, 'end');
  if (endAt <= startAt) {
    throw new BadRequestException('The event end must be after its start.');
  }

  return {
    title: input.title.trim().slice(0, 200),
    description: optionalText(input.description, 'description', 5000),
    location: optionalText(input.location, 'location', 500),
    startAt,
    endAt,
    allDay: input.allDay === true,
  };
}

function parseEventDate(value: unknown, field: string): Date {
  if (typeof value !== 'string' || !value.trim()) {
    throw new BadRequestException(`Event ${field} time is required.`);
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new BadRequestException(`Event ${field} time is invalid.`);
  return date;
}

function optionalText(value: unknown, field: string, limit: number): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') throw new BadRequestException(`Event ${field} must be text.`);
  return value.trim().slice(0, limit) || null;
}

function parseDateBoundary(value: string | undefined, endOfDay: boolean): Date | undefined {
  if (!value) return undefined;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new BadRequestException('Calendar range dates must use YYYY-MM-DD format.');
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new BadRequestException('Calendar range date is invalid.');
  }
  if (endOfDay) date.setUTCDate(date.getUTCDate() + 1);
  return date;
}

function toEventDate(value: ICAL.Time, allDay: boolean): Date {
  if (allDay) return new Date(Date.UTC(value.year, value.month - 1, value.day));
  return value.toJSDate();
}

