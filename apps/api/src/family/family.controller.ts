import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import type { FamilyHelpRequest, FamilyReportRequest, FamilySharingWire } from '@mama-care/shared';
import { CurrentFamily, FamilyOnly, Public, type FamilyViewer } from '../auth/current-user';
import { ContractBody } from '../common/zod.pipe';
import { AccessService } from '../mothers/access.service';
import { FamilyService } from './family.service';

/**
 * The mother and her next of kin (contract section 8). Sign-in is public; everything else needs a
 * family token, which staff routes refuse and which these routes require.
 */
@Controller('family')
export class FamilyController {
  constructor(
    private readonly family: FamilyService,
    private readonly access: AccessService,
  ) {}

  @Public()
  @Post('request-code')
  @HttpCode(200)
  requestCode(@Body(new ContractBody('POST /family/request-code')) body: { phone: string }) {
    return this.family.requestCode(body.phone);
  }

  @Public()
  @Get('demo-accounts')
  demoAccounts() {
    return this.family.demoAccounts();
  }

  @Public()
  @Post('verify')
  @HttpCode(200)
  verify(@Body(new ContractBody('POST /family/verify')) body: { phone: string; code: string }) {
    return this.family.verify(body.phone, body.code);
  }

  @FamilyOnly()
  @Get('me')
  me(@CurrentFamily() viewer: FamilyViewer) {
    return this.family.me(viewer);
  }

  @FamilyOnly()
  @Put('sharing')
  sharing(@CurrentFamily() viewer: FamilyViewer, @Body(new ContractBody('PUT /family/sharing')) body: FamilySharingWire) {
    return this.family.setSharing(viewer, body);
  }

  @FamilyOnly()
  @Post('reports')
  @HttpCode(200)
  report(@CurrentFamily() viewer: FamilyViewer, @Body(new ContractBody('POST /family/reports')) body: FamilyReportRequest) {
    return this.family.report(viewer, body);
  }

  @FamilyOnly()
  @Post('help')
  @HttpCode(200)
  help(@CurrentFamily() viewer: FamilyViewer, @Body(new ContractBody('POST /family/help')) body: FamilyHelpRequest) {
    return this.family.help(viewer, body);
  }

  /** Who can read the mother's record at other facilities. Mother only. */
  @FamilyOnly()
  @Get('access')
  accessList(@CurrentFamily() viewer: FamilyViewer) {
    return this.access.familyList(viewer);
  }

  /** She ends a facility's access. */
  @FamilyOnly()
  @Post('access/:id/revoke')
  @HttpCode(200)
  accessRevoke(@CurrentFamily() viewer: FamilyViewer, @Param('id', ParseUUIDPipe) id: string, @Body(new ContractBody('POST /family/access/:id/revoke')) _body: Record<string, never>) {
    return this.access.familyRevoke(viewer, id);
  }
}
