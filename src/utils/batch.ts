/**
 * Helpers of the batch tool, which runs several tool calls in order in one request
 */

import { SETTLE_TOOLS } from './changes-report.js';

export const BATCH_MAX_ACTIONS = 20;

// Tools that end or replace the session, or reach past the page into Firefox itself.
export const UNBATCHABLE_TOOLS = new Set([
  'batch',
  'close_firefox_session',
  'restart_firefox',
  'send_bidi_command',
  'evaluate_privileged_script',
  'set_firefox_prefs',
]);

export interface BatchStep {
  tool: string;
  args?: Record<string, unknown>;
}

/** Whether a call is, or contains, an input action, after which the page may still react. */
export function isInputCall(tool: string, args: unknown): boolean {
  if (tool !== 'batch') {
    return SETTLE_TOOLS.has(tool);
  }
  return batchSteps(args).some((step) => SETTLE_TOOLS.has(step.tool));
}

// Clients may name a step with their own prefix for the server, such as
// mcp__firefox__click_by_uid. Tool names never contain "__".
export function stepToolName(name: string): string {
  const at = name.lastIndexOf('__');
  return at === -1 ? name : name.slice(at + 2);
}

export function batchSteps(args: unknown): BatchStep[] {
  const actions = (args as { actions?: unknown } | undefined)?.actions;
  return Array.isArray(actions)
    ? actions
        .filter((a): a is BatchStep => typeof (a as BatchStep | null)?.tool === 'string')
        .map((step) => ({ ...step, tool: stepToolName(step.tool) }))
    : [];
}
