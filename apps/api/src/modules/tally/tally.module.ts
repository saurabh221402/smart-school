import { Module } from '@nestjs/common';
import { SettingsModule } from '../settings/settings.module';
import { TallyController } from './tally.controller';
import { TallyService } from './tally.service';

@Module({ imports: [SettingsModule], controllers: [TallyController], providers: [TallyService] })
export class TallyModule {}
