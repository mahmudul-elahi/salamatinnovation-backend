import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  type OnGatewayConnection,
  type OnGatewayInit,
  WebSocketGateway,
} from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import type { RequestUser } from '../../common/types/authenticated-user.js';
import {
  REALTIME_PATH,
  Rooms,
} from '../../infrastructure/realtime/realtime.constants.js';
import { MFA_ENROLLMENT_REQUIRED } from '../auth/guards/mfa-enrollment.guard.js';
import type { AccessTokenPayload } from '../auth/services/token.service.js';
import { JwtStrategy } from '../auth/strategies/jwt.strategy.js';
import { hasAllBranchAccess } from '../branches/branch-scope.js';
import { SECURITY_SETTINGS } from '../settings/definitions/security.settings.js';
import { SettingsService } from '../settings/settings.service.js';

/** What a refused connection's `connect_error` carries in `err.data.code`. */
export const REALTIME_UNAUTHORIZED = 'UNAUTHORIZED';

/** What the gateway keeps on each socket (`socket.data`). */
export interface SocketData {
  user: RequestUser;
}

type AppSocket = Socket<
  Record<string, never>,
  Record<string, never>,
  Record<string, never>,
  SocketData
>;

/**
 * The live connection to the app (replaces Laravel's Reverb broadcasting and
 * `POST broadcasting/auth`).
 *
 * The browser connects with its access token:
 * `io(API_ORIGIN, { path: '/api/realtime', transports: ['websocket'], auth: { token } })`.
 * The token gets the same checks as on HTTP (signature, expiry, live
 * session, token version, two-step sign-in when required), and a refused
 * connection says why in `connect_error` (`err.data.code`).
 *
 * Each socket joins its person's room, its session's room, and the rooms of
 * the branches the person works in, and the chat inbox's room with
 * chat:read. The server sends; clients send nothing.
 * RealtimeService does the sending, from any process.
 */
@WebSocketGateway({ path: REALTIME_PATH })
export class RealtimeGateway implements OnGatewayInit, OnGatewayConnection {
  private readonly logger = new Logger(RealtimeGateway.name);

  constructor(
    private readonly jwt: JwtService,
    private readonly strategy: JwtStrategy,
    private readonly settings: SettingsService,
  ) {}

  /**
   * Signs the socket in before it is connected: a socket that fails never
   * reaches `handleConnection` and never joins a room.
   */
  afterInit(server: Server): void {
    server.use((socket: AppSocket, next) => {
      this.authenticate(socket).then(
        (user) => {
          socket.data.user = user;
          next();
        },
        (error: unknown) => next(this.refusal(error)),
      );
    });
  }

  async handleConnection(socket: AppSocket): Promise<void> {
    const user = socket.data.user;
    await socket.join([
      Rooms.user(user.id),
      Rooms.session(user.sessionId),
      ...(hasAllBranchAccess(user)
        ? [Rooms.allBranches]
        : user.branches.map((b) => Rooms.branch(b.id))),
      // Chat events go to everyone who may see the inbox (step 29).
      ...(user.permissions.includes('chat:read') ? [Rooms.chatInbox] : []),
    ]);
  }

  private async authenticate(socket: AppSocket): Promise<RequestUser> {
    const token = tokenOf(socket);
    if (!token) throw new RealtimeRefusal('Sign in first: no access token.');
    let payload: AccessTokenPayload;
    try {
      payload = await this.jwt.verifyAsync<AccessTokenPayload>(token);
    } catch {
      throw new RealtimeRefusal('The access token is invalid or expired.');
    }
    let user: RequestUser;
    try {
      user = await this.strategy.validate(payload);
    } catch (error) {
      throw new RealtimeRefusal(
        error instanceof Error ? error.message : 'Sign in again.',
      );
    }
    if (!user.mfa && (await this.settings.get(SECURITY_SETTINGS)).mfaRequired) {
      throw new RealtimeRefusal(
        'Your organisation requires two-step sign-in.',
        MFA_ENROLLMENT_REQUIRED,
      );
    }
    return user;
  }

  /** The error `connect_error` gets; unexpected ones (database down) are logged. */
  private refusal(error: unknown): Error & { data: { code: string } } {
    let refused: RealtimeRefusal;
    if (error instanceof RealtimeRefusal) {
      refused = error;
    } else {
      this.logger.error(
        `[REALTIME] Connection check failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      refused = new RealtimeRefusal(
        'The connection could not be checked; try again.',
        'UNAVAILABLE',
      );
    }
    return Object.assign(new Error(refused.message), {
      data: { code: refused.code },
    });
  }
}

/** A refused connection, with the code the client checks. */
class RealtimeRefusal extends Error {
  constructor(
    message: string,
    readonly code: string = REALTIME_UNAUTHORIZED,
  ) {
    super(message);
  }
}

/** `auth: { token }` from browsers; an Authorization header from other clients. */
function tokenOf(socket: AppSocket): string | null {
  const fromAuth = (socket.handshake.auth as { token?: unknown }).token;
  if (typeof fromAuth === 'string' && fromAuth) {
    return fromAuth.replace(/^Bearer\s+/i, '');
  }
  const header = socket.handshake.headers.authorization;
  return header?.startsWith('Bearer ') ? header.slice(7) : null;
}
