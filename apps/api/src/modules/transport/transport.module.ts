import { Module } from '@nestjs/common';
import { FeesModule } from '../fees/fees.module';
import { TransportController } from './transport.controller';
import { TransportService } from './transport.service';

@Module({ imports: [FeesModule], controllers: [TransportController], providers: [TransportService] })
export class TransportModule {}
