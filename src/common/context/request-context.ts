import { AsyncLocalStorage } from 'node:async_hooks';
import type { NextFunction, Request, Response } from 'express';

/** Who is acting in the current request, and from where. */
export interface RequestContextStore {
  /** Set once the JWT strategy has authenticated the request. */
  actorId: string | null;
  ipAddress: string | null;
  userAgent: string | null;
}

const MAX_USER_AGENT_LENGTH = 512;
const storage = new AsyncLocalStorage<RequestContextStore>();

/**
 * Per-request context, available anywhere down the call chain without
 * passing it as an argument (the audit log reads the actor from it).
 *
 * Outside a request (scheduled jobs, queue workers, the seed) there is no
 * context, and code must treat the actor as "system".
 */
export const RequestContext = {
  /** Express middleware that opens a context for each request. */
  middleware: (req: Request, _res: Response, next: NextFunction): void => {
    const userAgent = req.get('user-agent');
    storage.run(
      {
        actorId: null,
        ipAddress: req.ip ?? null,
        userAgent: userAgent ? userAgent.slice(0, MAX_USER_AGENT_LENGTH) : null,
      },
      next,
    );
  },

  current: (): RequestContextStore | undefined => storage.getStore(),

  /** Called by the JWT strategy once the request's user is known. */
  setActor: (actorId: string): void => {
    const store = storage.getStore();
    if (store) store.actorId = actorId;
  },

  /** Runs `fn` with a given context, e.g. in tests or jobs acting for a user. */
  run: <T>(store: RequestContextStore, fn: () => T): T =>
    storage.run(store, fn),
};
