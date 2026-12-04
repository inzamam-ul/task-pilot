import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { json } from 'express';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  app.use(json({ limit: '2mb' }));
  app.setGlobalPrefix('api');
  app.enableCors();
  const port = process.env.PORT || 3100;
  await app.listen(port);
  console.log(`TaskPilot running at http://localhost:${port}`);
}
bootstrap();
