import { Module } from '@nestjs/common';
import { CoreModule } from './core.module';
import { DeliveryService } from './modules/delivery/delivery.service';
import { DerivativeService } from './modules/delivery/derivative.service';
import { SigningService } from './modules/delivery/signing.service';
import { MediaGrpcController } from './modules/delivery/media-grpc.controller';

/** The public media origin process + internal MediaProcessing gRPC server. */
@Module({
  imports: [CoreModule],
  controllers: [MediaGrpcController],
  providers: [DeliveryService, DerivativeService, SigningService],
})
export class DeliveryModule {}
