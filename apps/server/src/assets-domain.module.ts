import { Module } from '@nestjs/common';
import { AssetPresenter } from './modules/assets/asset-presenter';
import { AssetsService } from './modules/assets/assets.service';
import { SigningService } from './modules/delivery/signing.service';
import { FoldersService } from './modules/folders/folders.service';
import { UploadsService } from './modules/uploads/uploads.service';
import { WebhookEmitter } from './modules/webhooks/webhook-emitter';

/** Asset management domain services, shared by the api and worker processes. */
@Module({
  providers: [SigningService, AssetPresenter, FoldersService, UploadsService, AssetsService, WebhookEmitter],
  exports: [SigningService, AssetPresenter, FoldersService, UploadsService, AssetsService, WebhookEmitter],
})
export class AssetsDomainModule {}
