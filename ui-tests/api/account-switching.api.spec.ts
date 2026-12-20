/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { expect } from '@playwright/test';
import type { AuthenticationGetSessionOptions, AuthenticationSession, AuthenticationSessionAccountInformation, InputBoxOptions, QuickPickItem } from 'vscode';
import type { ContainerType } from '../../src/models/schemas';
import type { AuthenticatedAccount } from '../../src/services/AuthenticationState';
import { LocalStorageService } from '../../src/services/StorageProvider';
import { TestMemento } from '../../src/test/TestMemento';
import { mockModuleFor } from '../helpers/mock/moduleStub';
import { test } from '../helpers/mock/vscodeAuthFixture';
import { installVscodeStub } from '../helpers/mock/vscodeStub';

const vscode = installVscodeStub();
const storage = new LocalStorageService(new TestMemento());
const east = 'a1111111-1111-4111-8111-111111111111';
const west = 'b2222222-2222-4222-8222-222222222222';
const alex = { id: 'alex', label: 'alex@example.test' };
const morgan = { id: 'morgan', label: 'morgan@example.test' };
const sam = { id: 'sam', label: 'sam@example.test' };
let accounts: AuthenticationSessionAccountInformation[];
let session: AuthenticationSession | undefined;
let input: string | undefined;
let sortChoice: string | undefined;
let pickerItems: readonly (QuickPickItem & { order: string })[] = [];
const errors: string[] = [];
const requests: { provider: string; scopes: readonly string[]; options: AuthenticationGetSessionOptions }[] = [];
let listContainerTypes: () => Promise<ContainerType[]>;

mockModuleFor('views/treeview/development/DevelopmentTreeViewProvider.ts', '/GraphProvider', {
    GraphProvider: { getInstance: () => ({ containerTypes: { list: listContainerTypes } }) },
});
mockModuleFor('views/treeview/development/DevelopmentTreeViewProvider.ts', './ContainerTypesTreeItem', {
    ContainerTypesTreeItem: class extends vscode.TreeItem {
        public constructor(types: ContainerType[]) { super(types[0].name); }
    },
});
mockModuleFor('views/treeview/development/DevelopmentTreeViewProvider.ts', './ContainerTypeTreeItem', {
    ContainerTypeTreeItem: vscode.TreeItem,
});
mockModuleFor('services/Auth/GraphAuthProvider.ts', '../../client', { clientId: 'test-client' });
mockModuleFor('services/Auth/ARMAuthProvider.ts', '../../client', { clientId: 'test-client' });
mockModuleFor('services/Auth/GraphAuthProvider.ts', '../Graph/GraphProvider', {});
mockModuleFor('services/Auth/AccountDirectory.ts', '../StorageProvider', { StorageProvider: { get: () => ({ global: storage }) } });
mockModuleFor('commands/Accounts/EditAccountLabel.ts', 'vscode', {
    ...vscode,
    window: { ...vscode.window, showInputBox: async (_options: InputBoxOptions) => input },
});
mockModuleFor('commands/Accounts/SortAccounts.ts', 'vscode', {
    ...vscode,
    window: {
        ...vscode.window,
        showQuickPick: async <T extends QuickPickItem & { order: string }>(items: readonly T[]) => {
            pickerItems = items;
            return items.find(item => item.order === sortChoice);
        },
    },
});
mockModuleFor('commands/Accounts/SwitchAccount.ts', 'vscode', {
    ...vscode,
    window: { ...vscode.window, showErrorMessage: async (message: string) => { errors.push(message); } },
});
mockModuleFor('commands/Accounts/SignOut.ts', 'vscode', {
    ...vscode,
    window: {
        ...vscode.window,
        showInformationMessage: async () => 'OK',
        showErrorMessage: async (message: string) => { errors.push(message); },
    },
});
mockModuleFor('commands/Accounts/SignOut.ts', '../../services/TelemetryProvider', {
    TelemetryProvider: { instance: { send: () => undefined } },
});

