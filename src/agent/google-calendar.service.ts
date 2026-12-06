import { Injectable, Logger } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { google } from 'googleapis';
import { PrismaService } from '../prisma/prisma.service';

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

export type GoogleOAuthState =
  | { type: 'login' }
  | { type: 'calendar'; userId: string; googleId: string };

export class GoogleAccountMismatchError extends Error {}

@Injectable()
export class GoogleCalendarService {
  private readonly logger = new Logger(GoogleCalendarService.name);
  private readonly pendingOAuthStates = new Map<
    string,
    { flow: GoogleOAuthState; expiresAt: number }
  >();

  constructor(private prisma: PrismaService) {}

  get configured(): boolean {
    return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
  }

  async connectionStatus(userId: string) {
    if (!this.configured) return { configured: false, connected: false };

    const token = await this.prisma.googleToken.findUnique({
      where: { userId },
      select: { id: true },
    });
    return { configured: true, connected: Boolean(token) };
  }

  private oauthClient() {
    const port = process.env.PORT || 3100;
    return new google.auth.OAuth2(
      process.env.GOOGLE_CLIENT_ID,
      process.env.GOOGLE_CLIENT_SECRET,
      process.env.GOOGLE_REDIRECT_URI || `http://localhost:${port}/api/auth/google/callback`,
    );
  }

  loginUrl(): string {
    return this.createAuthUrl({ type: 'login' }, ['openid', 'email', 'profile'], 'select_account');
  }

  calendarAuthUrl(userId: string, googleId: string): string {
    return this.createAuthUrl(
      { type: 'calendar', userId, googleId },
      ['openid', 'email', 'profile', 'https://www.googleapis.com/auth/calendar.readonly'],
      'consent select_account',
    );
  }

  private createAuthUrl(flow: GoogleOAuthState, scope: string[], prompt: string): string {
    const now = Date.now();
    for (const [state, pending] of this.pendingOAuthStates) {
      if (pending.expiresAt <= now) this.pendingOAuthStates.delete(state);
    }

    const state = randomBytes(32).toString('base64url');
    this.pendingOAuthStates.set(state, { flow, expiresAt: now + OAUTH_STATE_TTL_MS });

    return this.oauthClient().generateAuthUrl({
      access_type: 'offline',
      prompt,
      scope,
      state,
    });
  }

  consumeOAuthState(state?: string): GoogleOAuthState | undefined {
    if (!state) return undefined;
    const pending = this.pendingOAuthStates.get(state);
    this.pendingOAuthStates.delete(state);
    if (!pending || pending.expiresAt <= Date.now()) return undefined;
    return pending.flow;
  }

  async signIn(code: string) {
    const { profile } = await this.exchangeCode(code);
    return this.prisma.user.upsert({
      where: { googleId: profile.googleId },
      create: profile,
      update: {
        email: profile.email,
        name: profile.name,
        picture: profile.picture,
      },
    });
  }

  async handleCallback(code: string, userId: string, expectedGoogleId: string) {
    const { tokens, accessToken, profile } = await this.exchangeCode(code);
    if (profile.googleId !== expectedGoogleId) throw new GoogleAccountMismatchError();

    await this.prisma.user.update({
      where: { id: userId },
      data: {
        email: profile.email,
        name: profile.name,
        picture: profile.picture,
      },
    });

    await this.prisma.googleToken.upsert({
      where: { userId },
      create: {
        userId,
        accessToken,
        refreshToken: tokens.refresh_token ?? '',
        expiryDate: tokens.expiry_date ? new Date(tokens.expiry_date) : null,
        profileName: profile.name,
        profileEmail: profile.email,
        profilePicture: profile.picture,
      },
      update: {
        accessToken,
        ...(tokens.refresh_token ? { refreshToken: tokens.refresh_token } : {}),
        expiryDate: tokens.expiry_date ? new Date(tokens.expiry_date) : null,
        profileName: profile.name,
        profileEmail: profile.email,
        profilePicture: profile.picture,
      },
    });
    this.logger.log(`Google Calendar connected for user "${userId}"`);
  }

