import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { AgentController } from './agent.controller';
import { AgentService } from './agent.service';
import { LangGraphAgentService } from './langgraph-agent.service';
import { GoogleCalendarService } from './google-calendar.service';
import { GoogleCalendarController } from './google-calendar.controller';
import { DailyPlanService } from './daily-plan.service';
import { AuthService } from './auth.service';
import { GoogleSessionGuard } from './google-session.guard';
import { CalendarController } from './calendar.controller';
import { CalendarService } from './calendar.service';
import { DemoAuthController } from './demo-auth.controller';

@Module({
  imports: [ScheduleModule.forRoot()],
  controllers: [AgentController, GoogleCalendarController, CalendarController, DemoAuthController],
  providers: [
    AgentService,
    LangGraphAgentService,
    GoogleCalendarService,
    DailyPlanService,
    CalendarService,
    AuthService,
    GoogleSessionGuard,
  ],
})
export class AgentModule {}
