import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsEmail, IsIn, IsOptional, IsString, Length, MaxLength, ValidateIf } from 'class-validator';
import { ORG_ROLES, OrgRole } from '@cloudmedia/shared';
import { CurrentUser, Public, UserOnly } from '../auth/decorators';
import type { UserPrincipal } from '../auth/principal';
import { OrganizationsService } from './organizations.service';
import { TokenDto } from '../auth/auth.dto';

class CreateOrganizationDto {
  @ApiProperty({ example: 'Acme Inc.' })
  @IsString()
  @Length(1, 120)
  name!: string;

  @ApiPropertyOptional({ example: 'acme' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  slug?: string;
}

class UpdateOrganizationDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Length(1, 120)
  name?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsEmail()
  billingEmail?: string | null;
}

class RoleDto {
  @ApiProperty({ enum: ORG_ROLES })
  @IsIn(ORG_ROLES)
  role!: OrgRole;
}

class InviteDto extends RoleDto {
  @ApiProperty({ example: 'teammate@example.com' })
  @IsEmail()
  email!: string;
}

@ApiTags('Organizations')
@ApiBearerAuth()
@UserOnly()
@Controller('organizations')
export class OrganizationsController {
  constructor(private readonly organizations: OrganizationsService) {}

  @Get()
  @ApiOperation({ summary: 'Organizations the current user belongs to' })
  list(@CurrentUser() user: UserPrincipal) {
    return this.organizations.list(user);
  }

  @Post()
  @ApiOperation({ summary: 'Create an organization (you become its owner)' })
  create(@CurrentUser() user: UserPrincipal, @Body() body: CreateOrganizationDto) {
    return this.organizations.create(user, body);
  }

  @Get(':id')
  get(@CurrentUser() user: UserPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    return this.organizations.get(user, id);
  }

  @Patch(':id')
  update(@CurrentUser() user: UserPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateOrganizationDto) {
    return this.organizations.update(user, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete an organization and all of its projects (owner only)' })
  async remove(@CurrentUser() user: UserPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    await this.organizations.remove(user, id);
  }

  @Get(':id/members')
  members(@CurrentUser() user: UserPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    return this.organizations.members(user, id);
  }

  @Patch(':id/members/:memberId')
  @ApiOperation({ summary: 'Change a member role' })
  updateMember(@CurrentUser() user: UserPrincipal, @Param('id', ParseUUIDPipe) id: string, @Param('memberId', ParseUUIDPipe) memberId: string, @Body() body: RoleDto) {
    return this.organizations.updateMember(user, id, memberId, body.role);
  }

  @Delete(':id/members/:memberId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Remove a member (or leave the organization)' })
  async removeMember(@CurrentUser() user: UserPrincipal, @Param('id', ParseUUIDPipe) id: string, @Param('memberId', ParseUUIDPipe) memberId: string) {
    await this.organizations.removeMember(user, id, memberId);
  }

  @Get(':id/invitations')
  invitations(@CurrentUser() user: UserPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    return this.organizations.invitations(user, id);
  }

  @Post(':id/invitations')
  @ApiOperation({ summary: 'Invite someone by email' })
  invite(@CurrentUser() user: UserPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() body: InviteDto) {
    return this.organizations.invite(user, id, body.email, body.role);
  }

  @Delete(':id/invitations/:invitationId')
  @HttpCode(204)
  async revokeInvitation(@CurrentUser() user: UserPrincipal, @Param('id', ParseUUIDPipe) id: string, @Param('invitationId', ParseUUIDPipe) invitationId: string) {
    await this.organizations.revokeInvitation(user, id, invitationId);
  }
}

@ApiTags('Organizations')
@Controller('invitations')
export class InvitationsController {
  constructor(private readonly organizations: OrganizationsService) {}

  @Public()
  @Post('preview')
  @HttpCode(200)
  @ApiOperation({ summary: 'Show who an invitation is for (no sign-in required)' })
  preview(@Body() body: TokenDto) {
    return this.organizations.previewInvitation(body.token);
  }

  @ApiBearerAuth()
  @UserOnly()
  @Post('accept')
  @HttpCode(200)
  @ApiOperation({ summary: 'Accept an invitation as the signed-in user' })
  accept(@CurrentUser() user: UserPrincipal, @Body() body: TokenDto) {
    return this.organizations.acceptInvitation(user, body.token);
  }
}
