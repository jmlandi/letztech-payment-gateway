import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';
import { constantTimeCompare } from '../common/utils/constant-time-compare';

export const MIN_ADMIN_KEY_LENGTH = 32;

@Injectable()
export class AdminGuard implements CanActivate {
  private readonly adminKey: string;

  constructor(private readonly config: ConfigService) {
    this.adminKey = config.getOrThrow<string>('ADMIN_API_KEY');
    // A short key is guessable -- refuse to boot rather than run with one.
    if (this.adminKey.length < MIN_ADMIN_KEY_LENGTH) {
      throw new Error(`ADMIN_API_KEY must be at least ${MIN_ADMIN_KEY_LENGTH} characters (generate with: openssl rand -hex 32)`);
    }
  }

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    const auth = req.headers.authorization ?? '';
    const key = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    if (!constantTimeCompare(key, this.adminKey)) {
      throw new UnauthorizedException({ error: { code: 'unauthorized', message: 'Invalid admin key' } });
    }
    return true;
  }
}
