import { Module } from '@nestjs/common';
import { PeopleModule } from '../people/people.module';
import { AdmissionsController } from './admissions.controller';
import { AdmissionsService } from './admissions.service';

@Module({ imports: [PeopleModule], controllers: [AdmissionsController], providers: [AdmissionsService], exports: [AdmissionsService] })
export class AdmissionsModule {}
