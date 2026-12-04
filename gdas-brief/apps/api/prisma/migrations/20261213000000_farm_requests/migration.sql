-- D31 (docs/13 D-3): a store may request stock from a farm; the Admin approves. Stock the farm holds moves by transfer
-- (FARM_STOCK_REQUEST); produce harvested and not yet shared out becomes a share-out to the store (FARM_PRODUCE_REQUEST).
ALTER TYPE "ApprovalType" ADD VALUE 'FARM_STOCK_REQUEST';
ALTER TYPE "ApprovalType" ADD VALUE 'FARM_PRODUCE_REQUEST';
