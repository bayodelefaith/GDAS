import { Body, Controller, Get, Param, Patch, Post, Query, Req } from '@nestjs/common';
import {
  Action,
  Subject,
  approveCreditSchema,
  changeCreditLimitSchema,
  createCustomerSchema,
  customerListQuerySchema,
  customerLookupQuerySchema,
  mergeCustomersSchema,
  optOutSchema,
  pauseCreditSchema,
  reinstateCreditSchema,
  setConsentSchema,
  updateCustomerSchema,
} from '@gdas/shared';
import type { AuthedRequest } from '../auth/auth.guard';
import { CheckAbility } from '../auth/decorators';
import { createZodDto } from '../common/zod';
import { CustomersService } from './customers.service';

class CreateDto extends createZodDto(createCustomerSchema) {}
class UpdateDto extends createZodDto(updateCustomerSchema) {}
class ListDto extends createZodDto(customerListQuerySchema) {}
class LookupDto extends createZodDto(customerLookupQuerySchema) {}
class ConsentDto extends createZodDto(setConsentSchema) {}
class OptOutDto extends createZodDto(optOutSchema) {}
class ApproveCreditDto extends createZodDto(approveCreditSchema) {}
class LimitDto extends createZodDto(changeCreditLimitSchema) {}
class PauseDto extends createZodDto(pauseCreditSchema) {}
class ReinstateDto extends createZodDto(reinstateCreditSchema) {}
class MergeDto extends createZodDto(mergeCustomersSchema) {}

/**
 * Customers (docs/06 §Customers). Everyone who sells can create and edit basic details; credit decisions and merges
 * are ADMIN only (docs/03 §2). Credit limits and balances are cut per role in the service and by the field filter.
 */
@Controller('customers')
export class CustomersController {
  constructor(private readonly customers: CustomersService) {}

  @Get()
  @CheckAbility(Action.Read, Subject.Customer)
  list(@Query() q: ListDto, @Req() req: AuthedRequest) {
    return this.customers.list(q, req.user!);
  }

  // Declared before ':id' so "lookup" is not read as an id.
  @Get('lookup')
  @CheckAbility(Action.Read, Subject.Customer)
  lookup(@Query() q: LookupDto, @Req() req: AuthedRequest) {
    return this.customers.lookup(q, req.user!);
  }

  @Post()
  @CheckAbility(Action.Create, Subject.Customer)
  create(@Body() body: CreateDto, @Req() req: AuthedRequest) {
    return this.customers.create(body, req.user!);
  }

  @Get(':id')
  @CheckAbility(Action.Read, Subject.Customer)
  get(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.customers.get(id, req.user!);
  }

  @Patch(':id')
  @CheckAbility(Action.Update, Subject.Customer)
  update(@Param('id') id: string, @Body() body: UpdateDto, @Req() req: AuthedRequest) {
    return this.customers.update(id, body, req.user!);
  }

  @Post(':id/consent')
  @CheckAbility(Action.Update, Subject.Customer)
  consent(@Param('id') id: string, @Body() body: ConsentDto, @Req() req: AuthedRequest) {
    return this.customers.setConsent(id, body, req.user!);
  }

  @Post(':id/opt-out')
  @CheckAbility(Action.Update, Subject.Customer)
  optOut(@Param('id') id: string, @Body() body: OptOutDto, @Req() req: AuthedRequest) {
    return this.customers.setOptOut(id, body, req.user!);
  }

  // Credit control: ADMIN only (the Ops Manager can view but not change, docs/03 §2).
  @Post(':id/credit/approve')
  @CheckAbility(Action.Approve, Subject.Credit)
  approveCredit(
    @Param('id') id: string,
    @Body() body: ApproveCreditDto,
    @Req() req: AuthedRequest,
  ) {
    return this.customers.approveCredit(id, body, req.user!);
  }

  @Post(':id/credit/limit')
  @CheckAbility(Action.Approve, Subject.Credit)
  changeLimit(@Param('id') id: string, @Body() body: LimitDto, @Req() req: AuthedRequest) {
    return this.customers.changeCreditLimit(id, body, req.user!);
  }

  @Post(':id/credit/pause')
  @CheckAbility(Action.Approve, Subject.Credit)
  pause(@Param('id') id: string, @Body() body: PauseDto, @Req() req: AuthedRequest) {
    return this.customers.pauseCredit(id, body.reason, req.user!);
  }

  @Post(':id/credit/reinstate')
  @CheckAbility(Action.Approve, Subject.Credit)
  reinstate(@Param('id') id: string, @Body() body: ReinstateDto, @Req() req: AuthedRequest) {
    return this.customers.reinstateCredit(id, body.reason, req.user!);
  }

  /** Merge a duplicate into this customer. ADMIN only. */
  @Post(':id/merge')
  @CheckAbility(Action.Approve, Subject.Credit)
  merge(@Param('id') id: string, @Body() body: MergeDto, @Req() req: AuthedRequest) {
    return this.customers.merge(id, body.sourceId, body.reason, req.user!);
  }
}
