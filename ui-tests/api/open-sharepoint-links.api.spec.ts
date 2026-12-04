/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { expect, test } from '@playwright/test';
import sinon from 'sinon';
import { mockModuleFor } from '../helpers/mock/moduleStub';
import { installVscodeStub } from '../helpers/mock/vscodeStub';

const vscode = installVscodeStub();
const parent = 'commands/Tenant/OpenSharePointLinks.ts';
const responses: Record<string, unknown> = {};
const requested: string[] = [];
let tenantId = 'tenant-1';

const client = {
    api: (path: string) => ({
        select: () => ({
            get: async () => {
                requested.push(path);
                const value = responses[path];
                if (value instanceof Error) { throw value; }
                return value;
            }
        })
    })
};

mockModuleFor(parent, 'services/Graph/GraphProvider', { GraphProvider: { getInstance: () => ({ client }) } });
mockModuleFor(parent, 'services/AuthenticationState', {
    AuthenticationState: { getCurrentAccountSync: () => ({ tenantId }) }
});

const opened: string[] = [];
// `import * as vscode` copies the stub's properties when the module loads, so add env first.
(vscode as any).env = { openExternal: async (uri: unknown) => { opened.push(String(uri)); return true; } };

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { toAdminUrl, OpenSharePointAdminCenter, OpenSharePointSite } = require('../../src/commands/Tenant/OpenSharePointLinks') as typeof import('../../src/commands/Tenant/OpenSharePointLinks');

test.beforeEach(() => {
    for (const key of Object.keys(responses)) { delete responses[key]; }
    requested.length = opened.length = 0;
});

test.afterEach(() => sinon.restore());

test('derives the admin center from the root site host, including sovereign clouds', () => {
    expect(toAdminUrl('https://contoso.sharepoint.com')).toBe('https://contoso-admin.sharepoint.com');
    expect(toAdminUrl('https://contoso.sharepoint.us')).toBe('https://contoso-admin.sharepoint.us');
});

test('opens the site and admin center from Graph\'s root site', async () => {
    tenantId = 'tenant-root-site';
    responses['/sites/root'] = { webUrl: 'https://fabrikam.sharepoint.com/' };

    await OpenSharePointSite.run();
    await OpenSharePointAdminCenter.run();

    expect(opened).toEqual(['https://fabrikam.sharepoint.com', 'https://fabrikam-admin.sharepoint.com']);
    expect(requested).toEqual(['/sites/root']);
});

test('falls back to the initial onmicrosoft.com domain, not a custom sign-in domain', async () => {
    tenantId = 'tenant-fallback';
    responses['/sites/root'] = new Error('Forbidden');
    responses['/organization'] = {
        value: [{ verifiedDomains: [
            { name: 'contoso.com', isInitial: false },
            { name: 'contosodev.onmicrosoft.com', isInitial: true }
        ] }]
    };

    await OpenSharePointAdminCenter.run();

    expect(opened).toEqual(['https://contosodev-admin.sharepoint.com']);
});

test('reports an error instead of opening a guessed address', async () => {
    tenantId = 'tenant-unknown';
    responses['/sites/root'] = new Error('Forbidden');
    responses['/organization'] = new Error('Forbidden');
    const error = sinon.stub(vscode.window, 'showErrorMessage').resolves(undefined);

    await OpenSharePointSite.run();

    expect(opened).toEqual([]);
    sinon.assert.calledOnce(error);
});
