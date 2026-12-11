/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { test as base } from '@playwright/test';
import type { AuthenticationGetSessionOptions, AuthenticationSession, AuthenticationSessionAccountInformation } from 'vscode';
import { mockModuleFor } from './moduleStub';
import { installVscodeStub } from './vscodeStub';

interface MicrosoftAuthHandlers {
    getAccounts?(provider: string): Promise<readonly AuthenticationSessionAccountInformation[]>;
    getSession(provider: string, scopes: readonly string[], options: AuthenticationGetSessionOptions): Promise<AuthenticationSession | undefined>;
}

let handlers: MicrosoftAuthHandlers | undefined;

// A Playwright worker can load both specs and reuse the same VSCodeAuthProvider module.
// Install one mock for that import and select the behavior per test, not per spec import.
mockModuleFor('services/Auth/VSCodeAuthProvider.ts', 'vscode', {
    ...installVscodeStub(),
    authentication: {
        getAccounts: async (provider: string) => {
            if (!handlers?.getAccounts) { throw new Error('No Microsoft getAccounts mock configured'); }
            return handlers.getAccounts(provider);
        },
        getSession: async (provider: string, scopes: readonly string[], options: AuthenticationGetSessionOptions) => {
            if (!handlers) { throw new Error('No Microsoft getSession mock configured'); }
            return handlers.getSession(provider, scopes, options);
        },
    },
});

export const test = base.extend<{ mockMicrosoftAuth: (handlers: MicrosoftAuthHandlers) => void }>({
    mockMicrosoftAuth: async ({}, use) => {
        try {
            await use(mock => { handlers = mock; });
        } finally {
            handlers = undefined;
        }
    },
});