  private async exchangeCode(code: string) {
    const oauth = this.oauthClient();
    const { tokens } = await oauth.getToken(code);
    const accessToken = tokens.access_token;
    if (!accessToken) throw new Error('Google did not return an access token');
    oauth.setCredentials(tokens);
    const { data } = await google.oauth2({ version: 'v2', auth: oauth }).userinfo.get();
    if (!data.id || !data.email) throw new Error('Google did not return a user ID and email');
    return {
      tokens,
      accessToken,
      profile: {
        googleId: data.id,
        email: data.email,
        name: data.name ?? null,
        picture: data.picture ?? null,
      },
    };
  }

  async listEvents(userId: string, date?: string, maxResults = 10) {
    if (!this.configured) {
      return { error: 'Google Calendar is not configured on this server (GOOGLE_CLIENT_ID/SECRET missing in .env).' };
    }
    const stored = await this.prisma.googleToken.findUnique({ where: { userId } });
    if (!stored) {
      return { error: 'Google Calendar is not connected yet. Use Connect calendar in TaskPilot to connect it.' };
    }

    const oauth = this.oauthClient();
    oauth.setCredentials({
      access_token: stored.accessToken,
      refresh_token: stored.refreshToken || undefined,
      expiry_date: stored.expiryDate?.getTime(),
    });

    const calendar = google.calendar({ version: 'v3', auth: oauth });
    const primaryCalendar = await calendar.calendars.get({ calendarId: 'primary' });
    const timeZone = primaryCalendar.data.timeZone;
    if (!timeZone) throw new Error('Google Calendar did not return its time zone');

    const calendarDate = date ?? dateInTimeZone(new Date(), timeZone);
    const dayStart = zonedMidnight(calendarDate, timeZone);
    const dayEnd = zonedMidnight(addDays(calendarDate, 1), timeZone);
    const res = await calendar.events.list({
      calendarId: 'primary',
      timeMin: dayStart.toISOString(),
      timeMax: dayEnd.toISOString(),
      singleEvents: true,
      orderBy: 'startTime',
      maxResults,
    });

    const creds = oauth.credentials;
    if (creds.access_token && creds.access_token !== stored.accessToken) {
      await this.prisma.googleToken.update({
        where: { userId },
        data: {
          accessToken: creds.access_token,
          expiryDate: creds.expiry_date ? new Date(creds.expiry_date) : null,
        },
      });
    }

    return {
      date: calendarDate,
      events: (res.data.items ?? []).map((e) => ({
        summary: e.summary ?? '(no title)',
        start: e.start?.dateTime ?? e.start?.date,
        end: e.end?.dateTime ?? e.end?.date,
        location: e.location ?? undefined,
      })),
    };
  }
}

function dateInTimeZone(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  const day = parts.find((part) => part.type === 'day')?.value;
  if (!year || !month || !day) throw new Error(`Could not determine date in time zone "${timeZone}"`);
  return `${year}-${month}-${day}`;
}

function addDays(date: string, amount: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(value.getTime()) || value.toISOString().slice(0, 10) !== date) {
    throw new Error('Calendar date must use YYYY-MM-DD format');
  }
  value.setUTCDate(value.getUTCDate() + amount);
  return value.toISOString().slice(0, 10);
}

function zonedMidnight(date: string, timeZone: string): Date {
  const [year, month, day] = date.split('-').map(Number);
  if (!year || !month || !day || addDays(date, 0) !== date) {
    throw new Error('Calendar date must use YYYY-MM-DD format');
  }

  const targetLocalAsUtc = Date.UTC(year, month - 1, day);
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  let timestamp = targetLocalAsUtc;

  for (let attempt = 0; attempt < 4; attempt++) {
    const parts = formatter.formatToParts(new Date(timestamp));
    const part = (type: Intl.DateTimeFormatPartTypes) =>
      Number(parts.find((item) => item.type === type)?.value);
    const localAsUtc = Date.UTC(
      part('year'),
      part('month') - 1,
      part('day'),
      part('hour'),
      part('minute'),
      part('second'),
    );
    const correction = targetLocalAsUtc - localAsUtc;
    timestamp += correction;
    if (correction === 0) break;
  }

  return new Date(timestamp);
}
