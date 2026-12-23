import { Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, StreamableFile } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { zPayAdjustment, zPayrollRun, zPayslipEdit, zSalaryStructure, zStaffSalary } from '@smartschool/contracts';
import type { z } from 'zod';
import { RequirePermission } from '../../common/auth/access.decorators';
import { CurrentPrincipal } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { Id } from '../../common/validation/uuid.pipe';
import { ApiZodBody, ZBody } from '../../common/validation/zod';
import { PayrollService } from './payroll.service';

type B<T extends z.ZodType> = z.infer<T>;

@ApiTags('payroll')
@Controller('payroll')
export class PayrollController {
  constructor(private readonly svc: PayrollService) {}

  @Get('structures') @RequirePermission('payroll.manage')
  structures(@CurrentPrincipal() p: Principal) { return this.svc.structures(p); }

  @Post('structures') @RequirePermission('payroll.manage') @ApiZodBody(zSalaryStructure)
  createStructure(@CurrentPrincipal() p: Principal, @ZBody(zSalaryStructure) b: B<typeof zSalaryStructure>) { return this.svc.createStructure(p, b); }

  @Put('structures/:id') @RequirePermission('payroll.manage') @ApiZodBody(zSalaryStructure)
  updateStructure(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @ZBody(zSalaryStructure) b: B<typeof zSalaryStructure>) { return this.svc.updateStructure(p, id, b); }

  @Get('staff') @RequirePermission('payroll.manage')
  staff(@CurrentPrincipal() p: Principal) { return this.svc.staff(p); }

  @Put('staff/:staffId') @RequirePermission('payroll.manage') @ApiZodBody(zStaffSalary)
  setSalary(@CurrentPrincipal() p: Principal, @Param('staffId', Id) id: string, @ZBody(zStaffSalary) b: B<typeof zStaffSalary>) { return this.svc.setSalary(p, id, b); }

  @Post('adjustments') @RequirePermission('payroll.manage') @ApiZodBody(zPayAdjustment)
  adjust(@CurrentPrincipal() p: Principal, @ZBody(zPayAdjustment) b: B<typeof zPayAdjustment>) { return this.svc.addAdjustment(p, b); }

  @Get('runs') @RequirePermission('payroll.manage')
  runs(@CurrentPrincipal() p: Principal) { return this.svc.runs(p); }

  @Post('runs') @RequirePermission('payroll.manage') @ApiZodBody(zPayrollRun)
  createRun(@CurrentPrincipal() p: Principal, @ZBody(zPayrollRun) b: B<typeof zPayrollRun>) { return this.svc.createRun(p, b.month); }

  @Get('runs/:id') @RequirePermission('payroll.manage')
  run(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) { return this.svc.run(p, id); }

  @Delete('runs/:id') @RequirePermission('payroll.manage') @HttpCode(200)
  deleteRun(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) { return this.svc.deleteRun(p, id); }

  @Post('runs/:id/recompute') @RequirePermission('payroll.manage') @HttpCode(200)
  recompute(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) { return this.svc.recompute(p, id); }

  @Patch('runs/:id/payslips/:payslipId') @RequirePermission('payroll.manage') @ApiZodBody(zPayslipEdit)
  edit(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @Param('payslipId', Id) pid: string, @ZBody(zPayslipEdit) b: B<typeof zPayslipEdit>) { return this.svc.editPayslip(p, id, pid, b); }

  @Post('runs/:id/lock') @RequirePermission('payroll.manage') @HttpCode(200)
  lock(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) { return this.svc.lock(p, id); }

  /** Generic NEFT bulk CSV; people without bank details are left out (see `bank-file/missing`). */
  @Get('runs/:id/bank-file') @RequirePermission('payroll.manage')
  async bankFile(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) {
    const { csv } = await this.svc.bankFile(p, id);
    return new StreamableFile(Buffer.from(csv, 'utf8'), { type: 'text/csv; charset=utf-8', disposition: `attachment; filename="salary-${id.slice(0, 8)}.csv"`, length: Buffer.byteLength(csv) });
  }

  @Get('runs/:id/bank-file/missing') @RequirePermission('payroll.manage')
  async bankMissing(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) { return { missing: (await this.svc.bankFile(p, id)).missing }; }

  @Get('payslips/mine') @RequirePermission('payslips.view', 'S')
  mine(@CurrentPrincipal() p: Principal) { return this.svc.myPayslips(p); }

  @Get('payslips/:id') @RequirePermission('payslips.view', 'S')
  payslip(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) { return this.svc.payslip(p, id); }
}
