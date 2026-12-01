/**
 * Integration tests for click_by_uid
 * Tests with real Firefox browser in headless mode
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  createTestFirefox,
  closeFirefox,
  waitForElementInSnapshot,
} from '../../helpers/firefox.js';
import type { FirefoxClient } from '@/firefox/index.js';

describe('click_by_uid Integration Tests', () => {
  let firefox: FirefoxClient;

  beforeAll(async () => {
    firefox = await createTestFirefox();
  });

  afterAll(async () => {
    await closeFirefox(firefox);
  });

  async function uidOf(id: string): Promise<string> {
    const node = await waitForElementInSnapshot(firefox, (n) => n.id === id, 10000);
    return node.uid;
  }

  it('should click an element through one of its descendants', async () => {
    await firefox.navigate(
      'data:text/html,<button id=b><span style="padding:20px">Go</span></button>' +
        '<script>window.clicks = 0; b.addEventListener("click", () => clicks++);</script>'
    );

    await firefox.clickByUid(await uidOf('b'));

    expect(await firefox.evaluate('window.clicks')).toBe(1);
  }, 20000);

  it('should click an element that removes itself when clicked', async () => {
    await firefox.navigate(
      'data:text/html,<button id=b>Dismiss</button>' +
        '<script>b.addEventListener("click", () => b.remove());</script>'
    );

    await firefox.clickByUid(await uidOf('b'));

    expect(await firefox.evaluate('document.getElementById("b")')).toBeNull();
  }, 20000);

  it('should report a click lost because the page replaced the element during the click', async () => {
    // Typing leaves a change event pending, which fires on the click's mousedown, when the field
    // loses focus. The page replaces the button on change, so the mouseup lands on the new one.
    await firefox.navigate(
      'data:text/html,<input id=c><button id=b>Go</button>' +
        '<script>window.clicks = 0; document.addEventListener("click", () => clicks++);' +
        ' c.addEventListener("change", () => b.replaceWith(b.cloneNode(true)));</script>'
    );
    await firefox.fillByUid(await uidOf('c'), 'new');
    const uid = await uidOf('b');

    await expect(firefox.clickByUid(uid)).rejects.toThrow(
      `The click on ${uid} did not reach the element: the page removed or replaced it during the click.`
    );
    expect(await firefox.evaluate('window.clicks')).toBe(0);
  }, 20000);

  it('should report a click lost to an overlay that shows on mousedown', async () => {
    await firefox.navigate(
      'data:text/html,<button id=b>Go</button>' +
        '<div id=o style="display:none;position:fixed;inset:0"></div>' +
        '<script>b.addEventListener("mousedown", () => { o.style.display = "block"; });</script>'
    );
    const uid = await uidOf('b');

    await expect(firefox.clickByUid(uid)).rejects.toThrow(
      `The click on ${uid} did not reach the element: another element received it`
    );
  }, 20000);

  it('should report a click on a disabled element', async () => {
    await firefox.navigate('data:text/html,<button id=b disabled>Go</button>');
    const uid = await uidOf('b');

    await expect(firefox.clickByUid(uid)).rejects.toThrow(
      `The click on ${uid} did not reach the element: it is disabled.`
    );
  }, 20000);
});
