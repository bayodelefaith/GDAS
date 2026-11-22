import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { type Env, parseEnv } from './env';

export const APP_ENV = Symbol('APP_ENV');

/** Validates the environment once at boot (fails fast) and exposes it as a typed provider. */
@Global()
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env', '../../.env'],
      validate: (raw) => parseEnv(raw),
    }),
  ],
  providers: [
    {
      provide: APP_ENV,
      useFactory: (): Env => parseEnv(process.env),
    },
  ],
  exports: [APP_ENV],
})
export class AppConfigModule {}
