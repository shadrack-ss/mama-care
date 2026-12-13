import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import type {
  AccessEmergencyRequest,
  BroadcastRequest,
  AccessGrantRequest,
  AccessRequestRequest,
  SendMessageRequest,
  RecordContactRequest,
  RecordDeliveryRequest,
  RecordObservationRequest,
  RegisterMotherRequest,
  UpdateMotherRequest,
} from '@mama-care/shared';
import { CurrentUser, type AuthUser } from '../auth/current-user';
import { ContractBody } from '../common/zod.pipe';
import { AccessService } from './access.service';
import { MessagingService } from './messaging.service';
import { FlagsService } from './flags.service';
import { MothersService } from './mothers.service';

type DuplicateCheckBody = { name: string; village: string; dateOfBirth?: string; estimatedAge?: number; phone?: string };

@Controller()
export class MothersController {
  constructor(
    private readonly mothers: MothersService,
    private readonly flags: FlagsService,
    private readonly access: AccessService,
    private readonly messaging: MessagingService,
  ) {}

  @Get('mothers')
  list(@CurrentUser() user: AuthUser) {
    return this.mothers.list(user);
  }

  /** Who a text to everyone at a facility would reach. */
  @Get('messages/audience')
  audience(@CurrentUser() user: AuthUser, @Query('facilityId', ParseUUIDPipe) facilityId: string) {
    return this.messaging.broadcastAudience(user, facilityId);
  }

  /** One text to every mother at the facility who agreed to texts. */
  @Post('messages/broadcast')
  @HttpCode(200)
  broadcast(@CurrentUser() user: AuthUser, @Body(new ContractBody('POST /messages/broadcast')) body: BroadcastRequest) {
    return this.messaging.broadcast(user, body);
  }

  /** The editable fields of one mother, for the edit form. */
  @Get('mothers/:id/profile')
  profile(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.mothers.profile(user, id);
  }

  /** Her own facility's nurses and doctors correct what is on her record. Audited by field name, never value. */
  @Put('mothers/:id')
  update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ContractBody('PUT /mothers/:id')) body: UpdateMotherRequest) {
    return this.mothers.update(user, id, body);
  }

  @Post('mothers')
  @HttpCode(200)
  register(@CurrentUser() user: AuthUser, @Body(new ContractBody('POST /mothers')) body: RegisterMotherRequest) {
    return this.mothers.register(user, body);
  }

  /** Possible existing records at the user's own facilities, before registering. Never merges. */
  @Post('mothers/duplicate-check')
  @HttpCode(200)
  duplicateCheck(@CurrentUser() user: AuthUser, @Body(new ContractBody('POST /mothers/duplicate-check')) body: DuplicateCheckBody) {
    return this.mothers.duplicateCheck(user, body);
  }

  /** Exact-ID search across facilities (v2.4). POST so the identifier stays out of URLs and logs. */
  @Post('mothers/lookup')
  @HttpCode(200)
  lookup(@CurrentUser() user: AuthUser, @Body(new ContractBody('POST /mothers/lookup')) body: { identifier: string }) {
    return this.mothers.lookup(user, body.identifier);
  }

  @Post('mothers/:id/visits')
  @HttpCode(200)
  visit(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ContractBody('POST /mothers/:id/visits')) body: RecordContactRequest,
  ) {
    return this.mothers.recordContact(user, id, body);
  }

  @Post('mothers/:id/observations')
  @HttpCode(200)
  observation(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ContractBody('POST /mothers/:id/observations')) body: RecordObservationRequest,
  ) {
    return this.mothers.recordObservation(user, id, body);
  }

  @Post('mothers/:id/delivery')
  @HttpCode(200)
  delivery(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ContractBody('POST /mothers/:id/delivery')) body: RecordDeliveryRequest,
  ) {
    return this.mothers.recordDelivery(user, id, body);
  }

  @Get('mothers/:id/timeline')
  timeline(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.mothers.timeline(user, id);
  }

  @Get('mothers/:id/messages')
  messages(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.mothers.messages(user, id);
  }

  @Get('home/summary')
  home(@CurrentUser() user: AuthUser) {
    return this.mothers.homeSummary(user);
  }

  @Get('flags/:id')
  flag(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.flags.get(user, id);
  }

  @Post('flags/:id/acknowledge')
  @HttpCode(200)
  acknowledgeFlag(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ContractBody('POST /flags/:id/acknowledge')) _body: Record<string, never>,
  ) {
    return this.flags.acknowledge(user, id);
  }

  // ---- Another facility reads her record, with her consent (or a next of kin's, or in an emergency) ----

  /** Step 1: a one-time code goes to the mother, or to a next of kin when she cannot answer. */
  @Post('mothers/:id/access/request')
  @HttpCode(200)
  accessRequest(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ContractBody('POST /mothers/:id/access/request')) body: AccessRequestRequest) {
    return this.access.request(user, id, body);
  }

  /** Step 2: the code, given to the clinician by whoever consented. */
  @Post('mothers/:id/access/grant')
  @HttpCode(200)
  accessGrant(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ContractBody('POST /mothers/:id/access/grant')) body: AccessGrantRequest) {
    return this.access.grant(user, id, body);
  }

  @Post('mothers/:id/access/emergency')
  @HttpCode(200)
  accessEmergency(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ContractBody('POST /mothers/:id/access/emergency')) body: AccessEmergencyRequest) {
    return this.access.emergency(user, id, body);
  }

  /** Her full record, read-only, while a grant lasts. Every read is audited. */
  @Get('mothers/:id/shared')
  shared(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.access.shared(user, id);
  }

  /** Records other facilities have shared with ours (and, for the in-charge, a way to review them). */
  @Get('records-access')
  recordsAccess(@CurrentUser() user: AuthUser) {
    return this.access.list(user);
  }

  /** Who can be texted about this mother, and whether they agreed to SMS. */
  @Get('mothers/:id/recipients')
  recipients(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.messaging.recipients(user, id);
  }

  /** A nurse or doctor texts the mother or a next of kin. Approved wordings; nothing clinical can be sent. */
  @Post('mothers/:id/messages')
  @HttpCode(200)
  sendMessage(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ContractBody('POST /mothers/:id/messages')) body: SendMessageRequest) {
    return this.messaging.send(user, id, body);
  }
}
