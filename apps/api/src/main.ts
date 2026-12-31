import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { json, urlencoded } from 'express';
import * as cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module';
import {
  createCorsOriginCallback,
  isAllowedCorsOrigin,
  isStrictDeploymentMode,
  parseAllowedCorsOrigins,
} from './common/utils/cors-config';
import {
  assertStorageDirectoriesIsolated,
  resolveUploadDirectory,
  resolveUploadStaticRequestPath,
} from './common/utils/upload-path.util';
import { resolveReferenceImageDirectory } from './modules/quotations/quotation-reference-images';

async function bootstrap() {
  // Validate production/staging CORS allowlist and physical storage isolation before accepting traffic
  const strictDeployment = isStrictDeploymentMode(process.env);
  const corsConfig = parseAllowedCorsOrigins(process.env);
  const uploadRoot = resolveUploadDirectory(process.env.UPLOAD_LOCAL_DIR ?? 'uploads');
  const privateReferenceDir = resolveReferenceImageDirectory();
  const isolatedStorage = assertStorageDirectoriesIsolated(uploadRoot, privateReferenceDir, {
    ensureDirectories: !strictDeployment,
    verifyDirectoriesExistAndWritable: strictDeployment,
  });

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    cors: false,
    bodyParser: false,
  });

  app.use(json({ limit: '50mb' }));
  app.use(urlencoded({ extended: true, limit: '50mb' }));

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );
  app.use(cookieParser());

  app.enableCors({
    origin: createCorsOriginCallback(),
    credentials: true,
    methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Accept'],
  });

  // Prevent symbolic-link / junction traversal inside /uploads/ prior to static file serving
  app.use('/uploads', (req: any, res: any, next: () => void) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.status(405).end();
      return;
    }
    const safeFile = resolveUploadStaticRequestPath(isolatedStorage.publicUploadDir, req.path || '');
    if (!safeFile) {
      res.status(404).end();
      return;
    }
    next();
  });

  app.useStaticAssets(isolatedStorage.publicUploadDir, {
    prefix: '/uploads/',
    dotfiles: 'deny',
    setHeaders: (res) => {
      const reqOrigin = res.req?.headers?.origin;
      const originStr = Array.isArray(reqOrigin) ? reqOrigin[0] : reqOrigin;
      if (originStr && isAllowedCorsOrigin(originStr, corsConfig)) {
        res.setHeader('Access-Control-Allow-Origin', originStr);
        res.setHeader('Vary', 'Origin');
      }
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      res.setHeader('X-Content-Type-Options', 'nosniff');
    },
  });

  app.setGlobalPrefix('api');
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );

  const port = Number(process.env.API_PORT ?? 4000);
  const host = process.env.API_HOST?.trim() || (strictDeployment ? '127.0.0.1' : '0.0.0.0');
  await app.listen(port, host);
}

void bootstrap();
