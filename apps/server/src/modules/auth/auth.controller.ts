import { Body, Controller, ForbiddenException, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import { ApiCookieAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import type { AuthTokens, LoginResponse } from '@cloudmedia/shared';
import { APP_CONFIG, AppConfig } from '../../config/config';
import { AuthService, ClientInfo, IssuedSession } from './auth.service';
import { AuthTokensResponse, EmailDto, LoginDto, MfaVerifyDto, RegisterDto, ResetPasswordDto, TokenDto } from './auth.dto';
import { Public } from './decorators';

export const REFRESH_COOKIE = 'cm_refresh';
export const DEVICE_COOKIE = 'cm_device';
const COOKIE_PATH = '/api/v1/auth';

export function clientInfo(req: Request): ClientInfo {
  return { ip: req.ip, userAgent: req.header('user-agent') ?? undefined, deviceId: req.cookies?.[DEVICE_COOKIE] };
}

@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
  private readonly secureCookies: boolean;

  constructor(
    private readonly auth: AuthService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    this.secureCookies = config.API_URL.startsWith('https://');
  }

  private setSessionCookies(res: Response, session: IssuedSession): AuthTokens {
    const base = { httpOnly: true, secure: this.secureCookies, sameSite: 'strict' as const, path: COOKIE_PATH };
    res.cookie(REFRESH_COOKIE, session.refreshToken, { ...base, expires: session.refreshExpiresAt });
    res.cookie(DEVICE_COOKIE, session.deviceId, { ...base, maxAge: 400 * 86_400_000 });
    return { accessToken: session.accessToken, expiresIn: session.expiresIn, user: session.user };
  }

  /** Cookie-authenticated endpoints must come from an allowed browser origin (CSRF defence). */
  private assertOrigin(req: Request): void {
    const origin = req.header('origin');
    if (!origin || !this.config.corsOrigins.includes(origin.replace(/\/+$/, ''))) throw new ForbiddenException('Origin not allowed');
  }

  @Public()
  @Post('register')
  @ApiOperation({ summary: 'Create an account', description: 'Creates a user and a personal organization. When email verification is required, no session is issued until the address is verified.' })
  async register(@Body() body: RegisterDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.register(body, clientInfo(req));
    if (result.session) return { ...this.setSessionCookies(res, result.session), requiresEmailVerification: false };
    return { user: result.user, requiresEmailVerification: true };
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  @ApiOperation({ summary: 'Sign in', description: 'Returns an access token and sets an HttpOnly refresh cookie, or returns `{ mfaRequired, mfaToken }` when two-factor authentication is enabled.' })
  @ApiOkResponse({ type: AuthTokensResponse })
  async login(@Body() body: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<LoginResponse> {
    const result = await this.auth.login(body, clientInfo(req));
    return 'mfaRequired' in result ? result : this.setSessionCookies(res, result);
  }

  @Public()
  @Post('2fa/verify')
  @HttpCode(200)
  @ApiOperation({ summary: 'Complete a two-factor sign-in with a TOTP code or a recovery code' })
  @ApiOkResponse({ type: AuthTokensResponse })
  async verifyMfa(@Body() body: MfaVerifyDto, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<AuthTokens> {
    return this.setSessionCookies(res, await this.auth.verifyMfa(body, clientInfo(req)));
  }

  @Public()
  @Post('refresh')
  @HttpCode(200)
  @ApiCookieAuth(REFRESH_COOKIE)
  @ApiOperation({ summary: 'Rotate the refresh cookie and obtain a new access token', description: 'Browser-only: requires the refresh cookie and an allowed Origin header.' })
  @ApiOkResponse({ type: AuthTokensResponse })
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<AuthTokens> {
    this.assertOrigin(req);
    try {
      return this.setSessionCookies(res, await this.auth.refresh(req.cookies?.[REFRESH_COOKIE], clientInfo(req)));
    } catch (err) {
      res.clearCookie(REFRESH_COOKIE, { path: COOKIE_PATH });
      throw err;
    }
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  @ApiOperation({ summary: 'Sign out and revoke the current session' })
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    this.assertOrigin(req);
    await this.auth.logout(req.cookies?.[REFRESH_COOKIE]);
    res.clearCookie(REFRESH_COOKIE, { path: COOKIE_PATH });
  }

  @Public()
  @Post('verify-email')
  @HttpCode(200)
  @ApiOperation({ summary: 'Verify an email address with the emailed token' })
  verifyEmail(@Body() body: TokenDto) {
    return this.auth.verifyEmail(body.token);
  }

  @Public()
  @Post('verify-email/resend')
  @HttpCode(202)
  @ApiOperation({ summary: 'Resend the verification email (always returns 202)' })
  async resend(@Body() body: EmailDto, @Req() req: Request) {
    await this.auth.resendVerification(body.email, clientInfo(req));
    return { accepted: true };
  }

  @Public()
  @Post('forgot-password')
  @HttpCode(202)
  @ApiOperation({ summary: 'Email a password reset link (always returns 202 to prevent account enumeration)' })
  async forgot(@Body() body: EmailDto, @Req() req: Request) {
    await this.auth.forgotPassword(body.email, clientInfo(req));
    return { accepted: true };
  }

  @Public()
  @Post('reset-password')
  @HttpCode(200)
  @ApiOperation({ summary: 'Set a new password with a reset token; signs out every session' })
  async reset(@Body() body: ResetPasswordDto) {
    await this.auth.resetPassword(body.token, body.password);
    return { reset: true };
  }
}
