import { Injectable } from '@nestjs/common';
import type { LookupKind } from './lookup-kind.js';

/** Every lookup kind the app serves; modules add theirs on start-up. */
@Injectable()
export class LookupRegistry {
  private readonly kinds = new Map<string, LookupKind>();

  register(...kinds: LookupKind[]): void {
    for (const kind of kinds) {
      if (this.kinds.has(kind.kind)) {
        throw new Error(`Lookup kind "${kind.kind}" is registered twice`);
      }
      this.kinds.set(kind.kind, kind);
    }
  }

  get(kind: string): LookupKind | undefined {
    return this.kinds.get(kind);
  }

  all(): LookupKind[] {
    return [...this.kinds.values()].sort((a, b) =>
      a.kind.localeCompare(b.kind),
    );
  }
}
