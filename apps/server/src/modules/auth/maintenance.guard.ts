import { CanActivate, ExecutionContext, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { SettingsService } from '../../common/settings.service';
import type { AuthenticatedRequest } from './decorators';

const ALWAYS_ALLOWED = [/^\/api\/v1\/health/, /^\/api\/v1\/auth\//, /^\/api\/v1\/system\//, /^\/api\/v1\/account$/];

/** While maintenance mode is on, only super administrators can use the API. */
@Injectable()
export class MaintenanceGuard implements CanActivate {
  constructor(private readonly settings: SettingsService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (ALWAYS_ALLOWED.some((p) => p.test(req.path))) return true;
    const maintenance = await this.settings.maintenance();
    if (!maintenance.enabled) return true;
    const superAdmin = req.principal?.kind === 'user' && req.principal.platformRole === 'SUPER_ADMIN';
    if (superAdmin && (maintenance.allowAdmins || req.path.startsWith('/api/v1/admin/'))) return true;
    throw new ServiceUnavailableException({ message: maintenance.message || 'The platform is under maintenance', details: { maintenance: true } });
  }
}
