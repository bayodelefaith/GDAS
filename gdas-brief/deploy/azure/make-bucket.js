// Creates the file bucket if it is not there yet. Run from apps/api so the S3 client resolves: node -e "$(cat make-bucket.js)"
const { S3Client, CreateBucketCommand } = require('@aws-sdk/client-s3');

const client = new S3Client({
  region: 'us-east-1',
  endpoint: process.env.S3_ENDPOINT,
  forcePathStyle: true,
  credentials: {
    accessKeyId: process.env.S3_ACCESS_KEY_ID,
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
  },
});

client.send(new CreateBucketCommand({ Bucket: process.env.S3_BUCKET })).then(
  () => console.log('bucket ready'),
  (e) => {
    if (!/Owned|Exists/.test(String(e.name))) throw e;
    console.log('bucket exists');
  },
);
