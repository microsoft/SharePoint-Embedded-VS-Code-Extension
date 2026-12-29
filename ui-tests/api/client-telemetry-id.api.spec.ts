/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { test, expect } from '@playwright/test';
import * as Graph from '@microsoft/microsoft-graph-client';
import {
    CLIENT_TELEMETRY_ID_HEADER,
    ClientTelemetryIdMiddleware,
    isSharePointEmbeddedGraphUrl,
} from '../../src/services/Graph/ClientTelemetryIdMiddleware';
import { REDACTED, redactHeaders } from '../../src/services/StorageExplorer/networkRedaction';
import { mockModuleFor } from '../helpers/mock/moduleStub';
import { installVscodeStub } from '../helpers/mock/vscodeStub';

// Must precede mockModuleFor, or the global stub shadows per-module mocks in a shared worker.
installVscodeStub();

const env = { isTelemetryEnabled: true };
const stored = new Map<string, unknown>();
let storageReady = true;
mockModuleFor('services/Graph/graphMiddleware.ts', 'vscode', { env });
mockModuleFor('services/installationId.ts', './StorageProvider', {
    StorageProvider: {
        get: () => {
            if (!storageReady) { throw new Error('not initialized'); }
            return {
                global: {
                    getValue: (key: string) => stored.get(key) ?? null,
                    setValue: async (key: string, value: unknown) => { stored.set(key, value); },
                },
            };
        },
    },
});
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { createGraphMiddlewareChain }: typeof import('../../src/services/Graph/graphMiddleware') =
    require('../../src/services/Graph/graphMiddleware');

const ID = '550e8400-e29b-41d4-a716-446655440000';
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

interface Sent { url: string; headers: Record<string, string> }

/** Real SDK chain with only the network handler replaced. */
function createClient(respond: (url: string) => Response): { client: Graph.Client; sent: Sent[] } {
    const sent: Sent[] = [];
    const chain = createGraphMiddlewareChain({ getAccessToken: async () => 'test-only-token' });
    chain[chain.length - 1] = {
        execute: async (context: Graph.Context) => {
            const url = String(context.request);
            sent.push({ url, headers: { ...(context.options as { headers: Record<string, string> }).headers } });
            context.response = respond(url);
        },
    };
    return { client: Graph.Client.initWithMiddleware({ middleware: chain }), sent };
}

const ok = (): Response => new Response('{"value":[]}', { status: 200, headers: { 'Content-Type': 'application/json' } });

test.beforeEach(() => {
    env.isTelemetryEnabled = true;
    storageReady = true;
    stored.clear();
});

for (const [url, expected] of [
    ['https://graph.microsoft.com/v1.0/storage/fileStorage/containerTypes', true],
    ['https://graph.microsoft.com/beta/storage/fileStorage/containers/c1?$select=id', true],
    ['https://graph.microsoft.com/v1.0/drives/b!x/root:/a.txt:/content', true],
    ['https://graph.microsoft.com/v1.0/drives', true],
    ['https://graph.microsoft.com/v1.0/applications', false],
    ['https://graph.microsoft.com/v1.0/me', false],
    ['https://graph.microsoft.com/v1.0/drivesomething', false],
    ['https://graph.microsoft.com.evil.test/v1.0/drives/x', false],
    ['http://graph.microsoft.com/v1.0/drives/x', false],
    ['https://contoso.sharepoint.com/_api/v2.0/drives/x/uploadSession', false],
    ['not a url', false],
] as [string, boolean][]) {
    test(`${expected ? 'sends' : 'withholds'} the ID for ${url}`, () => {
        expect(isSharePointEmbeddedGraphUrl(url)).toBe(expected);
    });
}

test('keeps one installation ID across requests and keeps the SDK headers', async () => {
    const { client, sent } = createClient(ok);
    await client.api('/storage/fileStorage/containerTypes').get();
    await client.api('/drives/d1/items/i1').get();

    expect(sent[0].headers[CLIENT_TELEMETRY_ID_HEADER]).toMatch(UUID_V4);
    expect(sent[1].headers[CLIENT_TELEMETRY_ID_HEADER]).toBe(sent[0].headers[CLIENT_TELEMETRY_ID_HEADER]);
    expect(sent[0].headers.Authorization).toBe('Bearer test-only-token');
});

test('does not follow a redirect to a pre-authenticated download URL', async () => {
    const download = 'https://contoso.sharepoint.com/_layouts/15/download.aspx?tempauth=x';
    const { client, sent } = createClient((url) => url === download
        ? ok()
        : new Response(null, { status: 302, headers: { Location: download } }));
    await client.api('/drives/d1/items/i1/content').get();

    expect(sent.map((request) => request.url)).toEqual([expect.stringContaining('/drives/d1/items/i1/content'), download]);
    expect(sent[0].headers[CLIENT_TELEMETRY_ID_HEADER]).toMatch(UUID_V4);
    expect(Object.keys(sent[1].headers)).not.toContain(CLIENT_TELEMETRY_ID_HEADER);
});

test('sends nothing, and creates no ID, when VS Code telemetry is off', async () => {
    env.isTelemetryEnabled = false;
    const { client, sent } = createClient(ok);
    await client.api('/storage/fileStorage/containerTypes').get();

    expect(Object.keys(sent[0].headers)).not.toContain(CLIENT_TELEMETRY_ID_HEADER);
    expect(stored.size).toBe(0);
});

test('honours telemetry being turned off after the client was created', async () => {
    const { client, sent } = createClient(ok);
    await client.api('/drives/d1').get();
    env.isTelemetryEnabled = false;
    await client.api('/drives/d1').get();

    expect(sent[0].headers[CLIENT_TELEMETRY_ID_HEADER]).toMatch(UUID_V4);
    expect(Object.keys(sent[1].headers)).not.toContain(CLIENT_TELEMETRY_ID_HEADER);
});

test('a storage failure does not fail the Graph request', async () => {
    storageReady = false;
    const { client, sent } = createClient(ok);
    await expect(client.api('/drives/d1').get()).resolves.toEqual({ value: [] });
    expect(Object.keys(sent[0].headers)).not.toContain(CLIENT_TELEMETRY_ID_HEADER);
});

test('replaces a caller-supplied value whatever its casing', async () => {
    const middleware = new ClientTelemetryIdMiddleware(() => ID);
    const context = {
        request: 'https://graph.microsoft.com/v1.0/drives/d1',
        options: { headers: { 'spe-client-telemetry-id': 'spoofed' } },
    } as unknown as Graph.Context;
    await middleware.execute(context);
    expect((context.options as { headers: unknown }).headers).toEqual({ [CLIENT_TELEMETRY_ID_HEADER]: ID });
});

test('is redacted from the network drawer and HAR export', () => {
    expect(redactHeaders({ [CLIENT_TELEMETRY_ID_HEADER]: ID })).toEqual({ [CLIENT_TELEMETRY_ID_HEADER]: REDACTED });
});
