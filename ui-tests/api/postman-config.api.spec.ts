/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { expect, test } from '@playwright/test';
import { Client, GraphRequest } from '@microsoft/microsoft-graph-client';
import sinon from 'sinon';
import { mockModuleFor } from '../helpers/mock/moduleStub';
import { installVscodeStub } from '../helpers/mock/vscodeStub';
import type { CreatePostmanConfigParams } from '../../src/commands/App/Postman/CreatePostmanConfig';

const vscode = installVscodeStub();
const parent = 'commands/App/Postman/CreatePostmanConfig.ts';
const appId = '00000000-0000-4000-8000-000000000001';
const objectId = '00000000-0000-4000-8000-000000000002';
const app = {
    id: objectId,
    appId,
    web: { redirectUris: ['https://oauth.pstmn.io/v1/browser-callback', 'https://oauth.pstmn.io/v1/callback'] }
};
const containerType = {
    id: 'trial-ct',
    name: 'Trial',
    owningAppId: appId,
    billingClassification: 'trial' as const,
    billingStatus: 'valid' as const
};
const params: CreatePostmanConfigParams = { appId, objectId, displayName: 'Test app', containerType };
const applications = { get: sinon.stub(), addPassword: sinon.stub() };
const containerTypes = { get: sinon.stub() };

// src/client.ts is gitignored and absent in CI; ApplicationService only needs a client ID.
mockModuleFor('services/Graph/ApplicationService.ts', '../../client', {
    clientId: '00000000-0000-4000-8000-0000000000aa',
    telemetryKey: ''
});

mockModuleFor(parent, 'services/Graph/GraphProvider', {
    GraphProvider: { getInstance: () => ({ applications, containerTypes }) }
});
mockModuleFor(parent, 'services/AuthenticationState', {
    AuthenticationState: {
        getCurrentAccountSync: () => ({ tenantId: 'tenant', username: 'admin@contoso.onmicrosoft.com' })
    }
});
const preAuthorizeApiClient = sinon.stub().resolves();
mockModuleFor(parent, './PreAuthorizeApiClient', { preAuthorizeApiClient });

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { CreatePostmanConfig } = require('../../src/commands/App/Postman/CreatePostmanConfig') as typeof import('../../src/commands/App/Postman/CreatePostmanConfig');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { ApplicationService } = require('../../src/services/Graph/ApplicationService') as typeof import('../../src/services/Graph/ApplicationService');

test.beforeEach(() => {
    preAuthorizeApiClient.resetHistory();
    applications.get.reset();
    applications.get.resolves(app);
    applications.addPassword.reset();
    applications.addPassword.resolves('synthetic-test-secret');
    containerTypes.get.reset();
    containerTypes.get.resolves(containerType);
});

test.afterEach(() => sinon.restore());

test('approved trial export includes unversioned GraphUrl, CallbackUrl and a fresh seven-day secret', async () => {
    const prompt = sinon.stub(vscode.window, 'showWarningMessage').resolves('Create client secret');
    const before = Date.now();
    const result = await CreatePostmanConfig.run(params);

    sinon.assert.calledOnceWithExactly(
        prompt,
        'A client secret is required to use the Postman collection. Would you like to create one for "Test app" now? It will expire in 7 days and be included in the exported environment. Keep it private.',
        'Create client secret',
        'Export without secret'
    );
    expect(result?.values).toContainEqual({
        key: 'ClientSecret', value: 'synthetic-test-secret', type: 'secret', enabled: true
    });
    expect(result?.values).toContainEqual({
        key: 'GraphUrl', value: 'https://graph.microsoft.com', type: 'default', enabled: true
    });
    expect(result?.values).toContainEqual({
        key: 'CallbackUrl', value: 'https://oauth.pstmn.io/v1/callback', type: 'default', enabled: true
    });
    sinon.assert.calledOnceWithExactly(preAuthorizeApiClient, appId, 'Test app', 'tenant');
    sinon.assert.callOrder(preAuthorizeApiClient, prompt);
    sinon.assert.calledOnceWithExactly(containerTypes.get, containerType.id, { noCache: true });
    sinon.assert.calledOnce(applications.addPassword);
    const [id, name, expiry] = applications.addPassword.firstCall.args;
    expect(id).toBe(objectId);
    expect(name).toBe('SharePoint Embedded trial Postman/Bruno');
    expect(Date.parse(expiry)).toBeGreaterThanOrEqual(before + 7 * 86400000);
    expect(Date.parse(expiry)).toBeLessThanOrEqual(Date.now() + 7 * 86400000);
});

