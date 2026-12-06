import { Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';

export const SESSION_COOKIE_NAME = 'taskpilot_session';
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const DEMO_GOOGLE_ID = 'taskpilot-demo-account';

export interface DemoCredentials {
  email: string;
  password: string;
}

@Injectable()
export class AuthService {
  constructor(private prisma: PrismaService) {}

  get demoEnabled(): boolean {
    return process.env.NODE_ENV !== 'production' && process.env.DEMO_LOGIN_ENABLED !== 'false';
  }

  get demoCredentials(): DemoCredentials | null {
    if (!this.demoEnabled) return null;
    return {
      email: process.env.DEMO_ACCOUNT_EMAIL || 'demo@taskpilot.local',
      password: process.env.DEMO_ACCOUNT_PASSWORD || 'taskpilot-demo',
    };
  }

  async signInDemo(email: string, password: string): Promise<string> {
    const credentials = this.demoCredentials;
    if (!credentials) throw new NotFoundException('Demo sign-in is disabled.');
    if (email !== credentials.email || password !== credentials.password) {
      throw new UnauthorizedException('The demo account email or password is incorrect.');
    }

    const user = await this.prisma.user.upsert({
      where: { googleId: DEMO_GOOGLE_ID },
      create: {
        googleId: DEMO_GOOGLE_ID,
        email: credentials.email,
        name: 'TaskPilot Demo',
      },
      update: {
        email: credentials.email,
        name: 'TaskPilot Demo',
      },
    });

    return this.createSession(user.id);
  }

  async createSession(userId: string): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    const tokenHash = this.hashToken(token);
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

    await this.prisma.authSession.deleteMany({
      where: { expiresAt: { lte: new Date() } },
    });
    await this.prisma.authSession.create({
      data: { userId, tokenHash, expiresAt },
    });

    return token;
  }

  async userFromCookie(cookieHeader?: string) {
    const token = this.tokenFromCookie(cookieHeader);
    if (!token) return null;

    const tokenHash = this.hashToken(token);
    const session = await this.prisma.authSession.findUnique({
      where: { tokenHash },
      include: { user: true },
    });
    if (!session) return null;
    if (session.expiresAt <= new Date()) {
      await this.prisma.authSession.delete({ where: { tokenHash } });
      return null;
    }

    return session.user;
  }

  async logout(cookieHeader?: string): Promise<void> {
    const token = this.tokenFromCookie(cookieHeader);
    if (!token) return;

    await this.prisma.authSession.deleteMany({
      where: { tokenHash: this.hashToken(token) },
    });
  }

  private tokenFromCookie(cookieHeader?: string): string | undefined {
    const prefix = `${SESSION_COOKIE_NAME}=`;
    const cookie = cookieHeader?.split(';').map((part) => part.trim()).find((part) => part.startsWith(prefix));
    return cookie?.slice(prefix.length) || undefined;
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }
}
