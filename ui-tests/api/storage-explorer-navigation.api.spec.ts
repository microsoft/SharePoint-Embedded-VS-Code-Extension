/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { expect, test } from '@playwright/test';
import type { ContainerType, ContainerTypeRegistration } from '../../src/models/schemas';
import { installVscodeStub } from '../helpers/mock/vscodeStub';
import { mockModuleFor } from '../helpers/mock/moduleStub';

const vscode = installVscodeStub();
const parent = 'views/StorageExplorer/StorageExplorerPanel.ts';
let tenantId = 'tenant-one';
const panels: MockPanel[] = [];

class MockPanel {
    public reveals = 0;
    public disposed = false;
    public messages: unknown[] = [];
    public receive: (message: { command: string }) => Promise<void> = async () => undefined;
    public webview = {
        html: '',
        cspSource: 'https://test.vscode-cdn.net',
        asWebviewUri: () => ({ toString: () => 'https://test.vscode-cdn.net/asset' }),
        postMessage: (message: unknown) => { this.messages.push(message); return Promise.resolve(true); },
        onDidReceiveMessage: (listener: typeof this.receive) => {
            this.receive = listener;
            return { dispose: () => undefined };
        },
    };
    public reveal(): void { this.reveals++; }
    public dispose(): void { this.disposed = true; }
    public onDidDispose(): { dispose(): void } { return { dispose: () => undefined }; }
}

Object.assign(vscode, {
    ViewColumn: { One: 1 },
    Disposable: class {
        public constructor(private readonly _onDispose?: () => void) { }
        public dispose(): void { this._onDispose?.(); }
    },
});
Object.assign(vscode.Uri, { joinPath: () => ({ toString: () => 'asset' }) });
Object.assign(vscode.window, {
    createWebviewPanel: () => {
        const panel = new MockPanel();
        panels.push(panel);
        return panel;
    },
});

type AuthListener = {
    onSignIn?(account: { tenantId?: string }): void;
    onSignInFailed?(): void;
    onSignOut?(): void;
};
const authListeners: AuthListener[] = [];
let signingIn = false;
let signedIn = true;
mockModuleFor(parent, 'services/AuthenticationState', {
    AuthenticationState: {
        getCurrentAccountSync: () => signedIn ? { tenantId, domain: 'test.invalid' } : undefined,
        isSigningIn: () => signingIn,
        subscribe: (listener: AuthListener) => { authListeners.push(listener); },
        unsubscribe: (listener: AuthListener) => {
            const index = authListeners.indexOf(listener);
            if (index > -1) { authListeners.splice(index, 1); }
        },
    },
});
mockModuleFor(parent, 'utils/extensionVariables', {
    ext: {
        context: { extensionUri: {} },
        outputChannel: { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined },
    },
});
mockModuleFor(parent, 'services/StorageExplorer/StorageExplorerApi', {
    StorageExplorerApi: class { public async dispose(): Promise<void> { } },
});
mockModuleFor(parent, 'utils/ExtensionAppPermissions', {});
mockModuleFor(parent, 'treeview/development/DevelopmentTreeViewProvider', {});
mockModuleFor(parent, 'services/StorageExplorer/graphClient', { createGraphClient: () => ({}) });
mockModuleFor(parent, 'services/StorageExplorer/uploadAuth', { createUploadSessionOptions: () => ({}) });

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { StorageExplorerPanel } = require('../../src/views/StorageExplorer/StorageExplorerPanel') as typeof import('../../src/views/StorageExplorer/StorageExplorerPanel');

const containerType: ContainerType = {
    id: 'ct-one', name: 'Linked content', owningAppId: 'app-one',
    billingClassification: 'trial', billingStatus: 'valid',
};
const registration: ContainerTypeRegistration = { ...containerType, settings: {} };

test.beforeEach(() => {
    panels.length = 0;
    tenantId = 'tenant-one';
    signingIn = false;
    signedIn = true;
});
test.afterEach(() => { StorageExplorerPanel.closeForContainerType(containerType.id); });

// Mirrors AuthenticationState: a listener may unsubscribe while being notified.
const notify = (event: keyof AuthListener, account?: { tenantId?: string }) => {
    for (const listener of [...authListeners]) { (listener[event] as ((a?: { tenantId?: string }) => void) | undefined)?.(account); }
};

test('switching to another tenant closes the open panel; switching back to the same tenant keeps it', async () => {
    await StorageExplorerPanel.open(containerType, registration);
    signingIn = true;
    notify('onSignOut'); // a switch signs out before signing in
    expect(panels[0].disposed).toBe(false);
    notify('onSignIn', { tenantId: 'TENANT-ONE' });
    expect(panels[0].disposed).toBe(false);

    notify('onSignOut');
    notify('onSignIn', { tenantId: 'tenant-two' });
    expect(panels[0].disposed).toBe(true);
    expect(authListeners).toHaveLength(0);
});

test('a plain sign-out or a cancelled switch closes the open panel', async () => {
    await StorageExplorerPanel.open(containerType, registration);
    notify('onSignOut');
    expect(panels[0].disposed).toBe(true);

    await StorageExplorerPanel.open(containerType, registration);
    signingIn = true;
    notify('onSignOut');
    signedIn = false;
    notify('onSignInFailed');
    expect(panels[1].disposed).toBe(true);
});

test('embeds the initial target as inert panel state and queues a newer link until the listener is ready', async () => {
    await StorageExplorerPanel.open(containerType, registration, 'ready', 'b!first');
    expect(panels).toHaveLength(1);
    expect(panels[0].webview.html).toContain('"initialContainerId":"b!first"');
    await StorageExplorerPanel.open(containerType, registration, 'ready', 'b!second');
    await StorageExplorerPanel.open(containerType, registration, 'ready', 'b!latest');
    expect(panels).toHaveLength(1);
    expect(panels[0].messages).toEqual([]);
    await panels[0].receive({ command: 'storageExplorerReady' });
    expect(panels[0].messages).toEqual([{ command: 'navigateToContainer', containerId: 'b!latest' }]);
    await panels[0].receive({ command: 'storageExplorerReady' });
    expect(panels[0].messages).toHaveLength(1);
});

test('navigates a ready panel without replacing it or reloading its webview', async () => {
    await StorageExplorerPanel.open(containerType, registration);
    await panels[0].receive({ command: 'storageExplorerReady' });
    const html = panels[0].webview.html;
    await StorageExplorerPanel.open(containerType, registration, 'ready', 'b!second');
    expect(panels).toHaveLength(1);
    expect(panels[0].disposed).toBe(false);
    expect(panels[0].webview.html).toBe(html);
    expect(panels[0].messages).toEqual([{ command: 'navigateToContainer', containerId: 'b!second' }]);
});

test('does not reuse the previous tenant panel even when the registration ID is identical', async () => {
    await StorageExplorerPanel.open(containerType, registration, 'ready', 'b!first');
    tenantId = 'tenant-two';
    await StorageExplorerPanel.open(containerType, registration, 'ready', 'b!second');
    expect(panels).toHaveLength(2);
    expect(panels[0].disposed).toBe(true);
    expect(panels[1].webview.html).toContain('"initialContainerId":"b!second"');
    expect(panels[0].messages).toEqual([]);
});
