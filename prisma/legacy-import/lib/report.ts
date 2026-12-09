/**
 * What an import did and what it could not do. Problems are listed at the
 * end, never skipped silently.
 */
export class Report {
  private readonly counts = new Map<string, number>();
  private readonly problems = new Map<string, string[]>();

  count(what: string, by = 1): void {
    this.counts.set(what, (this.counts.get(what) ?? 0) + by);
  }

  /** Something that needs a person: a row skipped, a value changed. */
  problem(kind: string, detail: string): void {
    const list = this.problems.get(kind) ?? [];
    list.push(detail);
    this.problems.set(kind, list);
  }

  get problemCount(): number {
    let n = 0;
    for (const list of this.problems.values()) n += list.length;
    return n;
  }

  print(): void {
    console.log('\n[IMPORT] Done:');
    for (const [what, n] of [...this.counts].sort()) {
      console.log(`  ${what.padEnd(48)} ${n}`);
    }
    if (this.problems.size === 0) {
      console.log('\n[IMPORT] No problems.');
      return;
    }
    console.log(`\n[IMPORT] ${this.problemCount} problem(s):`);
    for (const [kind, list] of this.problems) {
      console.log(`\n  ${kind} (${list.length}):`);
      for (const line of list.slice(0, 50)) console.log(`    - ${line}`);
      if (list.length > 50) console.log(`    … and ${list.length - 50} more`);
    }
  }
}
