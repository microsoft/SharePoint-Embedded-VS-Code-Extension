/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { expect, test } from '@playwright/test';
import type { Uri } from 'vscode';
import type { StorageExplorerReadiness } from '../../src/services/StorageExplorer/protocol';
import { installVscodeStub } from '../helpers/mock/vscodeStub';
import { mockModuleFor } from '../helpers/mock/moduleStub';

const vscode = installVscodeStub();
const parent = 'services/UriHandler.ts';
const tenantId = '11111111-1111-4111-8111-111111111111';
const containerTypeId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const containerId = 'b!linked-container+opaque=';
const effects: string[] = [];
const warnings: string[] = [];
const errors: string[] = [];
const opens: unknown[][] = [];
let currentTenant: string | undefined;
let signInResult: string | undefined;
let choice: string | undefined;
let found = true;
let readiness: StorageExplorerReadiness = 'ready';

const item = {
    containerType: { id: containerTypeId, name: 'Linked content' },
    registration: { id: containerTypeId },
    get storageExplorerReadiness(): StorageExplorerReadiness { return readiness; },
};

mockModuleFor(parent, './AuthenticationState', {
    AuthenticationState: {
        isSignedIn: async () => !!currentTenant,
        getCurrentAccountSync: () => currentTenant ? { tenantId: currentTenant } : undefined,
        signInToTenant: async (target: string) => {
            effects.push(`signIn:${target}`);
            currentTenant = signInResult;
            return currentTenant ? { tenantId: currentTenant } : undefined;
        },
        signOut: async () => { effects.push('signOut'); currentTenant = undefined; },
    },
});
mockModuleFor(parent, 'views/treeview/development/DevelopmentTreeViewProvider', {
    DevelopmentTreeViewProvider: {
        getInstance: () => ({
            refresh: () => effects.push('refresh'),
            revealContainerType: async (id: string) => { effects.push(`reveal:${id}`); return found; },
            findContainerType: async (id: string) => { effects.push(`find:${id}`); return found ? item : undefined; },
        }),
    },
});
mockModuleFor(parent, 'views/StorageExplorer/StorageExplorerPanel', {
    StorageExplorerPanel: { open: async (...args: unknown[]) => { opens.push(args); } },
});

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { SpeUriHandler } = require('../../src/services/UriHandler') as typeof import('../../src/services/UriHandler');

async function open(query = `action=open&view=storage&containerId=${encodeURIComponent(containerId)}`, path = `/${tenantId}/${containerTypeId}`): Promise<void> {
    await new SpeUriHandler().handleUri({ path, query } as Uri);
}

test.beforeEach(() => {
    effects.length = warnings.length = errors.length = opens.length = 0;
    currentTenant = signInResult = tenantId;
    choice = 'Switch';
    found = true;
    readiness = 'ready';
    vscode.window.showInformationMessage = async () => choice;
    vscode.window.showWarningMessage = async message => { warnings.push(message); return undefined; };
    vscode.window.showErrorMessage = async message => { errors.push(message); return undefined; };
});

test('opens the requested container with the tree-resolved registration and readiness', async () => {
    await open();
    expect(effects).toEqual(['refresh', `find:${containerTypeId}`]);
    expect(opens).toEqual([[item.containerType, item.registration, 'ready', containerId]]);
    expect(warnings).toEqual([]);
    expect(errors).toEqual([]);
});

test('accepts case-insensitive GUIDs without switching accounts or missing the type', async () => {
    await open(undefined, `/${tenantId.toUpperCase()}/${containerTypeId.toUpperCase()}`);
    expect(effects).toEqual(['refresh', `find:${containerTypeId}`]);
    expect(opens).toHaveLength(1);
});

test('retains tree-only links and bare focus redirects', async () => {
    await open('action=open');
    expect(effects).toEqual(['refresh', `reveal:${containerTypeId}`]);
    expect(opens).toEqual([]);
    effects.length = 0;
    await open('', '/');
    expect(effects).toEqual([]);
    expect(warnings).toEqual([]);
});

test('signs into the target tenant before resolving or opening content', async () => {
    currentTenant = undefined;
    await open();
    expect(effects).toEqual([`signIn:${tenantId}`, 'refresh', `find:${containerTypeId}`]);
    expect(opens).toHaveLength(1);
});

test('switches tenants only after confirmation', async () => {
    currentTenant = '33333333-3333-3333-3333-333333333333';
    choice = 'Cancel';
    await open();
    expect(effects).toEqual([]);
    expect(opens).toEqual([]);
    choice = 'Switch';
    await open();
    expect(effects).toEqual(['signOut', `signIn:${tenantId}`, 'refresh', `find:${containerTypeId}`]);
    expect(opens).toHaveLength(1);
});

for (const result of [undefined, '33333333-3333-3333-3333-333333333333']) {
    test(`does not open content after cancelled or wrong-tenant sign-in (${result})`, async () => {
        currentTenant = undefined;
        signInResult = result;
        await open();
        expect(effects).toEqual([`signIn:${tenantId}`]);
        expect(opens).toEqual([]);
    });
}

for (const blocked of ['unregistered', 'billingBlocked', 'missingPermissions'] as const) {
    test(`preserves ${blocked} readiness instead of assuming the linked resource is ready`, async () => {
        readiness = blocked;
        await open();
        expect(opens[0][2]).toBe(blocked);
    });
}

test('reports an unavailable container type without opening a panel', async () => {
    found = false;
    await open();
    expect(opens).toEqual([]);
    expect(warnings).toEqual(['Container type not found or you do not have access.']);
});

test('opens Storage Explorer at the container list when containerId is omitted', async () => {
    await open('action=open&view=storage');
    expect(effects).toEqual(['refresh', `find:${containerTypeId}`]);
    expect(opens).toEqual([[item.containerType, item.registration, 'ready', undefined]]);
    expect(warnings).toEqual([]);
});

for (const query of [
    'action=open&view=storage&containerId=',
    'action=open&view=other&containerId=valid',
    'action=open&containerId=valid',
    `action=open&view=storage&containerId=${encodeURIComponent('../another-resource')}`,
    `action=open&view=storage&containerId=${encodeURIComponent('%2Fanother-resource')}`,
]) {
    test(`rejects invalid storage links before auth or Graph: ${query}`, async () => {
        await open(query);
        expect(effects).toEqual([]);
        expect(opens).toEqual([]);
        expect(warnings).toEqual(['Invalid SharePoint Embedded link format.']);
    });
}

test('rejects invalid storage-link tenant and container-type identifiers', async () => {
    for (const path of [`/not-a-tenant/${containerTypeId}`, `/${tenantId}/not-a-type`, `/${tenantId}/${containerTypeId}/extra`]) {
        await open(undefined, path);
    }
    expect(effects).toEqual([]);
    expect(opens).toEqual([]);
    expect(warnings).toHaveLength(3);
});