/* eslint-disable @typescript-eslint/no-var-requires -- load the extension host code after installing VS Code mocks */
const { AccountDirectory }: typeof import('../../src/services/Auth/AccountDirectory') = require('../../src/services/Auth/AccountDirectory');
const { AuthenticationState }: typeof import('../../src/services/AuthenticationState') = require('../../src/services/AuthenticationState');
const { AccountTreeViewProvider }: typeof import('../../src/views/treeview/account/AccountTreeViewProvider') = require('../../src/views/treeview/account/AccountTreeViewProvider');
const { DevelopmentTreeViewProvider }: typeof import('../../src/views/treeview/development/DevelopmentTreeViewProvider') = require('../../src/views/treeview/development/DevelopmentTreeViewProvider');
const { CancelSignIn }: typeof import('../../src/commands/Accounts/CancelSignIn') = require('../../src/commands/Accounts/CancelSignIn');
const { SignOut }: typeof import('../../src/commands/Accounts/SignOut') = require('../../src/commands/Accounts/SignOut');
const { SwitchAccount }: typeof import('../../src/commands/Accounts/SwitchAccount') = require('../../src/commands/Accounts/SwitchAccount');
const { EditAccountLabel }: typeof import('../../src/commands/Accounts/EditAccountLabel') = require('../../src/commands/Accounts/EditAccountLabel');
const { SortAccounts }: typeof import('../../src/commands/Accounts/SortAccounts') = require('../../src/commands/Accounts/SortAccounts');
const { GraphAuthProvider }: typeof import('../../src/services/Auth/GraphAuthProvider') = require('../../src/services/Auth/GraphAuthProvider');
/* eslint-enable @typescript-eslint/no-var-requires */

function accountInTenant(account: AuthenticationSessionAccountInformation, tenantId: string): AuthenticatedAccount {
    return { id: account.id, username: account.label, tenantId, domain: 'example' };
}

function sessionInTenant(account: AuthenticationSessionAccountInformation, tenantId: string): AuthenticationSession {
    const claims = Buffer.from(JSON.stringify({ tid: tenantId })).toString('base64url');
    return { id: 'test-session', account, scopes: [], accessToken: `e30.${claims}.test` };
}

const showActiveRow = { onSignIn: () => AccountTreeViewProvider.getInstance().m365AccountNode.showReady() };

async function rows() {
    return (await AccountTreeViewProvider.getInstance().getChildren()) ?? [];
}

async function rowFor(username: string, tenantId?: string) {
    const row = (await rows()).find(item => item.label === username && (!tenantId || item.tooltip?.toString().includes(tenantId)));
    if (!row) { throw new Error(`Account row not shown: ${username}`); }
    return row;
}

async function clickAccount(username: string, tenantId?: string): Promise<void> {
    const row = await rowFor(username, tenantId);
    expect(row.command?.command).toBe('spe.switchAccount');
    await SwitchAccount.run(row.command?.arguments?.[0]);
}

test.beforeEach(async ({ mockMicrosoftAuth }) => {
    accounts = [alex, morgan];
    session = undefined;
    input = undefined;
    sortChoice = undefined;
    pickerItems = [];
    errors.length = 0;
    requests.length = 0;
    mockMicrosoftAuth({
        getAccounts: async provider => {
            expect(provider).toBe('microsoft');
            return accounts;
        },
        getSession: async (provider, scopes, options) => {
            requests.push({ provider, scopes, options });
            return session;
        },
    });
    for (const key of storage.getAllKeys()) { await storage.setValue(key, undefined); }
    AccountTreeViewProvider.getInstance(); // subscribe the row before simulating dev-tree readiness
    AuthenticationState.subscribe(showActiveRow);
});

test.afterEach(async () => {
    await AuthenticationState.signOut();
    AuthenticationState.unsubscribe(showActiveRow);
    AccountTreeViewProvider.resetInstance();
});

