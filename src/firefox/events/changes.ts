/**
 * Records the events that tool responses report as changes: pages opened or closed, console
 * errors and warnings, downloads and debugger pauses. Each entry is numbered, so a tool call
 * reads only the entries recorded since it started, even when calls overlap.
 */

import type { BiDiFacade } from '../bidi.js';

const MAX_ENTRIES = 1000;

export type ChangeEntry =
  | { kind: 'pageOpened'; context: string; url: string }
  | { kind: 'pageClosed'; context: string; url: string }
  | { kind: 'console'; level: 'error' | 'warn' }
  | { kind: 'downloadStarted'; key: string; filename: string; url: string }
  | { kind: 'downloadEnded'; key: string; status: 'complete' | 'canceled'; filepath?: string };

export interface DebuggerPause {
  context: string;
  url: string;
  line: number;
}

export class ChangeEvents {
  private entries: Array<{ seq: number; entry: ChangeEntry }> = [];
  private seq = 0;
  private lastEventAt = 0;
  private pauses = new Map<string, DebuggerPause>();

  constructor(private bidi: BiDiFacade) {}

  async subscribe(): Promise<void> {
    await this.bidi.subscribe([
      'browsingContext.contextCreated',
      'browsingContext.contextDestroyed',
    ]);

    this.bidi.on('browsingContext.contextCreated', ({ context, parent, url }) => {
      if (!parent) {
        this.record({ kind: 'pageOpened', context, url });
      }
    });
    this.bidi.on('browsingContext.contextDestroyed', ({ context, parent, url }) => {
      if (!parent) {
        this.pauses.delete(context);
        this.record({ kind: 'pageClosed', context, url });
      }
    });
    this.bidi.on('log.entryAdded', (entry) => {
      const level: string = entry.level;
      if (level === 'error' || level === 'warn') {
        this.record({ kind: 'console', level });
      } else {
        this.touch();
      }
    });
    // Firefox before 141 has no download id, the navigation id stands in for it.
    this.bidi.on('browsingContext.downloadWillBegin', (p) => {
      this.record({
        kind: 'downloadStarted',
        key: p.download ?? p.navigation ?? '',
        filename: p.suggestedFilename || '',
        url: p.url,
      });
    });
    this.bidi.on('browsingContext.downloadEnd', (p) => {
      this.record({
        kind: 'downloadEnded',
        key: p.download ?? p.navigation ?? '',
        status: p.status,
        filepath: p.status === 'complete' ? (p.filepath ?? undefined) : undefined,
      });
    });
    this.bidi.on('moz:debugging.paused', ({ context, url, line }) => {
      this.touch();
      this.pauses.set(context, { context, url, line });
    });
    this.bidi.on('moz:debugging.resumed', ({ context }) => {
      this.touch();
      this.pauses.delete(context);
    });
    for (const event of [
      'browsingContext.load',
      'browsingContext.domContentLoaded',
      'network.beforeRequestSent',
      'network.responseCompleted',
      'network.fetchError',
    ] as const) {
      this.bidi.on(event, () => this.touch());
    }
  }

  /** The number to pass to since() for the entries recorded from now on. */
  mark(): number {
    return this.seq;
  }

  since(mark: number): ChangeEntry[] {
    return this.entries.filter(({ seq }) => seq > mark).map(({ entry }) => entry);
  }

  /** Pages paused in the debugger, other than by a logpoint (those resume right away). */
  getPauses(): DebuggerPause[] {
    return [...this.pauses.values()];
  }

  /**
   * Wait until no event arrived for quietMs, at most maxMs, so the events an input action
   * causes (a popup, a navigation, a request, a log) are reported by the same tool call.
   */
  async settle({ minMs = 150, quietMs = 150, maxMs = 1500 } = {}): Promise<void> {
    const start = Date.now();
    await sleep(minMs);
    while (Date.now() - start < maxMs) {
      const quietFor = Date.now() - this.lastEventAt;
      if (quietFor >= quietMs) {
        return;
      }
      await sleep(Math.min(quietMs - quietFor, maxMs - (Date.now() - start)));
    }
  }

  private record(entry: ChangeEntry): void {
    this.touch();
    this.entries.push({ seq: ++this.seq, entry });
    if (this.entries.length > MAX_ENTRIES) {
      this.entries.splice(0, this.entries.length - MAX_ENTRIES);
    }
  }

  private touch(): void {
    this.lastEventAt = Date.now();
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
}
