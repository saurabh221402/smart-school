import { Module } from '@nestjs/common';
import { PeopleModule } from '../people/people.module';
import { PlatformController } from './platform.controller';

@Module({ imports: [PeopleModule], controllers: [PlatformController] })
export class PlatformModule {}
