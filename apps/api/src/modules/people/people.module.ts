import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DocumentsService } from './documents.service';
import { FilesController } from './files.controller';
import { IdentityService } from './identity.service';
import { StudentLoginService } from './student-login.service';
import { InvitationsController } from './invitations.controller';
import { StaffController, StudentsController } from './people.controller';
import { SearchController } from './search.controller';
import { StaffService } from './staff.service';
import { StudentsService } from './students.service';
import { UdiseService } from './udise.service';

@Module({
  imports: [AuthModule],
  controllers: [StudentsController, StaffController, SearchController, InvitationsController, FilesController],
  providers: [IdentityService, StudentsService, UdiseService, StaffService, DocumentsService, StudentLoginService],
  exports: [IdentityService, StudentsService, StaffService],
})
export class PeopleModule {}
