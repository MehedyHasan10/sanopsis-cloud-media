import { Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBasicAuth, ApiBearerAuth, ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { PageQuery } from '../../common/pagination';
import { CurrentPrincipal } from '../auth/decorators';
import type { Principal } from '../auth/principal';
import { AccessService } from '../access/access.service';
import { JobsService } from './jobs.service';

const STATUSES = ['QUEUED', 'ACTIVE', 'COMPLETED', 'FAILED', 'CANCELLED'] as const;

class JobListQuery extends PageQuery {
  @ApiPropertyOptional() @IsOptional() @IsUUID() projectId?: string;
  @ApiPropertyOptional({ enum: STATUSES }) @IsOptional() @IsIn(STATUSES) status?: (typeof STATUSES)[number];
  @ApiPropertyOptional({ example: 'video.transcode' }) @IsOptional() @IsString() @MaxLength(64) type?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() assetId?: string;
}

@ApiTags('Jobs')
@ApiBearerAuth()
@ApiBasicAuth()
@Controller('jobs')
export class JobsController {
  constructor(
    private readonly jobs: JobsService,
    private readonly access: AccessService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List processing jobs of a project' })
  list(@CurrentPrincipal() principal: Principal, @Query() query: JobListQuery, @Headers('x-project-id') header?: string) {
    return this.jobs.list(principal, this.access.resolveProjectId(principal, query.projectId ?? header), query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Job status, progress and result' })
  get(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.jobs.get(principal, id);
  }

  @Post(':id/retry')
  @HttpCode(200)
  retry(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.jobs.retry(principal, id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @ApiOperation({ summary: 'Cancel a queued or running job (running ffmpeg/gs processes are killed)' })
  cancel(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.jobs.cancel(principal, id);
  }
}
