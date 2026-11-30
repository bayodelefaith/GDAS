import {
  CreateBucketCommand,
  HeadBucketCommand,
  PutBucketCorsCommand,
  S3Client,
} from '@aws-sdk/client-s3';

/**
 * Creates the dev S3 bucket if it is missing (used by `scripts/local/services.ps1`, which runs the services without
 * Docker, so there is no `minio-init` container to do it), and lets the web app upload to it.
 *
 * The browser PUTs files straight to storage with a presigned link (docs/06 files), so the bucket needs a CORS rule for
 * the web app's address; without it every upload fails in the browser with "Failed to fetch".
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
      await allowWebUploads(s3, bucket);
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

async function allowWebUploads(s3: S3Client, bucket: string): Promise<void> {
  const origins = [
    ...new Set(
      [process.env.APP_URL, 'http://localhost:5173', 'http://127.0.0.1:5173'].filter(
        (o): o is string => Boolean(o),
      ),
    ),
  ];
  await s3.send(
    new PutBucketCorsCommand({
      Bucket: bucket,
      CORSConfiguration: {
        CORSRules: [
          {
            AllowedOrigins: origins,
            AllowedMethods: ['GET', 'PUT', 'HEAD'],
            AllowedHeaders: ['*'],
            ExposeHeaders: ['ETag'],
            MaxAgeSeconds: 3000,
          },
        ],
      },
    }),
  );
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