test('Account load includes the restored account, historic tenants of reported accounts and every reported Microsoft account', async () => {
    await AccountDirectory.getInstance().remember(accountInTenant(alex, west));
    await AccountDirectory.getInstance().remember(accountInTenant(sam, west));
    session = sessionInTenant(alex, east);
    await AuthenticationState.initialize();

    const items = await rows();
    expect(items[0]).toMatchObject({ label: alex.label, description: east, contextValue: 'signedinM365' });
    // Only the signed-in row gets the green check and the "Signed in" tooltip.
    expect(items[0].iconPath).toMatchObject({ id: 'pass-filled', color: { id: 'testing.iconPassed' } });
    expect(items[0].tooltip?.toString().split('\n')[0]).toBe('Signed in');
    expect(items.slice(1).every(item => (item.iconPath as { id?: string } | undefined)?.id === 'account')).toBe(true);
    expect(items.slice(1).map(item => [item.label, item.description])).toEqual(expect.arrayContaining([
        [alex.label, west], [morgan.label, ''],
    ]));
    // sam has a saved tenant, but VS Code no longer reports the account, so it is not listed.
    expect(items.map(item => item.label)).not.toContain(sam.label);
    expect(items).toHaveLength(3);

    // Adding the account back to VS Code restores its saved tenant without signing in again.
    accounts = [alex, morgan, sam];
    expect((await rows()).map(item => [item.label, item.description])).toContainEqual([sam.label, west]);
});

test('a Microsoft account without a tenant is listed by admin UPN and learns its tenant on the first click', async () => {
    const unknownRow = await rowFor(morgan.label);
    expect(unknownRow).toMatchObject({ label: morgan.label, description: '', tooltip: `Admin: ${morgan.label}` });
    input = '  QA / West #2  ';
    await EditAccountLabel.run(unknownRow);

    session = sessionInTenant(morgan, west);
    await clickAccount(morgan.label);

    expect(errors).toEqual([]);
    expect(requests).toEqual([{
        provider: 'microsoft',
        scopes: ['VSCODE_CLIENT_ID:test-client', 'VSCODE_TENANT:common', 'offline_access', 'https://graph.microsoft.com/.default'],
        options: { createIfNone: true, account: morgan },
    }]);
    expect(AuthenticationState.getCurrentAccountSync()).toMatchObject({ id: morgan.id, tenantId: west });
    const learnedRows = (await rows()).filter(item => item.label === morgan.label);
    expect(learnedRows).toHaveLength(1);
    expect(learnedRows[0]).toMatchObject({ contextValue: 'signedinM365', tooltip: expect.stringContaining(west) });
    expect(AccountDirectory.getInstance().list(accounts)).toContainEqual({
        id: morgan.id, username: morgan.label, tenantId: west, label: input,
    });

    session = sessionInTenant(morgan, east);
    await expect(GraphAuthProvider.getInstance().getToken([], false)).rejects.toThrow('did not return the requested tenant');
});

test('clicking another tenant of the same administrator changes the active Graph session', async () => {
    await AccountDirectory.getInstance().remember(accountInTenant(alex, west));
    session = sessionInTenant(alex, east);
    await AuthenticationState.initialize();
    session = sessionInTenant(alex, west);
    await clickAccount(alex.label, west);

    expect(errors).toEqual([]);
    expect(requests[1].options.account).toEqual(alex);
    expect(requests[1].scopes).toContain(`VSCODE_TENANT:${west}`);
    expect(AuthenticationState.getCurrentAccountSync()?.tenantId).toBe(west);
    expect(GraphAuthProvider.getInstance().getCurrentSession()).toBe(session);
    await GraphAuthProvider.getInstance().getToken([], false);
    expect(requests[2].scopes).toContain(`VSCODE_TENANT:${west}`);
    expect(requests[2].options.account).toEqual(alex);
    expect((await rows())[0]).toMatchObject({ label: alex.label, description: west, contextValue: 'signedinM365' });
});

