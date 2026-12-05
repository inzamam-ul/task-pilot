import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { AuthService } from './auth.service';

export interface AuthenticatedUser {
  id: string;
  googleId: string;
  email: string;
  name: string | null;
  picture: string | null;
}

export interface AuthenticatedRequest extends Request {
  authUser: AuthenticatedUser;
}

@Injectable()
export class GoogleSessionGuard implements CanActivate {
  constructor(private auth: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = await this.auth.userFromCookie(request.headers.cookie);
    if (!user) throw new UnauthorizedException('Sign in with Google to access this workspace.');
    request.authUser = user;
    return true;
  }
}
