/**
 * Download tracking tools for Firefox MCP
 * Surfaces BiDi download events and controls download behavior
 */

import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { successResponse, errorResponse, jsonResponse } from '../utils/response-helpers.js';
import { outputDir } from '../utils/paths.js';
import { assertAllowedPath } from '../utils/save-output.js';
import { defineModule, defineToolHandler, type ToolDefinition } from './module.js';
import type { McpToolResponse } from '../types/common.js';

// Tool definitions
export const listDownloadsTool = {
  name: 'list_downloads',
  description: 'List downloads with status and file path.',
  annotations: {
    readOnlyHint: true,
  },
  inputSchema: {
    type: 'object',
    properties: {
      status: {
        type: 'string',
        enum: ['in_progress', 'complete', 'canceled'],
        description: 'Filter by status',
      },
      urlContains: {
        type: 'string',
        description: 'URL substring',
      },
      limit: {
        type: 'number',
        description: 'Max downloads (default: 50)',
      },
      format: {
        type: 'string',
        enum: ['text', 'json'],
        description: 'Output format (default: text)',
      },
    },
  },
} as const satisfies ToolDefinition;

export const clearDownloadsTool = {
  name: 'clear_downloads',
  description: 'Clear the tracked downloads buffer.',
  inputSchema: {
    type: 'object',
    properties: {},
  },
} as const satisfies ToolDefinition;

export const setDownloadBehaviorTool = {
  name: 'set_download_behavior',
  description:
    'Allow downloads into a folder, deny them, or reset to the default. Avoids the save dialog.',
  inputSchema: {
    type: 'object',
    properties: {
      behavior: {
        type: 'string',
        enum: ['allowed', 'denied', 'default'],
        description: 'What to do with downloads',
      },
      downloadFolder: {
        type: 'string',
        description: 'Folder for allowed downloads (default: ~/.firefox-mcp/output/downloads)',
      },
    },
    required: ['behavior'],
  },
} as const satisfies ToolDefinition;

// Tool handlers
export const handleListDownloads = defineToolHandler<typeof listDownloadsTool>(
  async function handleListDownloads(args): Promise<McpToolResponse> {
    const { status, urlContains, limit = 50, format = 'text' } = args;

    const { getFirefox } = await import('../index.js');
    const firefox = await getFirefox();
    let downloads = firefox.getDownloads();

    if (status) {
      downloads = downloads.filter((d) => d.status === status);
    }
    if (urlContains) {
      const needle = urlContains.toLowerCase();
      downloads = downloads.filter((d) => (d.url || '').toLowerCase().includes(needle));
    }

    downloads = downloads
      .sort((a, b) => (b.startTimestamp || 0) - (a.startTimestamp || 0))
      .slice(0, limit);

    if (format === 'json') {
      return jsonResponse(downloads);
    }

    if (downloads.length === 0) {
      return successResponse('No downloads tracked.');
    }

    const lines = downloads.map((d) => {
      const where = d.filepath ? ` -> ${d.filepath}` : '';
      return `[${d.status}] ${d.suggestedFilename || d.url}${where}`;
    });
    return successResponse(lines.join('\n'));
  },
  false
);

export const handleClearDownloads = defineToolHandler<typeof clearDownloadsTool>(
  async function handleClearDownloads(): Promise<McpToolResponse> {
    const { getFirefox } = await import('../index.js');
    const firefox = await getFirefox();
    firefox.clearDownloads();
    return successResponse('Downloads cleared.');
  },
  false
);

export const handleSetDownloadBehavior = defineToolHandler<typeof setDownloadBehaviorTool>(
  async function handleSetDownloadBehavior(args): Promise<McpToolResponse> {
    const { behavior, downloadFolder } = args;

    if (!behavior) {
      return errorResponse('behavior is required');
    }

    const { getFirefox } = await import('../index.js');
    const firefox = await getFirefox();

    if (behavior === 'allowed') {
      // Firefox resolves relative paths against its own process cwd, which is unrelated to the
      // server's when attaching to an already running browser, so only ever send an absolute path.
      let folder = join(outputDir(), 'downloads');
      if (downloadFolder) {
        folder = resolve(downloadFolder);
        await assertAllowedPath(downloadFolder, folder, 'downloadFolder');
      }
      await mkdir(folder, { recursive: true });
      await firefox.setDownloadBehavior('allowed', folder);
      return successResponse(`Download behavior set to 'allowed' (folder='${folder}').`);
    }

    await firefox.setDownloadBehavior(behavior);
    return successResponse(`Download behavior set to '${behavior}'.`);
  },
  false
);

export const module = defineModule({
  name: 'downloads',
  description: 'Monitor and manage file downloads.',
  tools: [
    [listDownloadsTool, handleListDownloads],
    [clearDownloadsTool, handleClearDownloads],
    [setDownloadBehaviorTool, handleSetDownloadBehavior],
  ],
});
