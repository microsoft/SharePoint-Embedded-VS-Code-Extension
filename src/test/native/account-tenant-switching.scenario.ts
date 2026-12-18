/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { strict as assert } from 'node:assert';
import { expect } from '@playwright/test';
import sinon from 'sinon';
import * as vscode from 'vscode';
import { GraphAuthProvider, VSCodeAuthProvider } from '../../services/Auth';
import { AccountDirectory } from '../../services/Auth/AccountDirectory';
import { AuthenticationState } from '../../services/AuthenticationState';
import { AccountTreeViewProvider } from '../../views/treeview/account/AccountTreeViewProvider';
import { DevelopmentTreeViewProvider } from '../../views/treeview/development/DevelopmentTreeViewProvider';
import { captureWorkbench } from './captureWorkbench';

export async function run(): Promise<void> {
    const sandbox = sinon.createSandbox();
    const account = { id: 'north-admin', label: 'admin@north.example.test' };
    const tenantId = 'c3333333-3333-4333-8333-333333333333';
    const otherTenant = 'd4444444-4444-4444-8444-444444444444';

    sandbox.stub(GraphAuthProvider.prototype, 'getToken').rejects(new Error('No existing test session'));
    const west = { id: 'west-admin', label: 'admin@west.example.test' };
    const session = (who: typeof account, tid: string) => {
        const claims = Buffer.from(JSON.stringify({ tid })).toString('base64url');
        return { id: `mock-session-${who.id}`, account: who, scopes: [], accessToken: `e30.${claims}.test` };
    };
    sandbox.stub(GraphAuthProvider.prototype, 'signIn').callsFake(async (_scopes, hint) => {
        // The Account pane is only shown while signed in, so start signed in as west and switch to north.
        if (!hint) { return session(west, otherTenant); }
        assert.deepEqual(hint, account);
        return session(account, tenantId);
    });
    sandbox.stub(VSCodeAuthProvider, 'getAccounts').resolves([account, west]);
    sandbox.stub(DevelopmentTreeViewProvider.prototype, 'getChildren').resolves([]);
    try {
        const extension = vscode.extensions.getExtension('SharepointEmbedded.ms-sharepoint-embedded-vscode-extension');
        assert.ok(extension, 'SharePoint Embedded extension is installed');
        await extension.activate();
        const directory = AccountDirectory.getInstance();
        await directory.remember({ id: 'west-admin', username: 'admin@west.example.test', tenantId: otherTenant, domain: 'west' });
        await directory.setLabel({ id: 'west-admin', username: 'admin@west.example.test', tenantId: otherTenant, label: '' }, 'Integration test');
        await AuthenticationState.signIn();
        assert.equal(AuthenticationState.getCurrentAccountSync()?.id, west.id);
        AccountTreeViewProvider.getInstance().refresh();
        await vscode.commands.executeCommand(`${AccountTreeViewProvider.viewId}.focus`);

        await captureWorkbench(async workbench => {
            const pane = workbench.locator('.pane').filter({
                has: workbench.locator('.pane-header').getByText('Account', { exact: true }),
            });
            const north = pane.getByRole('treeitem').filter({ hasText: account.label });
            const west = pane.getByRole('treeitem').filter({ hasText: 'admin@west.example.test' });
            await expect(north).toBeVisible({ timeout: 10_000 });
            await expect(west).toContainText('Integration test');
            await north.getByText(account.label, { exact: true }).click();
            await expect(north).toContainText(tenantId, { timeout: 10_000 });
            assert.equal(AuthenticationState.getCurrentAccountSync()?.id, account.id);
            assert.equal(AuthenticationState.getCurrentAccountSync()?.tenantId, tenantId);
            return pane;
        });
    } finally {
        try {
            await AuthenticationState.signOut();
        } finally {
            sandbox.restore();
        }
    }
}
