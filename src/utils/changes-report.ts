import { basename } from 'node:path';
import type { ChangeEntry, DebuggerPause } from '../firefox/events/index.js';

// Tools after which the page may still react: the report waits for it to settle.
export const SETTLE_TOOLS = new Set([
  'click_by_uid',
  'hover_by_uid',
  'drag_by_uid_to_uid',
  'press_key',
  'type_text',
  'fill_by_uid',
  'fill_form_by_uid',
]);

// Tools whose own response already says which page is selected.
const SELECTING_TOOLS = new Set(['select_page', 'new_page', 'select_privileged_context']);

export interface ChangesInput {
  tool: string;
  entries: ChangeEntry[];
  /** Top-level contexts after the call, in list_pages order. */
  contexts: Array<{ context: string; url: string }>;
  selectedBefore: string | null;
  selectedAfter: string | null;
  pauses: DebuggerPause[];
}

/**
 * The lines of the Changes block for what happened during a tool call, empty when nothing
 * did.
 */
export function changeLines(input: ChangesInput): string[] {
  const { tool, entries, contexts, selectedBefore, selectedAfter, pauses } = input;
  const indexOf = (context: string) => contexts.findIndex((c) => c.context === context);
  const lines: string[] = [];

  const opened = new Set<string>();
  const closed = new Map<string, string>();
  for (const entry of entries) {
    if (entry.kind === 'pageOpened') {
      opened.add(entry.context);
    } else if (entry.kind === 'pageClosed') {
      if (!opened.delete(entry.context)) {
        closed.set(entry.context, entry.url);
      }
    }
  }
  for (const context of opened) {
    const idx = indexOf(context);
    if (idx === -1 || (tool === 'new_page' && context === selectedAfter)) {
      continue;
    }
    const selected = context === selectedAfter;
    lines.push(
      `- New page [${idx}] opened: ${contexts[idx]!.url}` +
        (selected ? '' : ' (not selected, use select_page to switch)')
    );
  }
  if (tool !== 'close_page') {
    for (const url of closed.values()) {
      lines.push(`- Page closed: ${url}`);
    }
  }

  if (selectedAfter && selectedAfter !== selectedBefore && !SELECTING_TOOLS.has(tool)) {
    const idx = indexOf(selectedAfter);
    if (idx !== -1) {
      lines.push(`- Selected page is now [${idx}]: ${contexts[idx]!.url}`);
    }
  }

  const errors = entries.filter((e) => e.kind === 'console' && e.level === 'error').length;
  const warnings = entries.filter((e) => e.kind === 'console' && e.level === 'warn').length;
  if (errors || warnings) {
    const parts = [];
    if (errors) {
      parts.push(`${errors} new ${errors === 1 ? 'error' : 'errors'}`);
    }
    if (warnings) {
      parts.push(`${warnings} new ${warnings === 1 ? 'warning' : 'warnings'}`);
    }
    lines.push(`- Console: ${parts.join(', ')} (list_console_messages)`);
  }

  const downloads = new Map<string, { filename: string; status?: 'complete' | 'canceled' }>();
  for (const entry of entries) {
    if (entry.kind === 'downloadStarted') {
      downloads.set(entry.key, { filename: entry.filename || nameFromUrl(entry.url) });
    } else if (entry.kind === 'downloadEnded') {
      const known = downloads.get(entry.key);
      const filename = entry.filepath ? basename(entry.filepath) : (known?.filename ?? '');
      downloads.set(entry.key, { filename: filename || 'download', status: entry.status });
    }
  }
  for (const { filename, status } of downloads.values()) {
    const what =
      status === 'complete'
        ? 'Download finished'
        : status === 'canceled'
          ? 'Download canceled'
          : 'Download started';
    lines.push(`- ${what}: ${filename} (list_downloads)`);
  }

  for (const pause of pauses) {
    const idx = indexOf(pause.context);
    const page = idx === -1 ? '' : ` in page [${idx}]`;
    lines.push(
      `- Debugger paused at ${pause.url}:${pause.line}${page}; scripts on the page wait until it resumes`
    );
  }

  return lines;
}

function nameFromUrl(url: string): string {
  try {
    return basename(new URL(url).pathname);
  } catch {
    return '';
  }
}

export function changesBlock(lines: string[]): string {
  return `### Changes\n${lines.join('\n')}`;
}
