/**
 * Integration tests for drag_by_uid_to_uid
 * Tests with real Firefox browser in headless mode
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  createTestFirefox,
  closeFirefox,
  waitForElementInSnapshot,
} from '../../helpers/firefox.js';
import type { FirefoxClient } from '@/firefox/index.js';

// Records the pointer and drag events of the page, with the id of their target.
const RECORDER =
  '<script>window.events = [];' +
  ' for (const t of ["pointerdown", "pointermove", "pointerup", "dragstart", "drop"])' +
  ' document.addEventListener(t, (e) => events.push(t + ":" + e.target.id));</script>';
const BOXES =
  '<div style="display:flex;gap:200px"><button id=a style="width:80px;height:40px">A</button>' +
  '<button id=b style="width:80px;height:40px">B</button></div>';

describe('drag_by_uid_to_uid Integration Tests', () => {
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

  async function events(): Promise<string[]> {
    return (await firefox.evaluate('window.events')) as string[];
  }

  it('should drag with pointer input from the source to the target', async () => {
    await firefox.navigate(`data:text/html,${BOXES}${RECORDER}`);

    await firefox.dragByUidToUid(await uidOf('a'), await uidOf('b'));

    const recorded = await events();
    const pointer = recorded.filter((e) => e.startsWith('pointer'));
    const down = pointer.indexOf('pointerdown:a');
    expect(down).toBeGreaterThanOrEqual(0);
    const held = pointer.slice(down + 1, -1);
    expect(held.length).toBeGreaterThan(2);
    expect(held.every((e) => e.startsWith('pointermove'))).toBe(true);
    expect(pointer.at(-1)).toBe('pointerup:b');
    expect(recorded).toContain('drop:b');
  }, 20000);

  it('should drag a draggable element with drag events only', async () => {
    await firefox.navigate(
      `data:text/html,${BOXES.replace('id=a', 'id=a draggable=true')}${RECORDER}`
    );

    await firefox.dragByUidToUid(await uidOf('a'), await uidOf('b'));

    expect(await events()).toEqual(['dragstart:a', 'drop:b']);
  }, 20000);
});
