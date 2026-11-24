import { Module } from '@nestjs/common';
import { AdvisoryController } from './advisory.controller';
import { ConsultationsController } from './consultations.controller';
import { ConsultationsService } from './consultations.service';
import { FollowUpsController } from './follow-ups.controller';
import { FollowUpsService } from './follow-ups.service';
import { PriorUseService } from './prior-use.service';
import { PrescriptionsController } from './prescriptions.controller';
import { PrescriptionsService } from './prescriptions.service';
import { ProblemMatcher, RuleBasedProblemMatcher } from './problem-matcher';
import { ProblemsService } from './problems.service';
import { ProtocolsService } from './protocols.service';
import { ReferenceService } from './reference.service';

@Module({
  controllers: [
    AdvisoryController,
    ConsultationsController,
    PrescriptionsController,
    FollowUpsController,
  ],
  providers: [
    ReferenceService,
    ProblemsService,
    ProtocolsService,
    ConsultationsService,
    PrescriptionsService,
    FollowUpsService,
    PriorUseService,
    { provide: ProblemMatcher, useClass: RuleBasedProblemMatcher },
  ],
  exports: [
    ReferenceService,
    ProblemsService,
    ProtocolsService,
    ConsultationsService,
    PrescriptionsService,
    FollowUpsService,
    PriorUseService,
  ],
})
export class AdvisoryModule {}
