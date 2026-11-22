import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import {
  Action,
  Subject,
  createDelegationSchema,
  createUserSchema,
  updateUserSchema,
  userListQuerySchema,
  userLocationsSchema,
  userReasonSchema,
} from '@gdas/shared';
import type { AuthedRequest } from '../auth/auth.guard';
import { CheckAbility } from '../auth/decorators';
import { createZodDto } from '../common/zod';
import { UsersService } from './users.service';

class CreateUserDto extends createZodDto(createUserSchema) {}
class UpdateUserDto extends createZodDto(updateUserSchema) {}
class LocationsDto extends createZodDto(userLocationsSchema) {}
class ReasonDto extends createZodDto(userReasonSchema) {}
class ListQueryDto extends createZodDto(userListQuerySchema) {}
class CreateDelegationDto extends createZodDto(createDelegationSchema) {}

/** Users and delegations are ADMIN only (docs/03 §2). The ability rules enforce it; no role check here. */
@Controller()
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get('users')
  @CheckAbility(Action.Read, Subject.User)
  list(@Query() q: ListQueryDto) {
    return this.users.list(q);
  }

  @Post('users')
  @CheckAbility(Action.Create, Subject.User)
  create(@Body() body: CreateUserDto, @Req() req: AuthedRequest) {
    return this.users.create(body, req.user!.id);
  }

  @Get('users/:id')
  @CheckAbility(Action.Read, Subject.User)
  get(@Param('id') id: string) {
    return this.users.get(id);
  }

  @Patch('users/:id')
  @CheckAbility(Action.Update, Subject.User)
  update(@Param('id') id: string, @Body() body: UpdateUserDto) {
    return this.users.update(id, body);
  }

  @Put('users/:id/locations')
  @CheckAbility(Action.Update, Subject.User)
  locations(@Param('id') id: string, @Body() body: LocationsDto) {
    return this.users.setLocations(id, body.locationIds);
  }

  @Post('users/:id/deactivate')
  @HttpCode(200)
  @CheckAbility(Action.Update, Subject.User)
  deactivate(@Param('id') id: string, @Body() body: ReasonDto, @Req() req: AuthedRequest) {
    return this.users.deactivate(id, req.user!.id, body.reason);
  }

  @Post('users/:id/reactivate')
  @HttpCode(200)
  @CheckAbility(Action.Update, Subject.User)
  reactivate(@Param('id') id: string, @Body() body: ReasonDto) {
    return this.users.reactivate(id, body.reason);
  }

  @Post('users/:id/force-password-reset')
  @HttpCode(200)
  @CheckAbility(Action.Update, Subject.User)
  forceReset(@Param('id') id: string, @Body() body: ReasonDto) {
    return this.users.forcePasswordReset(id, body.reason);
  }

  @Post('users/:id/reset-2fa')
  @HttpCode(200)
  @CheckAbility(Action.Update, Subject.User)
  reset2fa(@Param('id') id: string, @Body() body: ReasonDto) {
    return this.users.resetTwoFactor(id, body.reason);
  }

  @Post('users/:id/resend-invite')
  @HttpCode(200)
  @CheckAbility(Action.Update, Subject.User)
  resend(@Param('id') id: string) {
    return this.users.resendInvite(id);
  }

  @Get('delegations')
  @CheckAbility(Action.Read, Subject.Delegation)
  listDelegations() {
    return this.users.listDelegations();
  }

  @Post('delegations')
  @CheckAbility(Action.Create, Subject.Delegation)
  createDelegation(@Body() body: CreateDelegationDto, @Req() req: AuthedRequest) {
    return this.users.createDelegation(body, req.user!.id);
  }

  @Post('delegations/:id/revoke')
  @HttpCode(200)
  @CheckAbility(Action.Update, Subject.Delegation)
  revokeDelegation(@Param('id') id: string) {
    return this.users.revokeDelegation(id);
  }
}
