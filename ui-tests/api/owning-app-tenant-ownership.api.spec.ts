/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { expect, test } from '@playwright/test';
import sinon from 'sinon';
import { mockModuleFor } from '../helpers/mock/moduleStub';
import { installVscodeStub } from '../helpers/mock/vscodeStub';

const vscode = installVscodeStub();
const parent = 'commands/ContainerTypes/ensureTenantOwnedOwningApp.ts';
const appId = '00000000-0000-4000-8000-000000000001';
const applications = { get: sinon.stub() };

mockModuleFor(parent, 'services/Graph/GraphProvider', {
    GraphProvider: { getInstance: () => ({ applications }) }
});

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { ensureTenantOwnedOwningApp, describeContainerTypeCreateFailure } = require('../../src/commands/ContainerTypes/ensureTenantOwnedOwningApp') as typeof import('../../src/commands/ContainerTypes/ensureTenantOwnedOwningApp');

test.beforeEach(() => applications.get.reset());
test.afterEach(() => sinon.restore());

test('an app registered in this tenant may own a container type', async () => {
    applications.get.resolves({ id: 'object-id', appId });
    const error = sinon.stub(vscode.window, 'showErrorMessage');

    expect(await ensureTenantOwnedOwningApp(appId)).toBe(true);
    sinon.assert.calledOnceWithExactly(applications.get, appId, { useAppId: true });
    sinon.assert.notCalled(error);
});

test('an app not registered in this tenant is rejected before creation', async () => {
    applications.get.resolves(null);
    const error = sinon.stub(vscode.window, 'showErrorMessage').resolves(undefined);

    expect(await ensureTenantOwnedOwningApp(appId)).toBe(false);
    expect(error.firstCall.args[0]).toContain('not registered in this tenant');
});

test('an unexpected lookup failure does not block; the service still enforces ownership', async () => {
    applications.get.rejects(new Error('synthetic network failure'));
    const error = sinon.stub(vscode.window, 'showErrorMessage');

    expect(await ensureTenantOwnedOwningApp(appId)).toBe(true);
    sinon.assert.notCalled(error);
});

test('a 403 create failure explains ownership and admin requirements', () => {
    expect(describeContainerTypeCreateFailure({ statusCode: 403, message: 'Access denied' }))
        .toContain('owning app must be registered in this tenant');
    expect(describeContainerTypeCreateFailure({ code: 'accessDenied' }))
        .toContain('SharePoint Embedded Administrator');
    expect(describeContainerTypeCreateFailure(new Error('boom'))).toBe('Failed to create container type: boom');
});
