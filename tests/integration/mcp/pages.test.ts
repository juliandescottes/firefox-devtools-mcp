/**
 * Integration tests for the page tools, called through the MCP server
 */

import { expect } from 'vitest';
import { mcpTest } from '../../helpers/mcp.js';
import { ReadinessState } from '@/firefox/bidi.js';

mcpTest.override('mcpServerArgs', ['--tools', 'pages', 'snapshot', 'input']);

mcpTest.describe('navigate_page (MCP)', () => {
  mcpTest('returns the page text and its interactive elements', async ({ mcp }) => {
    const result = await mcp.callTool('navigate_page', {
      url: 'data:text/html,<h1>Hello</h1><p>Some text</p><button>Go</button>',
    });

    expect(result.isError).toBe(false);
    expect(result.text).toMatch(
      /\n\nPage text:\nHello\n\nSome text\n\nGo\n\nInteractive elements:\nuid=\S+ button "Go"/
    );
    const uid = /uid=(\S+) button "Go"/.exec(result.text)?.[1];
    expect(uid).toBeDefined();
    expect((await mcp.callTool('click_by_uid', { uid: uid ?? '' })).isError).toBe(false);
  });

  mcpTest('cuts a long page and says where to read the rest', async ({ mcp }) => {
    const result = await mcp.callTool('navigate_page', {
      url: `data:text/html,${'<p>A line of text on a long page</p>'.repeat(300)}`,
    });

    expect(result.text).toMatch(/\(cut at 3000 of \d+ characters; get_page_text reads the rest\)/);
  });

  mcpTest('leaves the page out when it does not wait for it', async ({ mcp }) => {
    const result = await mcp.callTool('navigate_page', {
      url: 'data:text/html,<p>Hello</p>',
      wait: ReadinessState.None,
    });

    expect(result.text).not.toContain('Page text:');
  });
});
