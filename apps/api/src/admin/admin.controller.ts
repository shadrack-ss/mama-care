import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { NotFoundException } from '@nestjs/common';
import { chainTypeWire, type ChainWire } from '@mama-care/shared';
import { CurrentUser, requireRole, type AuthUser } from '../auth/current-user';
import { ContractBody } from '../common/zod.pipe';
import { ChainsService } from '../referral/chains.service';
import { AdminService } from './admin.service';

type InviteBody = { name: string; phone: string; facilityId: string; role: 'NURSING' | 'CLINICAL' | 'ADMIN' };

function chainType(t: string): ChainWire['type'] {
  const r = chainTypeWire.safeParse(t);
  if (!r.success) throw new NotFoundException('Unknown chain type');
  return r.data;
}

/** Admin console (page 3). Every route requires ADMIN at the facility in scope. */
@Controller('admin')
export class AdminController {
  constructor(
    private readonly admin: AdminService,
    private readonly chains: ChainsService,
  ) {}

  @Get('dashboard')
  dashboard(@CurrentUser() user: AuthUser) {
    return this.admin.dashboard(user);
  }

  @Get('users')
  users(@CurrentUser() user: AuthUser) {
    return this.admin.users(user);
  }

  @Post('users')
  @HttpCode(200)
  invite(@CurrentUser() user: AuthUser, @Body(new ContractBody('POST /admin/users')) body: InviteBody) {
    return this.admin.invite(user, body);
  }

  @Post('users/:id/reset')
  @HttpCode(200)
  resetPassphrase(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ContractBody('POST /admin/users/:id/reset')) _body: Record<string, never>,
  ) {
    return this.admin.resetPassphrase(user, id);
  }

  @Get('chains/:facilityId/:type')
  getChain(@CurrentUser() user: AuthUser, @Param('facilityId', ParseUUIDPipe) facilityId: string, @Param('type') type: string) {
    requireRole(user, facilityId, ['ADMIN']);
    return this.chains.get(facilityId, chainType(type));
  }

  @Put('chains/:facilityId/:type')
  putChain(
    @CurrentUser() user: AuthUser,
    @Param('facilityId', ParseUUIDPipe) facilityId: string,
    @Param('type') type: string,
    @Body(new ContractBody('PUT /admin/chains/:facilityId/:type')) body: ChainWire,
  ) {
    return this.chains.put(user, facilityId, chainType(type), body);
  }

  @Get('audit')
  audit(@CurrentUser() user: AuthUser) {
    return this.admin.auditLog(user);
  }

  @Post('demo/reset')
  @HttpCode(200)
  reset(@CurrentUser() user: AuthUser) {
    return this.admin.reset(user);
  }
}
