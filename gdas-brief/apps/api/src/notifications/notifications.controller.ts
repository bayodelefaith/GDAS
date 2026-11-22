import { Body, Controller, Get, Param, Post, Put, Query, Req } from '@nestjs/common';
import { Action, Subject, notificationListQuerySchema, setPreferenceSchema } from '@gdas/shared';
import type { AuthedRequest } from '../auth/auth.guard';
import { CheckAbility } from '../auth/decorators';
import { createZodDto } from '../common/zod';
import { NotificationsService } from './notifications.service';

class ListDto extends createZodDto(notificationListQuerySchema) {}
class PreferenceDto extends createZodDto(setPreferenceSchema) {}

/** The bell and the notification choices. Everyone signed in has their own; nobody can read or touch another person's. */
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @CheckAbility(Action.Read, Subject.Notification)
  list(@Query() q: ListDto, @Req() req: AuthedRequest) {
    return this.notifications.listMine(req.user!, q);
  }

  // Static paths come before ":id" so they are not read as ids.
  @Get('unread-count')
  @CheckAbility(Action.Read, Subject.Notification)
  unreadCount(@Req() req: AuthedRequest) {
    return this.notifications.unreadCount(req.user!);
  }

  @Post('read-all')
  @CheckAbility(Action.Update, Subject.Notification)
  readAll(@Req() req: AuthedRequest) {
    return this.notifications.markAllRead(req.user!);
  }

  @Get('preferences')
  @CheckAbility(Action.Read, Subject.Notification)
  preferences(@Req() req: AuthedRequest) {
    return this.notifications.listPreferences(req.user!);
  }

  @Put('preferences')
  @CheckAbility(Action.Update, Subject.Notification)
  setPreference(@Body() body: PreferenceDto, @Req() req: AuthedRequest) {
    return this.notifications.setPreference(req.user!, body);
  }

  @Post(':id/read')
  @CheckAbility(Action.Update, Subject.Notification)
  read(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.notifications.markRead(req.user!, id);
  }
}