test('cancelling a switch during tree loading lets another account take over before the old load finishes', async () => {
    let markOldLoadStarted!: () => void;
    const oldLoadStarted = new Promise<void>(resolve => { markOldLoadStarted = resolve; });
    let finishOldLoad!: (types: ContainerType[]) => void;
    const oldLoad = new Promise<ContainerType[]>(resolve => { finishOldLoad = resolve; });
    const oldType: ContainerType = { id: 'old', name: 'Old tenant data', owningAppId: east, billingClassification: 'standard', billingStatus: 'valid' };
    const replacementType: ContainerType = { ...oldType, id: 'replacement', name: 'Replacement tenant data', owningAppId: west };
    listContainerTypes = () => {
        if (AuthenticationState.getCurrentAccountSync()?.id === alex.id) {
            markOldLoadStarted();
            return oldLoad;
        }
        return Promise.resolve([replacementType]);
    };

    const devTree = DevelopmentTreeViewProvider.getInstance();
    const listener = devTree.createAuthStateListener(showActiveRow.onSignIn);
    AuthenticationState.unsubscribe(showActiveRow);
    AuthenticationState.subscribe(listener);
    session = sessionInTenant(alex, east);
    const originalSwitch = clickAccount(alex.label);
    try {
        await oldLoadStarted;
        const staleTreeRequest = devTree.getChildren();
        const signedInPublications = () => vscode.executed.filter(({ command, args }) =>
            command === 'setContext' && (args[0] === 'spe:isLoggedIn' || args[0] === 'spe:isAdmin') && args[1] === true
        );
        const publicationsBeforeCancel = signedInPublications();

        await CancelSignIn.run();
        expect(AuthenticationState.isSigningIn()).toBe(false);
        expect(AuthenticationState.getCurrentAccountSync()).toBeUndefined();
        expect(GraphAuthProvider.getInstance().getCurrentSession()).toBeUndefined();
        expect((await rowFor(morgan.label)).contextValue).not.toBe('signedinM365');
        expect(signedInPublications()).toEqual(publicationsBeforeCancel);

        const replacementSession = sessionInTenant(morgan, west);
        session = replacementSession;
        await clickAccount(morgan.label);
        expect((await rows())[0]).toMatchObject({ label: morgan.label, description: west, contextValue: 'signedinM365' });
        expect((await devTree.getChildren()).map(item => item.label)).toEqual([replacementType.name]);
        const replacementPublications = signedInPublications();
        expect(replacementPublications.slice(publicationsBeforeCancel.length)).toContainEqual({
            command: 'setContext', args: ['spe:isLoggedIn', true],
        });

        finishOldLoad([oldType]);
        await originalSwitch;
        expect((await staleTreeRequest).map(item => item.label)).toEqual([replacementType.name]);
        expect(signedInPublications()).toEqual(replacementPublications);
        expect(AuthenticationState.getCurrentAccountSync()).toMatchObject({ id: morgan.id, tenantId: west });
        expect(GraphAuthProvider.getInstance().getCurrentSession()).toBe(replacementSession);
        expect((await rows())[0]).toMatchObject({ label: morgan.label, description: west, contextValue: 'signedinM365' });
        expect(errors).toEqual([]);
    } finally {
        finishOldLoad([oldType]);
        await originalSwitch;
        AuthenticationState.unsubscribe(listener);
        DevelopmentTreeViewProvider.resetInstance();
    }
});

for (const stage of ['Microsoft authentication', 'development tree loading'] as const) {
    test(`confirmed sign-out prevents a row switch waiting on ${stage} from restoring sign-in`, async ({ mockMicrosoftAuth }) => {
        let markPending!: () => void;
        const pending = new Promise<void>(resolve => { markPending = resolve; });
        let release!: () => void;
        const gate = new Promise<void>(resolve => { release = resolve; });
        const pause = async () => {
            markPending();
            await gate;
        };
        const requestedSession = sessionInTenant(alex, east);
        mockMicrosoftAuth({
            getAccounts: async () => accounts,
            getSession: async (_provider, _scopes, options) => {
                if (stage === 'Microsoft authentication' && options.createIfNone) { await pause(); }
                // VS Code can still offer this session after local sign-out.
                return requestedSession;
            },
        });
        listContainerTypes = async () => {
            if (stage === 'development tree loading') { await pause(); }
            return [];
        };

        const devTree = DevelopmentTreeViewProvider.getInstance();
        const listener = devTree.createAuthStateListener(showActiveRow.onSignIn);
        AuthenticationState.unsubscribe(showActiveRow);
        AuthenticationState.subscribe(listener);
        const originalSwitch = clickAccount(alex.label);
        try {
            await pending;
            expect(AuthenticationState.isSigningIn()).toBe(true);
            const beforeSignOut = vscode.executed.length;
            await SignOut.run();
            expect(AuthenticationState.getCurrentAccountSync()).toBeUndefined();
            expect(GraphAuthProvider.getInstance().getCurrentSession()).toBeUndefined();

            release();
            await originalSwitch;
            // Cancellation can settle the command before the provider's late result.
            await new Promise<void>(resolve => setImmediate(resolve));
            const contextWrites = vscode.executed.slice(beforeSignOut)
                .filter(({ command }) => command === 'setContext').map(({ args }) => args);
            expect(contextWrites).toContainEqual(['spe:isLoggingIn', false]);
            expect(contextWrites).toContainEqual(['spe:isLoggedIn', false]);
            expect(contextWrites).not.toContainEqual(['spe:isLoggedIn', true]);
            expect(contextWrites).not.toContainEqual(['spe:isAdmin', true]);
            expect(await devTree.getChildren()).toEqual([]);
            expect(AuthenticationState.isSigningIn()).toBe(false);
            expect(AuthenticationState.getCurrentAccountSync()).toBeUndefined();
            expect(GraphAuthProvider.getInstance().getCurrentSession()).toBeUndefined();
            expect((await rows()).some(row => row.contextValue === 'signedinM365' || row.contextValue === 'signingInM365')).toBe(false);
            expect(errors).toEqual([]);
        } finally {
            release();
            await originalSwitch;
            AuthenticationState.unsubscribe(listener);
            DevelopmentTreeViewProvider.resetInstance();
        }
    });
}

