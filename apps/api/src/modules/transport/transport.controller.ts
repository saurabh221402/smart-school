import { Controller, Delete, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { zBoarding, zFeeSlab, zLocations, zRoute, zStudentTransport, zTripStart, zVehicle } from '@smartschool/contracts';
import type { z } from 'zod';
import { RequirePermission } from '../../common/auth/access.decorators';
import { CurrentPrincipal } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { Id } from '../../common/validation/uuid.pipe';
import { ApiZodBody, ZBody } from '../../common/validation/zod';
import { TransportService } from './transport.service';

type B<T extends z.ZodType> = z.infer<T>;

@ApiTags('transport')
@Controller('transport')
export class TransportController {
  constructor(private readonly svc: TransportService) {}

  @Get('vehicles') @RequirePermission('transport.manage')
  vehicles(@CurrentPrincipal() p: Principal) { return this.svc.vehicles(p); }

  @Post('vehicles') @RequirePermission('transport.manage') @ApiZodBody(zVehicle)
  createVehicle(@CurrentPrincipal() p: Principal, @ZBody(zVehicle) b: B<typeof zVehicle>) { return this.svc.createVehicle(p, b); }

  @Put('vehicles/:id') @RequirePermission('transport.manage') @ApiZodBody(zVehicle)
  updateVehicle(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @ZBody(zVehicle) b: B<typeof zVehicle>) { return this.svc.updateVehicle(p, id, b); }

  @Delete('vehicles/:id') @RequirePermission('transport.manage') @HttpCode(200)
  archiveVehicle(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) { return this.svc.archiveVehicle(p, id); }

  @Get('routes') @RequirePermission('transport.manage')
  routes(@CurrentPrincipal() p: Principal) { return this.svc.routes(p); }

  @Post('routes') @RequirePermission('transport.manage') @ApiZodBody(zRoute)
  createRoute(@CurrentPrincipal() p: Principal, @ZBody(zRoute) b: B<typeof zRoute>) { return this.svc.createRoute(p, b); }

  @Put('routes/:id') @RequirePermission('transport.manage') @ApiZodBody(zRoute)
  updateRoute(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @ZBody(zRoute) b: B<typeof zRoute>) { return this.svc.updateRoute(p, id, b); }

  @Delete('routes/:id') @RequirePermission('transport.manage') @HttpCode(200)
  archiveRoute(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) { return this.svc.archiveRoute(p, id); }

  @Get('routes/:id/students') @RequirePermission('transport.manage')
  routeStudents(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) { return this.svc.routeStudents(p, id); }

  @Get('slabs') @RequirePermission('transport.manage')
  slabs(@CurrentPrincipal() p: Principal) { return this.svc.slabs(p); }

  @Post('slabs') @RequirePermission('transport.manage') @ApiZodBody(zFeeSlab)
  createSlab(@CurrentPrincipal() p: Principal, @ZBody(zFeeSlab) b: B<typeof zFeeSlab>) { return this.svc.createSlab(p, b); }

  @Put('students/:studentId') @RequirePermission('transport.manage') @ApiZodBody(zStudentTransport)
  map(@CurrentPrincipal() p: Principal, @Param('studentId', Id) id: string, @ZBody(zStudentTransport) b: B<typeof zStudentTransport>) { return this.svc.mapStudent(p, id, b); }

  @Delete('students/:studentId') @RequirePermission('transport.manage') @HttpCode(200)
  unmap(@CurrentPrincipal() p: Principal, @Param('studentId', Id) id: string) { return this.svc.unmapStudent(p, id); }

  @Get('students/:studentId') @RequirePermission('transport.track', 'S')
  forStudent(@CurrentPrincipal() p: Principal, @Param('studentId', Id) id: string) { return this.svc.forStudent(p, id); }

  @Get('live') @RequirePermission('transport.track', 'B')
  live(@CurrentPrincipal() p: Principal) { return this.svc.live(p); }

  @Get('today') @RequirePermission('transport.operate')
  today(@CurrentPrincipal() p: Principal) { return this.svc.today(p); }

  @Post('trips') @RequirePermission('transport.operate') @ApiZodBody(zTripStart)
  start(@CurrentPrincipal() p: Principal, @ZBody(zTripStart) b: B<typeof zTripStart>) { return this.svc.startTrip(p, b); }

  @Get('trips/:id') @RequirePermission('transport.operate')
  trip(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) { return this.svc.trip(p, id); }

  @Post('trips/:id/end') @RequirePermission('transport.operate') @HttpCode(200)
  end(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) { return this.svc.endTrip(p, id); }

  @Post('trips/:id/locations') @RequirePermission('transport.operate') @HttpCode(200) @ApiZodBody(zLocations)
  locations(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @ZBody(zLocations) b: B<typeof zLocations>) { return this.svc.addLocations(p, id, b); }

  @Post('trips/:id/boarding') @RequirePermission('transport.operate') @HttpCode(200) @ApiZodBody(zBoarding)
  board(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @ZBody(zBoarding) b: B<typeof zBoarding>) { return this.svc.board(p, id, b); }
}
