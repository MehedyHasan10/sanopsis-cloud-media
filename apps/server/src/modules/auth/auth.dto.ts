import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsOptional, IsString, Length, Matches, MaxLength } from 'class-validator';

export class RegisterDto {
  @ApiProperty({ example: 'ada@example.com' })
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiProperty({ example: 'correct-horse-battery-staple', minLength: 12, maxLength: 256 })
  @IsString()
  @Length(12, 256)
  password!: string;

  @ApiPropertyOptional({ example: 'Ada Lovelace' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;
}

export class LoginDto {
  @ApiProperty({ example: 'ada@example.com' })
  @IsString()
  @MaxLength(254)
  email!: string;

  @ApiProperty({ example: 'correct-horse-battery-staple' })
  @IsString()
  @MaxLength(256)
  password!: string;
}

export class MfaVerifyDto {
  @ApiProperty({ description: 'Token returned by /auth/login when mfaRequired is true' })
  @IsString()
  @MaxLength(2048)
  mfaToken!: string;

  @ApiPropertyOptional({ example: '123456', description: '6-digit authenticator code' })
  @IsOptional()
  @Matches(/^\d{6}$/)
  code?: string;

  @ApiPropertyOptional({ example: 'a1b2c-d3e4f', description: 'Single-use recovery code' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  recoveryCode?: string;
}

export class TokenDto {
  @ApiProperty({ description: 'Token from the emailed link' })
  @IsString()
  @Length(20, 200)
  token!: string;
}

export class EmailDto {
  @ApiProperty({ example: 'ada@example.com' })
  @IsString()
  @MaxLength(254)
  email!: string;
}

export class ResetPasswordDto extends TokenDto {
  @ApiProperty({ minLength: 12, maxLength: 256 })
  @IsString()
  @Length(12, 256)
  password!: string;
}

export class AuthTokensResponse {
  @ApiProperty({ description: 'Bearer access token (JWT), valid for expiresIn seconds' })
  accessToken!: string;

  @ApiProperty({ example: 900 })
  expiresIn!: number;

  @ApiProperty({ description: 'The signed-in user', type: Object })
  user!: Record<string, unknown>;
}
