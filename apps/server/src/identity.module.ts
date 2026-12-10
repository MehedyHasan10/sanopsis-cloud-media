import { Global, Module } from '@nestjs/common';
import { AccessService } from './modules/access/access.service';
import { AuthService } from './modules/auth/auth.service';
import { TokenService } from './modules/auth/token.service';
import { ApiKeyAuthService } from './modules/credentials/api-key-auth.service';
import { CredentialsService } from './modules/credentials/credentials.service';
import { MailService } from './modules/notifications/mail.service';
import { OrganizationsService } from './modules/organizations/organizations.service';
import { ProjectsService } from './modules/projects/projects.service';
import { AccountService } from './modules/users/account.service';

/** Identity, tenancy and access control services (used by api and, partly, by delivery/worker). */
@Global()
@Module({
  providers: [AccessService, TokenService, AuthService, ApiKeyAuthService, CredentialsService, MailService, OrganizationsService, ProjectsService, AccountService],
  exports: [AccessService, TokenService, AuthService, ApiKeyAuthService, CredentialsService, MailService, OrganizationsService, ProjectsService, AccountService],
})
export class IdentityModule {}
