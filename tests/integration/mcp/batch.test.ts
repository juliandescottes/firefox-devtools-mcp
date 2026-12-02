/**
 * Integration tests for the batch tool, called through the MCP server
 */

import { assert, expect } from 'vitest';
import { mcpTest, type McpTestServer } from '../../helpers/mcp.js';

mcpTest.override('mcpServerArgs', ['--tools', 'pages', 'snapshot', 'input', 'screenshot']);

const PAGE =
  'data:text/html,<button id=a>Add one</button><button id=b>Add two</button><div id=out></div>' +
  '<script>for (const [id, text] of [["a", "One was added"], ["b", "Two was added"]])' +
  ' document.getElementById(id).onclick = () => out.insertAdjacentHTML("beforeend", `<p>${text}</p>`);</script>';

async function uidsOf(mcp: McpTestServer, ...labels: string[]): Promise<string[]> {
  const snapshot = await mcp.callTool('take_snapshot');
  return labels.map((label) => {
    const uid = new RegExp(`uid=(\\S+) button "${label}"`).exec(snapshot.text)?.[1];
    assert(uid, `snapshot contains the ${label} button`);
    return uid;
  });
}

mcpTest.describe('batch (MCP)', () => {
  mcpTest.beforeEach(async ({ mcp }) => {
    await mcp.callTool('navigate_page', { url: PAGE });
  });

  mcpTest('runs the steps in order and reports their changes once', async ({ mcp }) => {
    const [a, b] = await uidsOf(mcp, 'Add one', 'Add two');

    const result = await mcp.callTool('batch', {
      actions: [
        { tool: 'click_by_uid', args: { uid: a } },
        { tool: 'click_by_uid', args: { uid: b } },
      ],
    });

    expect(result.isError).toBe(false);
    expect(result.text).toMatch(
      new RegExp(
        `^\\[1/2\\] click_by_uid:\\nclick ${a}\\n\\[2/2\\] click_by_uid:\\nclick ${b}\\n### Changes\\n`
      )
    );
    expect(result.text.split('### Changes')).toHaveLength(2);
    expect(result.text.indexOf('One was added')).toBeLessThan(result.text.indexOf('Two was added'));
  });

  mcpTest('accepts step names with the prefix a client gives the server', async ({ mcp }) => {
    const [a] = await uidsOf(mcp, 'Add one');

    const result = await mcp.callTool('batch', {
      actions: [{ tool: 'mcp__firefox__click_by_uid', args: { uid: a } }],
    });

    expect(result.isError).toBe(false);
    expect(result.text).toMatch(new RegExp(`^\\[1/1\\] click_by_uid:\\nclick ${a}\\n`));
    expect(result.text).toContain('One was added');
  });

  mcpTest('stops at the first step that fails', async ({ mcp }) => {
    const [a, b] = await uidsOf(mcp, 'Add one', 'Add two');

    const result = await mcp.callTool('batch', {
      actions: [
        { tool: 'click_by_uid', args: { uid: a } },
        { tool: 'click_by_uid', args: { uid: 'e9999' } },
        { tool: 'click_by_uid', args: { uid: b } },
      ],
    });

    expect(result.isError).toBe(true);
    expect(result.text).toContain('[2/3] click_by_uid failed:\nError: ');
    expect(result.text).toContain('Stopped at action 2; the remaining 1 action(s) did not run.');
    expect(result.text).not.toContain('[3/3]');
    expect(result.text).toContain('One was added');
    expect(result.text).not.toContain('Two was added');
  });

  mcpTest('refuses a nested batch', async ({ mcp }) => {
    const result = await mcp.callTool('batch', {
      actions: [{ tool: 'batch', args: { actions: [{ tool: 'list_pages' }] } }],
    });

    expect(result.isError).toBe(true);
    expect(result.text).toBe('[1/1] batch failed:\nError: batch cannot run in a batch');
  });

  mcpTest('returns only the last image', async ({ mcp }) => {
    const result = await mcp.callTool('batch', {
      actions: [{ tool: 'screenshot_page' }, { tool: 'screenshot_page' }],
    });

    expect(result.isError).toBe(false);
    expect(result.text.split('(image omitted: a batch returns only its last image)')).toHaveLength(
      2
    );
  });
});
