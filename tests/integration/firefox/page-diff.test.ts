/**
 * Integration tests for the page diff reported after input actions
 * Tests with real Firefox browser in headless mode
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  createTestFirefox,
  closeFirefox,
  fixtureUrl,
  waitForElementInSnapshot,
} from '../../helpers/firefox.js';
import type { FirefoxClient } from '@/firefox/index.js';

// Longer than the text a snapshot line shows, so it is reported as new text.
const RENEWAL = 'Your plan renews on the first day of every month. '.repeat(5).trim();

const MENU_PAGE =
  'data:text/html,<p>Intro</p><button id=b>Menu</button>' +
  '<ul id=m hidden><li><a href="%23settings">Settings</a></li><li>Signed in as Ada</li><li>' +
  RENEWAL +
  '</li></ul>' +
  '<p id=gone>Old note</p>' +
  '<script>b.onclick = () => { m.hidden = false; document.getElementById("gone").remove(); };</script>';

describe('Page diff Integration Tests', () => {
  let firefox: FirefoxClient;

  beforeAll(async () => {
    firefox = await createTestFirefox();
  });

  afterAll(async () => {
    await closeFirefox(firefox);
  });

  async function uidOf(id: string): Promise<string> {
    return (await waitForElementInSnapshot(firefox, (n) => n.id === id, 10000)).uid;
  }

  it('should report new elements with their UIDs, new text and what is gone', async () => {
    await firefox.navigate(MENU_PAGE);
    const button = await uidOf('b');
    const baseline = await firefox.capturePage();

    await firefox.clickByUid(button);
    await firefox.settle();
    const diff = await firefox.diffPage(baseline);

    expect(diff.navigated).toBe(false);
    if (diff.navigated) {
      return;
    }
    expect(diff.url).toBeUndefined();
    expect(diff.elements.some((line) => /^uid=\S+ a "Settings"/.test(line))).toBe(true);
    expect(diff.elements.some((line) => line.startsWith(`uid=${button} `))).toBe(false);
    // Text already shown in full on an element line is not repeated.
    expect(diff.elements.some((line) => line.includes('text="Signed in as Ada"'))).toBe(true);
    expect(diff.newText).toEqual([RENEWAL]);
    expect(diff.goneText).toBe(1);
    expect(diff.goneElements).toBeGreaterThan(0);
  }, 20000);

  it('should report the new address of a same-document navigation', async () => {
    await firefox.navigate(fixtureUrl('simple.html'));
    const baseline = await firefox.capturePage();

    await firefox.evaluate('history.pushState(null, "", "#next")');
    const diff = await firefox.diffPage(baseline);

    expect(diff).toMatchObject({
      navigated: false,
      url: `${fixtureUrl('simple.html')}#next`,
      elements: [],
    });
  }, 20000);

  it('should report a navigation to another document without diffing', async () => {
    await firefox.navigate(fixtureUrl('simple.html'));
    const baseline = await firefox.capturePage();

    await firefox.navigate(fixtureUrl('form.html'));
    const diff = await firefox.diffPage(baseline);

    expect(diff).toEqual({ navigated: true, url: fixtureUrl('form.html') });
  }, 20000);
});
