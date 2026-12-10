import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { currentContext } from '../../common/request-context';
import { ApiKeyAuthService, parseApiKeyHeader } from '../credentials/api-key-auth.service';
import { AuthService } from './auth.service';
import { AUTH_MODES, AuthenticatedRequest, AuthMode, PUBLIC_ROUTE, SUPER_ADMIN_ONLY } from './decorators';
import type { Principal } from './principal';
import { TokenService } from './token.service';

const DEFAULT_MODES: AuthMode[] = ['user', 'apiKey'];

/**
 * Global guard. Resolves the caller from (in order) a dashboard access token, project API
 * credentials, or a signed upload token, then enforces the route's allowed credential types.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
    private readonly auth: AuthService,
    private readonly apiKeys: ApiKeyAuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const targets = [context.getHandler(), context.getClass()];
    const isPublic = this.reflector.getAllAndOverride<boolean>(PUBLIC_ROUTE, targets) ?? false;
    const modes = this.reflector.getAllAndOverride<AuthMode[]>(AUTH_MODES, targets) ?? DEFAULT_MODES;
    const superAdminOnly = this.reflector.getAllAndOverride<boolean>(SUPER_ADMIN_ONLY, targets) ?? false;

    let principal: Principal | undefined;
    try {
      principal = await this.resolve(req, modes);
    } catch (err) {
      if (!isPublic) throw err;
    }
    if (!principal) {
      if (isPublic) return true;
      throw new UnauthorizedException('Authentication required');
    }
    if (!isPublic && !modes.includes(principal.kind)) {
      throw new ForbiddenException(principal.kind === 'apiKey' ? 'This endpoint requires a dashboard session, not API credentials' : 'These credentials cannot call this endpoint');
    }
    if (superAdminOnly && !(principal.kind === 'user' && principal.platformRole === 'SUPER_ADMIN')) {
      throw new ForbiddenException('Super administrator access required');
    }
    req.principal = principal;
    const ctx = currentContext();
    if (ctx) ctx.principal = principal;
    return true;
  }

  private async resolve(req: AuthenticatedRequest, modes: AuthMode[]): Promise<Principal | undefined> {
    const header = req.headers.authorization;
    if (header) {
      const credentials = parseApiKeyHeader(header);
      if (credentials) {
        return this.apiKeys.authenticate(credentials.apiKey, credentials.secret, req.ip, (identity) => {
          (req as AuthenticatedRequest & { apiKeyAttempt?: typeof identity }).apiKeyAttempt = identity;
        });
      }
      const [scheme, token] = header.split(' ', 2);
      if (scheme?.toLowerCase() !== 'bearer' || !token) throw new UnauthorizedException('Unsupported authorization scheme');
      const claims = this.tokens.verifyAccess(token);
      if (!(await this.auth.isSessionActive(claims.sid, claims.sub))) throw new UnauthorizedException('Session expired');
      return { kind: 'user', userId: claims.sub, email: claims.email, sessionId: claims.sid, platformRole: claims.role, mfaVerified: claims.mfa };
    }
    const uploadToken = req.headers['x-upload-token'];
    if (typeof uploadToken === 'string' && modes.includes('uploadToken')) return this.tokens.verifyUpload(uploadToken);
    return undefined;
  }
}
