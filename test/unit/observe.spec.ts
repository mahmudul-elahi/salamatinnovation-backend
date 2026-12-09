import { describe, expect, it } from 'vitest';
import { OnOneInstance } from '@nestjs/locks';
import { hasLockedJobs } from '../../src/observe.js';

class Job {
  @OnOneInstance({ key: 'test:job' })
  async run(): Promise<void> {}
}

class ChildJob extends Job {}

class Plain {
  async run(): Promise<void> {}
}

describe('hasLockedJobs', () => {
  it('finds a method decorated by @nestjs/locks', () => {
    expect(hasLockedJobs(new Job())).toBe(true);
  });

  it('finds one inherited from a parent class', () => {
    expect(hasLockedJobs(new ChildJob())).toBe(true);
  });

  it('leaves other providers to be instrumented', () => {
    expect(hasLockedJobs(new Plain())).toBe(false);
    expect(hasLockedJobs(null)).toBe(false);
    expect(hasLockedJobs('value')).toBe(false);
  });
});
