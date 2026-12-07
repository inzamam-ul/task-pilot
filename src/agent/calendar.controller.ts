import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthenticatedRequest, GoogleSessionGuard } from './google-session.guard';
import { CalendarEventInput, CalendarService } from './calendar.service';

@Controller('calendar')
@UseGuards(GoogleSessionGuard)
export class CalendarController {
  constructor(private calendar: CalendarService) {}

  @Get('events')
  list(
    @Req() request: AuthenticatedRequest,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.calendar.list(request.authUser.id, from, to);
  }

  @Post('events')
  create(@Req() request: AuthenticatedRequest, @Body() input: CalendarEventInput) {
    return this.calendar.create(request.authUser.id, input);
  }

  @Patch('events/:id')
  update(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() input: CalendarEventInput,
  ) {
    return this.calendar.update(request.authUser.id, id, input);
  }

  @Delete('events/:id')
  remove(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    return this.calendar.remove(request.authUser.id, id);
  }

  @Post('import')
  import(@Req() request: AuthenticatedRequest, @Body('ics') ics: unknown) {
    return this.calendar.importIcs(request.authUser.id, ics);
  }
}
