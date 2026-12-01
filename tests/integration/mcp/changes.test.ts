/**
 * Integration tests for the Changes block of tool responses, called through the MCP server
 */

import { assert, expect } from 'vitest';
import { mcpTest, type McpTestServer } from '../../helpers/mcp.js';
import { fixtureUrl } from '../../helpers/firefox.js';

mcpTest.override('mcpServerArgs', [
  '--tools',
  'pages',
  'snapshot',
  'input',
  'script',
  'console',
  'downloads',
]);

async function uidOf(mcp: McpTestServer, label: string): Promise<string> {
  const snapshot = await mcp.callTool('take_snapshot');
  const uid = new RegExp(`uid=(\\S+) button "${label}"`).exec(snapshot.text)?.[1];
  assert(uid, `snapshot contains the ${label} button`);
  return uid;
}

mcpTest.describe('Changes block (MCP)', () => {
  mcpTest.beforeEach(async ({ mcp }) => {
    const pages = await mcp.callTool('list_pages');
    for (const idx of [...pages.text.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1])).reverse()) {
      if (idx > 0) {
        await mcp.callTool('close_page', { pageIdx: idx });
      }
    }
    await mcp.callTool('select_page', { pageIdx: 0 });
    await mcp.callTool('navigate_page', { url: fixtureUrl('simple.html') });
  });

  mcpTest('leaves the response unchanged when nothing changed', async ({ mcp }) => {
    const result = await mcp.callTool('evaluate_script', { function: '() => 1 + 1' });

    expect(result.isError).toBe(false);
    expect(result.text).not.toContain('### Changes');
  });

  mcpTest('reports a page opened by a click', async ({ mcp }) => {
    await mcp.callTool('evaluate_script', {
      function: `() => {
        const b = document.createElement('button');
        b.textContent = 'Open';
        b.onclick = () => window.open(location.href);
        document.body.append(b);
      }`,
    });

    const result = await mcp.callTool('click_by_uid', { uid: await uidOf(mcp, 'Open') });

    expect(result.isError).toBe(false);
    expect(result.text).toContain(
      `### Changes\n- New page [1] opened: ${fixtureUrl('simple.html')} (not selected, use select_page to switch)`
    );
  });

  mcpTest('reports the selected page after closing it', async ({ mcp }) => {
    await mcp.callTool('new_page', { url: 'data:text/html,second' });

    const result = await mcp.callTool('close_page', { pageIdx: 1 });

    expect(result.isError).toBe(false);
    expect(result.text).toContain(
      `### Changes\n- Selected page is now [0]: ${fixtureUrl('simple.html')}`
    );
    expect(result.text).not.toContain('Page closed');
  });

  mcpTest('counts new console errors and warnings', async ({ mcp }) => {
    await mcp.callTool('evaluate_script', {
      function: `() => {
        const b = document.createElement('button');
        b.textContent = 'Log';
        b.onclick = () => { console.error('a'); console.error('b'); console.warn('c'); console.log('d'); };
        document.body.append(b);
      }`,
    });

    const result = await mcp.callTool('click_by_uid', { uid: await uidOf(mcp, 'Log') });

    expect(result.text).toContain(
      '### Changes\n- Console: 2 new errors, 1 new warning (list_console_messages)'
    );
  });

  mcpTest('reports a finished download', async ({ mcp }) => {
    await mcp.callTool('set_download_behavior', { behavior: 'allowed' });
    await mcp.callTool('evaluate_script', {
      function: `() => {
        const b = document.createElement('button');
        b.textContent = 'Save';
        b.onclick = () => {
          const a = document.createElement('a');
          a.href = URL.createObjectURL(new Blob(['hello'], { type: 'text/plain' }));
          a.download = 'notes.txt';
          a.click();
        };
        document.body.append(b);
      }`,
    });

    const result = await mcp.callTool('click_by_uid', { uid: await uidOf(mcp, 'Save') });

    expect(result.text).toMatch(
      /### Changes\n- Download (started|finished): notes\.txt \(list_downloads\)/
    );
  });

  mcpTest.describe('page changes', () => {
    mcpTest('lists the elements a click shows, with their UIDs', async ({ mcp }) => {
      await mcp.callTool('navigate_page', {
        url:
          'data:text/html,<button>Menu</button><ul hidden><li><a href="%23s">Settings</a></li></ul>' +
          '<script>document.querySelector("button").onclick = () => document.querySelector("ul").hidden = false;</script>',
      });

      const result = await mcp.callTool('click_by_uid', { uid: await uidOf(mcp, 'Menu') });

      expect(result.text).toMatch(
        /### Changes\n- New or changed elements:\n {2}uid=\S+ a "Settings"/
      );
    });

    mcpTest('says when a fill changed nothing else on the page', async ({ mcp }) => {
      await mcp.callTool('navigate_page', { url: 'data:text/html,<input aria-label=Name>' });
      const snapshot = await mcp.callTool('take_snapshot');
      const uid = /uid=(\S+) input "Name"/.exec(snapshot.text)?.[1];
      assert(uid, 'snapshot contains the input');

      const result = await mcp.callTool('fill_by_uid', { uid, value: 'Ada' });

      expect(result.text).toBe(`fill ${uid}\n### Changes\n- No visible change on the page.`);
    });

    mcpTest('shows the page a click loads', async ({ mcp }) => {
      await mcp.callTool('evaluate_script', {
        function: `() => {
          const b = document.createElement('button');
          b.textContent = 'Go';
          b.onclick = () => { location.href = ${JSON.stringify(fixtureUrl('form.html'))}; };
          document.body.append(b);
        }`,
      });

      const result = await mcp.callTool('click_by_uid', { uid: await uidOf(mcp, 'Go') });

      expect(result.text).toContain(
        `### Changes\n- The page loaded ${fixtureUrl('form.html')}:\nPage text:\n`
      );
      expect(result.text).toMatch(/\nInteractive elements:\nuid=\S+ /);
    });

    mcpTest('keeps the page changes short', async ({ mcp }) => {
      await mcp.callTool('navigate_page', {
        url:
          'data:text/html,<button>More</button><div id=d></div>' +
          '<script>document.querySelector("button").onclick = () => { for (let i = 0; i < 200; i++)' +
          ' d.insertAdjacentHTML("beforeend", `<a href="%23${i}">Item number ${i}</a>`); };</script>',
      });

      const result = await mcp.callTool('click_by_uid', { uid: await uidOf(mcp, 'More') });

      const block = result.text.slice(result.text.indexOf('### Changes'));
      expect(block).toMatch(/\(\d+ more; take_snapshot lists them\)/);
      expect(block.length).toBeLessThan(1700);
    });
  });
});
