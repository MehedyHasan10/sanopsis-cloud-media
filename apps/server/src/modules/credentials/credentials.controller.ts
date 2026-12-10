import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Length, Max, Min, ValidateIf } from 'class-validator';
import { API_KEY_SCOPES } from '@cloudmedia/shared';
import { PageQuery } from '../../common/pagination';
import { CurrentPrincipal, UserOnly } from '../auth/decorators';
import type { Principal } from '../auth/principal';
import { AccessService } from '../access/access.service';
import { CredentialsService } from './credentials.service';

class ApiKeyFieldsDto {
  @ApiPropertyOptional({ example: 'Production backend' })
  @IsOptional()
  @IsString()
  @Length(1, 80)
  name?: string;

  @ApiPropertyOptional({ enum: API_KEY_SCOPES, isArray: true })
  @IsOptional()
  @IsArray()
  @IsIn(API_KEY_SCOPES, { each: true })
  scopes?: string[];

  @ApiPropertyOptional({ example: ['203.0.113.10', '10.0.0.0/8'], description: 'Empty = any address' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  allowedIps?: string[];

  @ApiPropertyOptional({ nullable: true, example: 600 })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsInt()
  @Min(1)
  @Max(100_000)
  rateLimitPerMinute?: number | null;

  @ApiPropertyOptional({ nullable: true, example: '2027-12-31T00:00:00Z' })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsISO8601()
  expiresAt?: string | null;
}

class CreateApiKeyDto extends ApiKeyFieldsDto {
  @ApiProperty()
  @IsUUID()
  projectId!: string;
}

class RotateDto {
  @ApiPropertyOptional({ example: 24, description: 'Hours the previous secret stays valid (0-168)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(168)
  graceHours?: number;
}

class LogsQuery extends PageQuery {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  projectId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  apiKeyId?: string;

  @ApiPropertyOptional({ enum: ['success', 'error'] })
  @IsOptional()
  @IsIn(['success', 'error'])
  status?: 'success' | 'error';
}

@ApiTags('API Keys')
@ApiBearerAuth()
@UserOnly()
@Controller('keys')
export class CredentialsController {
  constructor(
    private readonly credentials: CredentialsService,
    private readonly access: AccessService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List API keys of a project (secrets are never returned)' })
  list(@CurrentPrincipal() principal: Principal, @Query('projectId') projectId: string, @Headers('x-project-id') header?: string) {
    return this.credentials.list(principal, this.access.resolveProjectId(principal, projectId || header));
  }

  @Post()
  @ApiOperation({ summary: 'Generate an API key and secret', description: 'The `apiSecret` is shown only in this response. Store it in your server-side secret manager.' })
  create(@CurrentPrincipal() principal: Principal, @Body() body: CreateApiKeyDto) {
    const { projectId, ...input } = body;
    return this.credentials.create(principal, projectId, input);
  }

  @Get('logs')
  @ApiOperation({ summary: 'API request log for a project' })
  logs(@CurrentPrincipal() principal: Principal, @Query() query: LogsQuery, @Headers('x-project-id') header?: string) {
    return this.credentials.logs(principal, this.access.resolveProjectId(principal, query.projectId || header), query);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update name, scopes, IP restrictions, rate limit or expiry' })
  update(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() body: ApiKeyFieldsDto) {
    return this.credentials.update(principal, id, body);
  }

  @Post(':id/rotate')
  @HttpCode(200)
  @ApiOperation({ summary: 'Rotate the secret; the old secret remains valid for the grace period' })
  rotate(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() body: RotateDto) {
    return this.credentials.rotate(principal, id, body.graceHours ?? 24);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Revoke an API key immediately' })
  async revoke(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string) {
    await this.credentials.revoke(principal, id);
  }
}
