import { createParamDecorator, ExecutionContext, SetMetadata, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import type { Principal, UserPrincipal } from './principal';

export const PUBLIC_ROUTE = 'cm:public';
export const AUTH_MODES = 'cm:auth-modes';
export const SUPER_ADMIN_ONLY = 'cm:super-admin';

export type AuthMode = 'user' | 'apiKey' | 'uploadToken';

/** No authentication required. */
export const Public = () => SetMetadata(PUBLIC_ROUTE, true);

/** Restricts which credential types may call the route (default: user + apiKey). */
export const AuthModes = (...modes: AuthMode[]) => SetMetadata(AUTH_MODES, modes);

/** Dashboard-only routes (account, organization and credential management). */
export const UserOnly = () => AuthModes('user');

/** Platform super administrators only. */
export const SuperAdminOnly = () => SetMetadata(SUPER_ADMIN_ONLY, true);

export type AuthenticatedRequest = Request & { principal?: Principal };

export const CurrentPrincipal = createParamDecorator((_data: unknown, ctx: ExecutionContext): Principal => {
  const principal = ctx.switchToHttp().getRequest<AuthenticatedRequest>().principal;
  if (!principal) throw new UnauthorizedException('Authentication required');
  return principal;
});

export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext): UserPrincipal => {
  const principal = ctx.switchToHttp().getRequest<AuthenticatedRequest>().principal;
  if (principal?.kind !== 'user') throw new UnauthorizedException('A user session is required');
  return principal;
});
