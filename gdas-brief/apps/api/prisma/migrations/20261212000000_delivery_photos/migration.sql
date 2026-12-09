-- docs/07 §3.5, docs/14 A2: photos taken at delivery, beside the receiver's signature.
ALTER TABLE "delivery_acceptances" ADD COLUMN "photoFileIds" TEXT[] DEFAULT ARRAY[]::TEXT[];