test('trial export can explicitly omit a secret without modifying credentials', async () => {
    sinon.stub(vscode.window, 'showWarningMessage').resolves('Export without secret');
    const result = await CreatePostmanConfig.run(params);
    expect(result).toBeDefined();
    expect(result?.values.some(value => value.key === 'ClientSecret')).toBe(false);
    sinon.assert.notCalled(applications.addPassword);
    sinon.assert.notCalled(containerTypes.get);
});

test('dismissing the trial prompt cancels without creating a secret', async () => {
    sinon.stub(vscode.window, 'showWarningMessage').resolves(undefined);
    expect(await CreatePostmanConfig.run(params)).toBeUndefined();
    sinon.assert.notCalled(applications.addPassword);
});

for (const classification of ['standard', 'directToCustomer', 'unknownFutureValue'] as const) {
    test(`${classification} exports GraphUrl but never prompts for or creates a secret`, async () => {
        const prompt = sinon.stub(vscode.window, 'showWarningMessage');
        const result = await CreatePostmanConfig.run({
            ...params, containerType: { ...containerType, billingClassification: classification }
        });
        expect(result?.values.find(value => value.key === 'GraphUrl')?.value).toBe('https://graph.microsoft.com');
        expect(result?.values.some(value => value.key === 'ClientSecret')).toBe(false);
        sinon.assert.notCalled(prompt);
        sinon.assert.notCalled(applications.addPassword);
        sinon.assert.notCalled(preAuthorizeApiClient);
    });
}

for (const current of [null, { ...containerType, billingClassification: 'standard' }]) {
    test(`a missing or no-longer-trial type (${current?.billingClassification ?? 'missing'}) cannot create a secret`, async () => {
        sinon.stub(vscode.window, 'showWarningMessage').resolves('Create client secret');
        containerTypes.get.resolves(current);
        expect(await CreatePostmanConfig.run(params)).toBeUndefined();
        sinon.assert.notCalled(applications.addPassword);
    });
}

test('application identity must match before creating a secret', async () => {
    sinon.stub(vscode.window, 'showWarningMessage').resolves('Create client secret');
    applications.get.onSecondCall().resolves({ ...app, id: 'different-app' });
    expect(await CreatePostmanConfig.run(params)).toBeUndefined();
    sinon.assert.notCalled(applications.addPassword);
});

test('secret creation failure aborts export without surfacing credential-bearing errors', async () => {
    sinon.stub(vscode.window, 'showWarningMessage').resolves('Create client secret');
    const error = sinon.stub(vscode.window, 'showErrorMessage').resolves(undefined);
    applications.addPassword.rejects(new Error('synthetic-sensitive-error'));
    expect(await CreatePostmanConfig.run(params)).toBeUndefined();
    expect(error.firstCall.args[0]).not.toContain('synthetic-sensitive-error');
});

test('addPassword uses the object ID and validates the one-time response', async () => {
    const client = sinon.createStubInstance(Client);
    const request = sinon.createStubInstance(GraphRequest);
    client.api.returns(request);
    request.version.returns(request);
    request.post.resolves({ keyId: 'key-id', secretText: 'synthetic-test-secret' });
    const service = new ApplicationService(client);
    const expiry = '2026-11-17T18:00:00.000Z';

    expect(await service.addPassword(objectId, 'Trial testing', expiry)).toBe('synthetic-test-secret');
    sinon.assert.calledOnceWithExactly(client.api, `/applications/${objectId}/addPassword`);
    sinon.assert.calledOnceWithExactly(request.version, 'v1.0');
    sinon.assert.calledOnceWithExactly(request.post, {
        passwordCredential: { displayName: 'Trial testing', endDateTime: expiry }
    });
});

test('addPassword rejects malformed responses and sanitizes Graph errors', async () => {
    const client = sinon.createStubInstance(Client);
    const request = sinon.createStubInstance(GraphRequest);
    client.api.returns(request);
    request.version.returns(request);
    const service = new ApplicationService(client);
    const expiry = '2026-11-17T18:00:00.000Z';

    request.post.resolves({ keyId: 'key-id', secretText: { sensitive: 'synthetic-sensitive-value' } });
    await expect(service.addPassword(objectId, 'Trial testing', expiry)).rejects.toThrow('Failed to create a client secret.');
    request.post.rejects(new Error('synthetic-sensitive-value'));
    await expect(service.addPassword(objectId, 'Trial testing', expiry)).rejects.not.toThrow('synthetic-sensitive-value');
});
