import { formatSnapshotTree } from '../firefox/snapshot/formatter.js';
import type { SnapshotNode } from '../firefox/snapshot/types.js';
import type { FirefoxDevTools } from '../firefox/index.js';

// What is shown of a page an agent just loaded.
const VIEW_TEXT_CHARS = 3000;
const VIEW_ELEMENTS_CHARS = 2000;

/**
 * The text of the page and its interactive elements, short enough to come with every
 * navigation, so that a separate read is usually not needed.
 */
export async function buildPageView(firefox: FirefoxDevTools): Promise<string | null> {
  try {
    const text = (
      ((await firefox.evaluate(
        'document.body ? document.body.innerText : document.documentElement.innerText'
      )) as string | null | undefined) ?? ''
    ).trim();
    const snapshot = await firefox.takeSnapshot();
    const elements: string[] = [];
    const walk = (node: SnapshotNode) => {
      if (node.computed?.interactive) {
        elements.push(
          formatSnapshotTree({ ...node, children: [] }, 0, { includeAttributes: false }).trim()
        );
      }
      node.children.forEach(walk);
    };
    walk(snapshot.json.root);

    const parts = ['Page text:'];
    if (text.length > VIEW_TEXT_CHARS) {
      const cut = text.lastIndexOf('\n', VIEW_TEXT_CHARS);
      parts.push(text.slice(0, cut > 0 ? cut : VIEW_TEXT_CHARS));
      parts.push(
        `(cut at ${VIEW_TEXT_CHARS} of ${text.length} characters; get_page_text reads the rest)`
      );
    } else {
      parts.push(text || '(no text)');
    }
    parts.push('', 'Interactive elements:');
    let used = 0;
    let shown = 0;
    for (const line of elements) {
      if (used + line.length + 1 > VIEW_ELEMENTS_CHARS) {
        break;
      }
      parts.push(line);
      used += line.length + 1;
      shown++;
    }
    if (!elements.length) {
      parts.push('(none)');
    } else if (shown < elements.length) {
      parts.push(`(${elements.length - shown} more; take_snapshot lists them)`);
    }
    return parts.join('\n');
  } catch {
    return null;
  }
}
