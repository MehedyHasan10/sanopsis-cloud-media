import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString, Length, Matches, MaxLength, ValidateIf } from 'class-validator';
import { PageQuery } from '../../common/pagination';
import { CurrentUser, Public, UserOnly } from '../auth/decorators';
import type { UserPrincipal } from '../auth/principal';
import { AccountService } from './account.service';
import { TokenDto } from '../auth/auth.dto';

class UpdateProfileDto {
  @ApiPropertyOptional({ example: 'Ada Lovelace' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({ example: 'https://example.com/avatar.png', nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(2000)
  avatarUrl?: string | null;
}

class ChangePasswordDto {
  @ApiProperty()
  @IsString()
  @MaxLength(256)
  currentPassword!: string;

  @ApiProperty({ minLength: 12 })
  @IsString()
  @Length(12, 256)
  newPassword!: string;
}

class ChangeEmailDto {
  @ApiProperty({ example: 'new@example.com' })
  @IsString()
  @MaxLength(254)
  email!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(256)
  password!: string;
}

class TotpCodeDto {
  @ApiProperty({ example: '123456' })
  @Matches(/^\d{6}$/)
  code!: string;
}

class PasswordAndCodeDto extends TotpCodeDto {
  @ApiProperty()
  @IsString()
  @MaxLength(256)
  password!: string;
}

@ApiTags('Account')
@ApiBearerAuth()
@UserOnly()
@Controller('account')
export class AccountController {
  constructor(private readonly account: AccountService) {}

  @Get()
  @ApiOperation({ summary: 'Current user profile' })
  me(@CurrentUser() user: UserPrincipal) {
    return this.account.me(user);
  }

  @Patch()
  @ApiOperation({ summary: 'Update profile' })
  update(@CurrentUser() user: UserPrincipal, @Body() body: UpdateProfileDto) {
    return this.account.updateProfile(user, body);
  }

  @Post('password')
  @HttpCode(200)
  @ApiOperation({ summary: 'Change password (signs out other sessions)' })
  changePassword(@CurrentUser() user: UserPrincipal, @Body() body: ChangePasswordDto) {
    return this.account.changePassword(user, body.currentPassword, body.newPassword);
  }

  @Post('email')
  @HttpCode(202)
  @ApiOperation({ summary: 'Request an email change; a confirmation link is sent to the new address' })
  async changeEmail(@CurrentUser() user: UserPrincipal, @Body() body: ChangeEmailDto) {
    await this.account.requestEmailChange(user, body.email, body.password);
    return { accepted: true };
  }

  @Public()
  @Post('email/confirm')
  @HttpCode(200)
  @ApiOperation({ summary: 'Confirm an email change with the emailed token' })
  confirmEmail(@Body() body: TokenDto) {
    return this.account.confirmEmailChange(body.token);
  }

  @Get('sessions')
  @ApiOperation({ summary: 'Active sessions' })
  sessions(@CurrentUser() user: UserPrincipal) {
    return this.account.sessions(user);
  }

  @Delete('sessions/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Revoke one session' })
  async revokeSession(@CurrentUser() user: UserPrincipal, @Param('id') id: string) {
    await this.account.revokeSession(user, id);
  }

  @Delete('sessions')
  @ApiOperation({ summary: 'Revoke every session except the current one' })
  async revokeOthers(@CurrentUser() user: UserPrincipal) {
    return { revoked: await this.account.revokeOtherSessions(user) };
  }

  @Get('devices')
  @ApiOperation({ summary: 'Devices that have signed in to this account' })
  devices(@CurrentUser() user: UserPrincipal) {
    return this.account.devices(user);
  }

  @Delete('devices/:deviceId')
  @ApiOperation({ summary: 'Sign out a device (all of its sessions)' })
  async revokeDevice(@CurrentUser() user: UserPrincipal, @Param('deviceId') deviceId: string) {
    return { revoked: await this.account.revokeDevice(user, deviceId) };
  }

  @Get('login-history')
  @ApiOperation({ summary: 'Sign-in attempts for this account' })
  loginHistory(@CurrentUser() user: UserPrincipal, @Query() query: PageQuery) {
    return this.account.loginHistory(user, query.page, query.pageSize);
  }

  @Get('2fa')
  @ApiOperation({ summary: 'Two-factor status and remaining recovery codes' })
  async twoFactorStatus(@CurrentUser() user: UserPrincipal) {
    const me = await this.account.me(user);
    return { enabled: me.twoFactorEnabled, recoveryCodesRemaining: me.twoFactorEnabled ? await this.account.recoveryCodesRemaining(user) : 0 };
  }

  @Post('2fa/setup')
  @HttpCode(200)
  @ApiOperation({ summary: 'Begin TOTP setup: returns the secret, otpauth URL and QR code' })
  setup(@CurrentUser() user: UserPrincipal) {
    return this.account.setupTwoFactor(user);
  }

  @Post('2fa/enable')
  @HttpCode(200)
  @ApiOperation({ summary: 'Confirm setup with a code; returns one-time recovery codes' })
  enable(@CurrentUser() user: UserPrincipal, @Body() body: TotpCodeDto) {
    return this.account.enableTwoFactor(user, body.code);
  }

  @Post('2fa/disable')
  @HttpCode(204)
  @ApiOperation({ summary: 'Disable two-factor authentication' })
  async disable(@CurrentUser() user: UserPrincipal, @Body() body: PasswordAndCodeDto) {
    await this.account.disableTwoFactor(user, body.password, body.code);
  }

  @Post('2fa/recovery-codes')
  @HttpCode(200)
  @ApiOperation({ summary: 'Replace all recovery codes' })
  regenerate(@CurrentUser() user: UserPrincipal, @Body() body: PasswordAndCodeDto) {
    return this.account.regenerateRecoveryCodes(user, body.password, body.code);
  }
}
