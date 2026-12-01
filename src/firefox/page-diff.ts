/**
 * What an input action changed in a page: compares a snapshot and the text of the page taken
 * before the action with the same taken after it. Snapshot UIDs are stable across snapshots,
 * so an element is the same one when its UID is.
 */

import { randomUUID } from 'node:crypto';
import type { BrowsingContext } from 'webdriver-bidi-protocol';
import type { BiDiFacade } from './bidi.js';
import type { SnapshotManager } from './snapshot/index.js';
import { formatSnapshotTree } from './snapshot/formatter.js';
import type { SnapshotNode } from './snapshot/types.js';

const SANDBOX = 'firefox-mcp-page-diff';
const MAX_NEW_TEXT_LINES = 200;

export interface PageBaseline {
  context: BrowsingContext.BrowsingContext;
  marker: string;
  url: string;
  lines: Map<string, string>;
}

export type PageDiff =
  | { navigated: true; url: string }
  | {
      navigated: false;
      /** Set when the address changed without loading another document. */
      url?: string;
      /** Snapshot lines of the elements that are new or changed, in page order. */
      elements: string[];
      newText: string[];
      goneElements: number;
      goneText: number;
    };

export class PageDiffer {
  constructor(
    private bidi: BiDiFacade,
    private snapshots: SnapshotManager
  ) {}

  async capture(context: BrowsingContext.BrowsingContext): Promise<PageBaseline> {
    const marker = randomUUID();
    const url = await this.bidi.callFunction<string>(
      context,
      `(marker) => {
        window.pageDiff = { marker, lines: (document.body?.innerText ?? '').split('\\n') };
        return location.href;
      }`,
      [{ type: 'string', value: marker }],
      SANDBOX
    );
    const snapshot = await this.snapshots.takeSnapshot(context);
    return { context, marker, url, lines: elementLines(snapshot.json.root) };
  }

  async diff(baseline: PageBaseline): Promise<PageDiff> {
    const text = await this.bidi.callFunction<{
      marker: string | null;
      url: string;
      newText: string[];
      goneText: number;
    }>(
      baseline.context,
      `(max) => {
        const before = window.pageDiff;
        const after = (document.body?.innerText ?? '').split('\\n');
        if (!before) {
          return { marker: null, url: location.href, newText: [], goneText: 0 };
        }
        const counts = new Map();
        for (const line of before.lines) {
          const key = line.trim();
          if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
        }
        const newText = [];
        for (const line of after) {
          const key = line.trim();
          if (!key) continue;
          if (counts.get(key)) counts.set(key, counts.get(key) - 1);
          else if (newText.length < max) newText.push(key);
        }
        let goneText = 0;
        for (const n of counts.values()) goneText += n;
        return { marker: before.marker, url: location.href, newText, goneText };
      }`,
      [{ type: 'number', value: MAX_NEW_TEXT_LINES }],
      SANDBOX
    );
    if (text.marker !== baseline.marker) {
      return { navigated: true, url: text.url };
    }

    const snapshot = await this.snapshots.takeSnapshot(baseline.context);
    const after = elementLines(snapshot.json.root);
    const elements = [...after]
      .filter(([uid, line]) => baseline.lines.get(uid) !== line)
      .map(([, line]) => line);
    const goneElements = [...baseline.lines.keys()].filter((uid) => !after.has(uid)).length;
    const newText = text.newText.filter((line) => !elements.some((e) => e.includes(`"${line}"`)));

    return {
      navigated: false,
      ...(text.url !== baseline.url ? { url: text.url } : {}),
      elements,
      newText,
      goneElements,
      goneText: text.goneText,
    };
  }
}

/** The snapshot line of each element worth reporting, by UID, in page order. */
function elementLines(root: SnapshotNode): Map<string, string> {
  const lines = new Map<string, string>();
  const walk = (node: SnapshotNode) => {
    const line = formatSnapshotTree({ ...node, children: [] }).trim();
    // A bare "uid=e1 div" line says nothing an agent can use.
    if (line && line !== `uid=${node.uid} ${node.role || node.tag}`) {
      lines.set(node.uid, line);
    }
    node.children.forEach(walk);
  };
  walk(root);
  return lines;
}
