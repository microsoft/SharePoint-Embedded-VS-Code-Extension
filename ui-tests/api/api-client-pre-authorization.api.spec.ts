/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { expect, test } from '@playwright/test';
import sinon from 'sinon';
import { mockModuleFor } from '../helpers/mock/moduleStub';
import { installVscodeStub } from '../helpers/mock/vscodeStub';

const vscode = installVscodeStub();
const parent = 'commands/App/Postman/PreAuthorizeApiClient.ts';
const appId = '00000000-0000-4000-8000-000000000001';
const objectId = '00000000-0000-4000-8000-000000000002';
const tenantId = '00000000-0000-4000-8000-000000000003';
const graph = '00000003-0000-0000-c000-000000000000';
const allScopeIds = [
    '085ca537-6565-41c2-aca7-db852babc212',
    '8e6ec84c-5fcd-4cc7-ac8a-2296efc0ed9b',
    'c319a7df-930e-44c0-a43b-7e5e9c7f4f24',
    'df85f4d6-205c-4ac5-a5ea-6bf408dba283',
    '7427e0e9-2fba-42fe-b0c0-848c9e6a8182',
];
const consentScopes = [
    'https://graph.microsoft.com/FileStorageContainer.Selected',
    'https://graph.microsoft.com/FileStorageContainerType.Manage.All',
    'https://graph.microsoft.com/FileStorageContainerTypeReg.Manage.All',
    'https://graph.microsoft.com/Files.Read.All',
    'offline_access',
];
const fscRole = { id: '40dc41bc-0f7e-42ff-89bd-d9516947e474', type: 'Role' };
const applications = { get: sinon.stub(), update: sinon.stub() };
const listenForAdminConsent = sinon.stub();
const stored = new Map<string, unknown>();

mockModuleFor(parent, 'services/Graph/GraphProvider', {
    GraphProvider: { getInstance: () => ({ applications }) }
});
mockModuleFor(parent, 'services/StorageProvider', {
    StorageProvider: {
        get: () => ({
            global: {
                getValue: (key: string) => stored.get(key),
                setValue: async (key: string, value: unknown) => { stored.set(key, value); }
            }
        })
    }
});
mockModuleFor(parent, 'utils/AdminConsentHelper', { AdminConsentHelper: { listenForAdminConsent } });
const progressEvents: string[] = [];
mockModuleFor(parent, 'views/notifications/ProgressWaitNotification', {
    ProgressWaitNotification: class {
        public show() { progressEvents.push('show'); }
        public hide() { progressEvents.push('hide'); }
    }
});

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { preAuthorizeApiClient, preAuthorizedKey, consentTiming } = require('../../src/commands/App/Postman/PreAuthorizeApiClient') as typeof import('../../src/commands/App/Postman/PreAuthorizeApiClient');

function appWith(scopeIds: string[], redirects: string[] = ['http://localhost/redirect']) {
    return {
        id: objectId,
        appId,
        web: { redirectUris: redirects, implicitGrantSettings: { enableIdTokenIssuance: false } },
        requiredResourceAccess: [{
            resourceAppId: graph,
            resourceAccess: [fscRole, ...scopeIds.map(id => ({ id, type: 'Scope' }))]
        }]
    };
}

test.beforeEach(() => {
    stored.clear();
    progressEvents.length = 0;
    // maxWaitMs is generous because Windows timers resolve to ~15 ms; polling stops once the app is ready.
    Object.assign(consentTiming, { pollIntervalMs: 1, maxWaitMs: 2000, settleMs: 1, maxAttempts: 3 });
    applications.get.reset();
    applications.update.reset();
    applications.update.resolves();
    listenForAdminConsent.reset();
    listenForAdminConsent.resolves(true);
});

test.afterEach(() => sinon.restore());

test('lists every collection scope once, keeps existing grants, and consents to exactly those scopes', async () => {
    applications.get.resolves(appWith([allScopeIds[0]], ['https://oauth.pstmn.io/v1/callback']));
    sinon.stub(vscode.window, 'showInformationMessage').resolves('Grant consent');

    await preAuthorizeApiClient(appId, 'Trial1', tenantId);

    sinon.assert.calledOnce(applications.update);
    const [id, updates] = applications.update.firstCall.args;
    expect(id).toBe(objectId);
    const access = updates.requiredResourceAccess.find((r: any) => r.resourceAppId === graph).resourceAccess;
    expect(access).toContainEqual(fscRole);
    for (const scope of allScopeIds) {
        expect(access.filter((a: any) => a.id === scope && a.type === 'Scope')).toHaveLength(1);
    }
    expect(updates.web.redirectUris).toEqual(['https://oauth.pstmn.io/v1/callback', 'http://localhost/redirect']);
    expect(updates.web.implicitGrantSettings).toEqual({ enableIdTokenIssuance: false });
    sinon.assert.calledOnceWithExactly(listenForAdminConsent, appId, tenantId, consentScopes);
    expect(stored.get(preAuthorizedKey(tenantId, appId))).toBe(true);
});

