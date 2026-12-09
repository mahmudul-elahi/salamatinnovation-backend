import { createObserveModule } from '@nestjs/observe';

/**
 * NestJS Observe: production traces, errors, logs and metrics. The module is
 * registered first in AppModule; `ObserveInstrument` is passed to
 * `NestFactory` in main.ts and worker.ts. It records and sends nothing until
 * OBSERVE_APP_KEY and OBSERVE_APP_SECRET are set (`npx @nestjs/observe link`).
 */
export const { ObserveModule, ObserveInstrument } = createObserveModule({
  skipInstrumentation: hasLockedJobs,
});

/**
 * Whether a provider has a method decorated by @nestjs/locks
 * (`@OnOneInstance()`, `@WithoutOverlapping()`…).
 *
 * Observe wraps each provider in a proxy, and when a call is not part of a
 * trace (every cron tick) it runs the method on the raw instance instead.
 * LocksModule registers the proxy, so it doesn't recognise that `this` and
 * every run fails with "LocksModule doesn't know this instance". Those
 * providers are left unwrapped; their runs are still traced as jobs by
 * Observe's scheduler integration.
 *
 * The marker symbol is not exported, so it is matched by its description;
 * test/unit/observe.spec.ts fails if @nestjs/locks changes it.
 */
export function hasLockedJobs(instance: unknown): boolean {
  if (!instance || typeof instance !== 'object') return false;
  for (
    let proto: object | null = Object.getPrototypeOf(instance);
    proto && proto !== Object.prototype;
    proto = Object.getPrototypeOf(proto)
  ) {
    for (const name of Object.getOwnPropertyNames(proto)) {
      const value = Object.getOwnPropertyDescriptor(proto, name)?.value;
      if (typeof value !== 'function') continue;
      if (
        Object.getOwnPropertySymbols(value).some(
          (symbol) => symbol.description === LOCKS_JOB_MARKER,
        )
      ) {
        return true;
      }
    }
  }
  return false;
}

const LOCKS_JOB_MARKER = 'nestjs:locks:job';
