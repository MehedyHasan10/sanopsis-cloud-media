import { Module } from '@nestjs/common';
import { CoreModule } from './core.module';
import { IdentityModule } from './identity.module';
import { AssetsDomainModule } from './assets-domain.module';
import { DerivativeService } from './modules/delivery/derivative.service';
import { DerivedAssets } from './worker/derived-assets';
import { ScanProcessor } from './worker/processors/scan.processor';
import { MediaProcessor } from './worker/processors/media.processor';
import { NotifyProcessor } from './worker/processors/notify.processor';
import { MaintenanceProcessor } from './worker/processors/maintenance.processor';
import { AiProcessor } from './worker/processors/ai.processor';
import { BackupProcessor } from './worker/processors/backup.processor';
import { WorkerService } from './worker/worker.service';

/** Background job workers (BullMQ consumers). */
@Module({
  imports: [CoreModule, IdentityModule, AssetsDomainModule],
  providers: [DerivativeService, DerivedAssets, ScanProcessor, MediaProcessor, NotifyProcessor, MaintenanceProcessor, AiProcessor, BackupProcessor, WorkerService],
})
export class WorkerModule {}
