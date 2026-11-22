import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureApp } from './bootstrap';
import { APP_ENV } from './config/app-config.module';
import type { Env } from './config/env';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true });
  const env = app.get<Env>(APP_ENV);
  configureApp(app, env);
  await app.listen(env.API_PORT);
}

bootstrap().catch((err: unknown) => {
  // Config errors (missing env) land here and stop the process with a readable list.
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
