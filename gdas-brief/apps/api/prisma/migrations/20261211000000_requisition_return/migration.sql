-- docs/13 #2: a farm sends unused requisitioned items back to the store as a transfer linked to the requisition.
ALTER TYPE "TransferKind" ADD VALUE 'REQUISITION_RETURN';
