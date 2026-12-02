import { basename } from 'node:path';
import type { ChangeEntry, DebuggerPause } from '../firefox/events/index.js';
import type { PageDiff } from '../firefox/page-diff.js';

// Tools after which the page may still react: the report waits for it to settle.
export const SETTLE_TOOLS = new Set([
  'click_by_uid',
  'hover_by_uid',
  'drag_by_uid_to_uid',
  'press_key',
  'type_text',
  'fill_by_uid',
  'fill_form_by_uid',
  'upload_file_by_uid',
]);

// The page part of the block is kept short, since the response is read again on every later
// turn. Elements get at least ELEMENTS_MIN_CHARS of it.
const PAGE_MAX_CHARS = 1500;
const ELEMENTS_MIN_CHARS = 800;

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

/**
 * The UIDs of the fields a tool filled. Their new value is the one the agent sent, so they are
 * left out of the changed elements.
 */
export function filledUids(tool: string, args: unknown): string[] {
  const a = (args ?? {}) as {
    uid?: unknown;
    elements?: Array<{ uid?: unknown }>;
    actions?: Array<{ tool?: unknown; args?: unknown }>;
  };
  if (tool === 'batch' && Array.isArray(a.actions)) {
    return a.actions.flatMap((step) =>
      typeof step?.tool === 'string' ? filledUids(step.tool, step.args) : []
    );
  }
  if (tool === 'fill_by_uid' || tool === 'type_text') {
    return typeof a.uid === 'string' ? [a.uid] : [];
  }
  if (tool === 'fill_form_by_uid' && Array.isArray(a.elements)) {
    return a.elements.flatMap((e) => (typeof e?.uid === 'string' ? [e.uid] : []));
  }
  return [];
}

/** The lines that say what an input action changed in the page. */
export function pageLines(diff: PageDiff, skipUids: string[] = []): string[] {
  if (diff.navigated) {
    return [`- The page loaded ${diff.url}. Use take_snapshot to read it.`];
  }
  const lines: string[] = [];
  if (diff.url) {
    lines.push(`- The address is now ${diff.url}.`);
  }
  const textChars = diff.newText.reduce((n, line) => n + line.length + 3, 0);
  const elementBudget = Math.max(ELEMENTS_MIN_CHARS, PAGE_MAX_CHARS - textChars);
  const changed = diff.elements.filter(
    (line) => !skipUids.some((uid) => line.startsWith(`uid=${uid} `))
  );
  const elements = fit(changed, elementBudget);
  if (elements.kept.length) {
    lines.push('- New or changed elements:', ...elements.kept.map((line) => `  ${line}`));
    if (elements.left) {
      lines.push(`  (${elements.left} more; take_snapshot lists them)`);
    }
  }
  const usedChars = elements.kept.reduce((n, line) => n + line.length + 3, 0);
  const text = fit(diff.newText, PAGE_MAX_CHARS - usedChars);
  if (text.kept.length) {
    lines.push('- New text:', ...text.kept.map((line) => `  ${line}`));
    if (text.left) {
      lines.push(`  (${text.left} more lines; get_page_text reads the whole page)`);
    }
  }
  const gone = [];
  if (diff.goneElements) {
    gone.push(`${diff.goneElements} ${diff.goneElements === 1 ? 'element' : 'elements'}`);
  }
  if (diff.goneText) {
    gone.push(`${diff.goneText} ${diff.goneText === 1 ? 'line' : 'lines'} of text`);
  }
  if (gone.length) {
    lines.push(`- Gone: ${gone.join(', ')}.`);
  }
  if (!lines.length) {
    lines.push('- No visible change on the page.');
  }
  return lines;
}

/** The first lines that fit in maxChars, and how many were left out. */
function fit(lines: string[], maxChars: number): { kept: string[]; left: number } {
  const kept: string[] = [];
  let used = 0;
  for (const line of lines) {
    if (used + line.length + 3 > maxChars) {
      break;
    }
    kept.push(line);
    used += line.length + 3;
  }
  return { kept, left: lines.length - kept.length };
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
