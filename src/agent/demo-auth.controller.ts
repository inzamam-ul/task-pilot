import { Body, Controller, Get, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { AuthService, SESSION_COOKIE_NAME, SESSION_TTL_MS } from './auth.service';

@Controller('auth/demo')
export class DemoAuthController {
  constructor(private auth: AuthService) {}

  @Get()
  config() {
    const credentials = this.auth.demoCredentials;
    return credentials ? { enabled: true, ...credentials } : { enabled: false };
  }

  @Post()
  async signIn(
    @Body('email') email: string | undefined,
    @Body('password') password: string | undefined,
    @Res() res: Response,
  ) {
    const token = await this.auth.signInDemo(email ?? '', password ?? '');
    res.cookie(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: SESSION_TTL_MS,
    });
    return res.status(204).end();
  }
}
