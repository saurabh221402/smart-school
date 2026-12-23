import { Controller, Delete, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { zBook, zCopies, zFineDecision, zIssue, zReturn } from '@smartschool/contracts';
import type { z } from 'zod';
import { RequirePermission } from '../../common/auth/access.decorators';
import { CurrentPrincipal } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { Id } from '../../common/validation/uuid.pipe';
import { ApiZodBody, ZBody } from '../../common/validation/zod';
import { LibraryService } from './library.service';

type B<T extends z.ZodType> = z.infer<T>;
const text = (v: unknown, max = 80) => (typeof v === 'string' ? v.slice(0, max) : undefined);

@ApiTags('library')
@Controller('library')
export class LibraryController {
  constructor(private readonly svc: LibraryService) {}

  @Get('summary') @RequirePermission('library.manage')
  summary(@CurrentPrincipal() p: Principal) { return this.svc.summary(p); }

  @Get('books') @RequirePermission('library.manage')
  books(@CurrentPrincipal() p: Principal, @Query('q') q?: string) { return this.svc.books(p, text(q)); }

  @Get('isbn/:isbn') @RequirePermission('library.manage')
  lookup(@Param('isbn') isbn: string) { return this.svc.lookup(String(isbn).slice(0, 20)); }

  @Post('books') @RequirePermission('library.manage') @ApiZodBody(zBook)
  create(@CurrentPrincipal() p: Principal, @ZBody(zBook) b: B<typeof zBook>) { return this.svc.createBook(p, b); }

  @Post('books/:id/copies') @RequirePermission('library.manage') @ApiZodBody(zCopies)
  addCopies(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @ZBody(zCopies) b: B<typeof zCopies>) { return this.svc.addCopies(p, id, b.copies); }

  @Delete('copies/:id') @RequirePermission('library.manage') @HttpCode(200)
  withdraw(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) { return this.svc.withdrawCopy(p, id); }

  /** Query, not path: admission numbers contain slashes (MAIN/2026/0001). */
  @Get('borrower') @RequirePermission('library.manage')
  borrower(@CurrentPrincipal() p: Principal, @Query('code') code?: string) { return this.svc.borrowerCard(p, text(code, 40) ?? ''); }

  @Post('issue') @RequirePermission('library.manage') @ApiZodBody(zIssue)
  issue(@CurrentPrincipal() p: Principal, @ZBody(zIssue) b: B<typeof zIssue>) { return this.svc.issue(p, b.borrower, b.accessionNo); }

  @Post('return') @RequirePermission('library.manage') @HttpCode(200) @ApiZodBody(zReturn)
  ret(@CurrentPrincipal() p: Principal, @ZBody(zReturn) b: B<typeof zReturn>) { return this.svc.return(p, b.accessionNo, b.lost); }

  @Get('loans') @RequirePermission('library.manage')
  loans(@CurrentPrincipal() p: Principal, @Query('status') status?: string) { return this.svc.loans(p, status === 'overdue' || status === 'returned' ? status : 'open'); }

  @Post('loans/:id/fine') @RequirePermission('library.manage') @HttpCode(200) @ApiZodBody(zFineDecision)
  fine(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @ZBody(zFineDecision) b: B<typeof zFineDecision>) { return this.svc.decideFine(p, id, b.waive, b.reason); }

  @Get('students/:studentId') @RequirePermission('library.view', 'S')
  forStudent(@CurrentPrincipal() p: Principal, @Param('studentId', Id) id: string) { return this.svc.forStudent(p, id); }
}
