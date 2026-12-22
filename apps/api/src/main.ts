import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { buildAppModule } from './app.module';
import { type Env, loadEnv } from './config/env';

export async function createApp(env: Env): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(buildAppModule(env), {
    bufferLogs: true,
    rawBody: true, // webhook signature verification needs the exact bytes (PRD 13)
  });
  app.useLogger(app.get(Logger));
  app.setGlobalPrefix('api/v1');
  app.set('trust proxy', 1);
  app.set('json replacer', (_k: string, v: unknown) => (typeof v === 'bigint' ? Number(v) : v));
  app.use(helmet());
  app.use(cookieParser());
  app.enableCors({ origin: [env.WEB_ORIGIN], credentials: true });
  app.enableShutdownHooks();

  if (env.NODE_ENV !== 'production') {
    const config = new DocumentBuilder()
      .setTitle('smartSchool API')
      .setVersion('1')
      .addBearerAuth()
      .addApiKey({ type: 'apiKey', in: 'header', name: 'x-membership-id' }, 'membership')
      .build();
    SwaggerModule.setup('api/docs', app, () => SwaggerModule.createDocument(app, config));
  }
  return app;
}

async function bootstrap(): Promise<void> {
  const env = loadEnv();
  const app = await createApp(env);
  await app.listen(env.API_PORT);
}

if (require.main === module) {
  void bootstrap();
}
