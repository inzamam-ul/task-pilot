import {
  Controller,
  Get,
  Logger,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthService, SESSION_COOKIE_NAME, SESSION_TTL_MS } from './auth.service';
import { AuthenticatedRequest, GoogleSessionGuard } from './google-session.guard';
import {
  GoogleAccountMismatchError,
  GoogleCalendarService,
} from './google-calendar.service';

@Controller('auth/google')
export class GoogleCalendarController {
  private readonly logger = new Logger(GoogleCalendarController.name);

  constructor(
    private calendar: GoogleCalendarService,
    private auth: AuthService,
  ) {}

  @Get('login')
  login(@Res() res: Response) {
    if (!this.calendar.configured) {
      return res
        .status(501)
        .send('Google sign-in is not configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.');
    }
    return res.redirect(this.calendar.loginUrl());
  }

  @Get()
  @UseGuards(GoogleSessionGuard)
  connect(@Req() request: AuthenticatedRequest, @Res() res: Response) {
    if (!this.calendar.configured) {
      return res
        .status(501)
        .send(
          'Google OAuth is not configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env — see README → "A2: Google Calendar".',
        );
    }
    return res.redirect(this.calendar.calendarAuthUrl(request.authUser.id, request.authUser.googleId));
  }

  @Get('status')
  async status(@Req() request: Request) {
    const user = await this.auth.userFromCookie(request.headers.cookie);
    if (!user) {
      return {
        authenticated: false,
        configured: this.calendar.configured,
        connected: false,
        user: null,
      };
    }

    const calendar = await this.calendar.connectionStatus(user.id);
    return {
      authenticated: true,
      ...calendar,
      user: {
        name: user.name,
        email: user.email,
        picture: user.picture,
      },
    };
  }

  @Post('logout')
  async logout(@Req() request: Request, @Res() res: Response) {
    await this.auth.logout(request.headers.cookie);
    res.clearCookie(SESSION_COOKIE_NAME, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
    });
    return res.status(204).end();
  }

  @Get('callback')
  async callback(
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Query('error') oauthError: string | undefined,
    @Res() res: Response,
  ) {
    const flow = this.calendar.consumeOAuthState(state);
    if (!flow) return res.redirect('/?auth=invalid');

    const errorRedirect = flow.type === 'login' ? '/?auth=' : '/?calendar=';
    if (oauthError === 'access_denied') return res.redirect(`${errorRedirect}cancelled`);
    if (oauthError) {
      this.logger.warn(`Google OAuth returned error: ${oauthError}`);
      return res.redirect(`${errorRedirect}error`);
    }
    if (!code) return res.redirect(`${errorRedirect}error`);

    try {
      if (flow.type === 'login') {
        const user = await this.calendar.signIn(code);
        const token = await this.auth.createSession(user.id);
        res.cookie(SESSION_COOKIE_NAME, token, {
          httpOnly: true,
          sameSite: 'lax',
          secure: process.env.NODE_ENV === 'production',
          path: '/',
          maxAge: SESSION_TTL_MS,
        });
        return res.redirect('/?auth=connected');
      }

      await this.calendar.handleCallback(code, flow.userId, flow.googleId);
      return res.redirect('/?calendar=connected');
    } catch (err) {
      if (err instanceof GoogleAccountMismatchError) {
        return res.redirect('/?calendar=account_mismatch');
      }
      this.logger.error(
        'Google OAuth callback failed',
        err instanceof Error ? err.stack : String(err),
      );
      return res.redirect(`${errorRedirect}error`);
    }
  }
}
