import { Module } from '@nestjs/common';
import { ExamsController, ResultsController } from './exams.controller';
import { ExamsService } from './exams.service';
import { ResultsService } from './results.service';

@Module({ controllers: [ExamsController, ResultsController], providers: [ExamsService, ResultsService], exports: [ResultsService] })
export class ExamsModule {}