test('creates the Graph entry when the app has no Graph permissions', async () => {
    applications.get.resolves({ id: objectId, appId, web: { redirectUris: ['http://localhost/redirect'] }, requiredResourceAccess: [] });
    sinon.stub(vscode.window, 'showInformationMessage').resolves('Grant consent');

    await preAuthorizeApiClient(appId, 'Trial1', tenantId);

    const [, updates] = applications.update.firstCall.args;
    expect(updates.requiredResourceAccess).toEqual([{
        resourceAppId: graph,
        resourceAccess: allScopeIds.map(id => ({ id, type: 'Scope' }))
    }]);
    expect(updates.web).toBeUndefined();
});

test('skipping leaves the app registration and consent untouched', async () => {
    applications.get.resolves(appWith([]));
    sinon.stub(vscode.window, 'showInformationMessage').resolves('Skip');

    await preAuthorizeApiClient(appId, 'Trial1', tenantId);

    sinon.assert.notCalled(applications.update);
    sinon.assert.notCalled(listenForAdminConsent);
    expect(stored.has(preAuthorizedKey(tenantId, appId))).toBe(false);
});

test('an app that already has consent recorded is not prompted again', async () => {
    applications.get.resolves(appWith(allScopeIds));
    stored.set(preAuthorizedKey(tenantId, appId), true);
    const prompt = sinon.stub(vscode.window, 'showInformationMessage');

    await preAuthorizeApiClient(appId, 'Trial1', tenantId);

    sinon.assert.notCalled(prompt);
    sinon.assert.notCalled(listenForAdminConsent);
});

test('a configured app without recorded consent requests consent without changing the app', async () => {
    applications.get.resolves(appWith(allScopeIds));
    sinon.stub(vscode.window, 'showInformationMessage').resolves('Grant consent');

    await preAuthorizeApiClient(appId, 'Trial1', tenantId);

    sinon.assert.notCalled(applications.update);
    sinon.assert.calledOnce(listenForAdminConsent);
});

test('declined or blocked consent is not remembered and does not throw', async () => {
    applications.get.resolves(appWith(allScopeIds));
    sinon.stub(vscode.window, 'showInformationMessage').resolves('Grant consent');
    const warning = sinon.stub(vscode.window, 'showWarningMessage').resolves(undefined);

    listenForAdminConsent.resolves(false);
    await preAuthorizeApiClient(appId, 'Trial1', tenantId);
    listenForAdminConsent.rejects(new Error('AADSTS500027 synthetic policy denial'));
    await preAuthorizeApiClient(appId, 'Trial1', tenantId);

    expect(stored.has(preAuthorizedKey(tenantId, appId))).toBe(false);
    sinon.assert.calledTwice(warning);
    expect(warning.secondCall.args[0]).not.toContain('synthetic');
});

test('without a tenant nothing is read or prompted', async () => {
    const prompt = sinon.stub(vscode.window, 'showInformationMessage');
    await preAuthorizeApiClient(appId, 'Trial1', '');
    sinon.assert.notCalled(applications.get);
    sinon.assert.notCalled(prompt);
});

test('after changing the app, waits until the change is readable before requesting consent', async () => {
    applications.get.onFirstCall().resolves(appWith([]));
    applications.get.onSecondCall().resolves(appWith([]));
    applications.get.resolves(appWith(allScopeIds));
    sinon.stub(vscode.window, 'showInformationMessage').resolves('Grant consent');

    await preAuthorizeApiClient(appId, 'Trial1', tenantId);

    expect(applications.get.callCount).toBe(3);
    expect(applications.update.calledBefore(listenForAdminConsent)).toBe(true);
    expect(applications.get.getCall(2).calledBefore(listenForAdminConsent.getCall(0))).toBe(true);
    expect(progressEvents).toEqual(['show', 'hide']);
});

test('does not wait when the app already has every permission', async () => {
    applications.get.resolves(appWith(allScopeIds));
    sinon.stub(vscode.window, 'showInformationMessage').resolves('Grant consent');

    await preAuthorizeApiClient(appId, 'Trial1', tenantId);

    sinon.assert.calledOnce(applications.get);
    expect(progressEvents).toEqual([]);
});

test('Try again requests consent again and remembers a later success', async () => {
    applications.get.resolves(appWith(allScopeIds));
    sinon.stub(vscode.window, 'showInformationMessage').resolves('Grant consent');
    const warning = sinon.stub(vscode.window, 'showWarningMessage').resolves('Try again');
    listenForAdminConsent.onFirstCall().rejects(new Error('AADSTS500027 synthetic policy denial'));
    listenForAdminConsent.onSecondCall().resolves(true);

    await preAuthorizeApiClient(appId, 'Trial1', tenantId);

    sinon.assert.calledTwice(listenForAdminConsent);
    sinon.assert.calledOnce(warning);
    expect(warning.firstCall.args).toContain('Try again');
    expect(stored.get(preAuthorizedKey(tenantId, appId))).toBe(true);
});

test('stops offering Try again after the last attempt', async () => {
    applications.get.resolves(appWith(allScopeIds));
    sinon.stub(vscode.window, 'showInformationMessage').resolves('Grant consent');
    const warning = sinon.stub(vscode.window, 'showWarningMessage').resolves('Try again');
    listenForAdminConsent.resolves(false);

    await preAuthorizeApiClient(appId, 'Trial1', tenantId);

    sinon.assert.calledThrice(listenForAdminConsent);
    expect(warning.thirdCall.args).not.toContain('Try again');
    expect(stored.has(preAuthorizedKey(tenantId, appId))).toBe(false);
});
