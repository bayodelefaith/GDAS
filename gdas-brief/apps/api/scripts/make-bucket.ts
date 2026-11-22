import { CreateBucketCommand, HeadBucketCommand, S3Client } from '@aws-sdk/client-s3';

/**
 * Creates the dev S3 bucket if it is missing (used by `scripts/local/services.ps1`, which runs the services without
 * Docker, so there is no `minio-init` container to do it).
 *
 *   pnpm --filter @gdas/api exec tsx scripts/make-bucket.ts
 */
async function main(): Promise<void> {
  const bucket = process.env.S3_BUCKET ?? 'gdas-files';
  const s3 = new S3Client({
    endpoint: process.env.S3_ENDPOINT ?? 'http://localhost:9000',
    region: 'us-east-1',
    forcePathStyle: true,
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY_ID ?? 'minioadmin',
      secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? 'minioadmin',
    },
  });
  for (let attempt = 0; attempt < 30; attempt += 1) {
    try {
      await s3.send(new HeadBucketCommand({ Bucket: bucket }));
      process.stdout.write(`bucket ${bucket} ready\n`);
      return;
    } catch {
      try {
        await s3.send(new CreateBucketCommand({ Bucket: bucket }));
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    }
  }
  throw new Error(`could not create bucket ${bucket}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
