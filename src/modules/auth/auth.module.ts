import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule, type JwtSignOptions } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import type { Env } from '../../config/env.schema.js';
import { UsersModule } from '../users/users.module.js';
import { AuthController } from './controllers/auth.controller.js';
import { MfaController } from './controllers/mfa.controller.js';
import { MfaService } from './services/mfa.service.js';
import { SecurityNoticeService } from './services/security-notice.service.js';
import { PasswordController } from './controllers/password.controller.js';
import { PasskeyController } from './controllers/passkey.controller.js';
import { SessionController } from './controllers/session.controller.js';
import { AuthService } from './services/auth.service.js';
import { TokenService } from './services/token.service.js';
import { PasswordService } from './services/password.service.js';
import { PasskeyService } from './services/passkey.service.js';
import { SessionService } from './services/session.service.js';
import { JwtStrategy } from './strategies/jwt.strategy.js';
import { SessionCleanupJob } from './jobs/session-cleanup.job.js';

@Module({
  imports: [
    UsersModule,
    PassportModule.register({ defaultStrategy: 'jwt' }),
    // Configured for access tokens; TokenService passes the refresh secret explicitly.
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        secret: config.get('JWT_SECRET', { infer: true }),
        signOptions: {
          expiresIn: config.get('JWT_EXPIRES_IN', {
            infer: true,
          }) as JwtSignOptions['expiresIn'],
        },
      }),
    }),
  ],
  controllers: [
    AuthController,
    PasswordController,
    PasskeyController,
    SessionController,
    MfaController,
  ],
  providers: [
    AuthService,
    TokenService,
    PasswordService,
    PasskeyService,
    SessionService,
    MfaService,
    SecurityNoticeService,
    JwtStrategy,
    SessionCleanupJob,
  ],
  exports: [
    AuthService,
    TokenService,
    PasswordService,
    SessionService,
    MfaService,
  ],
})
export class AuthModule {}