for (const mismatch of ['account', 'tenant'] as const) {
    test(`a session for the wrong ${mismatch} is rejected rather than activated`, async () => {
        await AccountDirectory.getInstance().remember(accountInTenant(alex, west));
        session = mismatch === 'account' ? sessionInTenant(morgan, west) : sessionInTenant(alex, east);
        await clickAccount(alex.label, west);

        expect(errors).toEqual([expect.stringContaining(`did not return the requested ${mismatch}`)]);
        expect(AuthenticationState.getCurrentAccountSync()).toBeUndefined();
        expect(GraphAuthProvider.getInstance().getCurrentSession()).toBeUndefined();
    });
}

test('Sort Accounts orders rows by admin or label, marks the current order, and labels can be cleared', async () => {
    input = 'Zulu';
    await EditAccountLabel.run(await rowFor(alex.label));
    input = 'Alpha';
    await EditAccountLabel.run(await rowFor(morgan.label));

    sortChoice = 'label';
    await SortAccounts.run();
    expect(pickerItems.find(item => item.order === 'admin')?.description).toBe('Current');
    expect((await rows()).map(item => item.label)).toEqual([morgan.label, alex.label]);
    sortChoice = 'admin';
    await SortAccounts.run();
    expect(pickerItems.find(item => item.order === 'label')?.description).toBe('Current');
    expect((await rows()).map(item => item.label)).toEqual([alex.label, morgan.label]);
    sortChoice = undefined; // Escape keeps the current order.
    await SortAccounts.run();
    expect(AccountTreeViewProvider.getInstance().sortOrder).toBe('admin');

    input = undefined;
    await EditAccountLabel.run(await rowFor(alex.label));
    expect((await rowFor(alex.label)).description).toBe('Zulu');
    input = '';
    await EditAccountLabel.run(await rowFor(alex.label));
    expect((await rowFor(alex.label)).description).toBe('');
});

test('a restarted directory and tree retain per-tenant and tenantless labels independently of sort', async () => {
    const directory = AccountDirectory.getInstance();
    await directory.remember(accountInTenant(alex, east));
    await directory.remember(accountInTenant(alex, west));
    input = 'East test';
    await EditAccountLabel.run(await rowFor(alex.label, east));
    input = 'West test';
    await EditAccountLabel.run(await rowFor(alex.label, west));
    input = 'Unassigned';
    await EditAccountLabel.run(await rowFor(morgan.label));
    sortChoice = 'label';
    await SortAccounts.run();

    const restored = new AccountDirectory(storage).list(accounts);
    expect(restored).toEqual(expect.arrayContaining([
        { id: alex.id, username: alex.label, tenantId: east, label: 'East test' },
        { id: alex.id, username: alex.label, tenantId: west, label: 'West test' },
        { id: morgan.id, username: morgan.label, label: 'Unassigned' },
    ]));
    expect(restored).toHaveLength(3);
    AccountTreeViewProvider.resetInstance();
    expect((await rows()).map(item => item.description)).toEqual(expect.arrayContaining([
        `East test | ${east}`, `West test | ${west}`, 'Unassigned',
    ]));
});
