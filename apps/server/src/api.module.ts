import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { CoreModule } from './core.module';
import { IdentityModule } from './identity.module';
import { AssetsDomainModule } from './assets-domain.module';
import { AllExceptionsFilter } from './common/errors';
import { AuthGuard } from './modules/auth/auth.guard';
import { MaintenanceGuard } from './modules/auth/maintenance.guard';
import { AuthController } from './modules/auth/auth.controller';
import { AccountController } from './modules/users/account.controller';
import { InvitationsController, OrganizationsController } from './modules/organizations/organizations.controller';
import { ProjectsController } from './modules/projects/projects.controller';
import { CredentialsController } from './modules/credentials/credentials.controller';
import { HealthController } from './modules/health/health.controller';
import { UploadsController } from './modules/uploads/uploads.controller';
import { AssetsController } from './modules/assets/assets.controller';
import { FoldersController } from './modules/folders/folders.controller';
import { AssetOperationsController } from './modules/assets/asset-operations.controller';
import { JobsController } from './modules/jobs/jobs.controller';
import { JobsService } from './modules/jobs/jobs.service';
import { PresetsController } from './modules/presets/presets.controller';
import { WebhooksController } from './modules/webhooks/webhooks.controller';
import { AnalyticsController } from './modules/analytics/analytics.controller';
import { AnalyticsService } from './modules/analytics/analytics.service';
import { SystemController } from './modules/system/system.controller';
import { SystemService } from './modules/system/system.service';
import { AdminController } from './modules/admin/admin.controller';
import { AdminService } from './modules/admin/admin.service';
import { MediaProcessingClient } from './modules/delivery/media-client';

/** The public REST API process (API gateway + domain modules). */
@Module({
  imports: [CoreModule, IdentityModule, AssetsDomainModule],
  controllers: [
    HealthController,
    AuthController,
    AccountController,
    OrganizationsController,
    InvitationsController,
    ProjectsController,
    CredentialsController,
    UploadsController,
    AssetsController,
    FoldersController,
    AssetOperationsController,
    JobsController,
    PresetsController,
    WebhooksController,
    AnalyticsController,
    SystemController,
    AdminController,
  ],
  providers: [
    MediaProcessingClient,
    JobsService,
    AnalyticsService,
    SystemService,
    AdminService,
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: MaintenanceGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class ApiModule {}
