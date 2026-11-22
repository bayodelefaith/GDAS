import { Global, Module } from '@nestjs/common';
import { ApprovalExpiryService } from './approval-expiry.service';
import { ApprovalsController } from './approvals.controller';
import { ApprovalsService } from './approvals.service';

@Global()
@Module({
  controllers: [ApprovalsController],
  providers: [ApprovalsService, ApprovalExpiryService],
  exports: [ApprovalsService, ApprovalExpiryService],
})
export class ApprovalsModule {}
