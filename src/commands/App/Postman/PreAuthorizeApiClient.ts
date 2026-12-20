/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { GraphProvider } from '../../../services/Graph/GraphProvider';
import { StorageProvider } from '../../../services/StorageProvider';
import { AdminConsentHelper } from '../../../utils/AdminConsentHelper';
import { ProgressWaitNotification } from '../../../views/notifications/ProgressWaitNotification';

const GRAPH_RESOURCE_APP_ID = '00000003-0000-0000-c000-000000000000';
const ADMIN_CONSENT_REDIRECT_URI = 'http://localhost/redirect';

/** Delegated Graph permissions requested by the Postman and Bruno collections' sign-in folders. */
export const API_CLIENT_DELEGATED_SCOPES = [
    { id: '085ca537-6565-41c2-aca7-db852babc212', name: 'FileStorageContainer.Selected', scope: 'https://graph.microsoft.com/FileStorageContainer.Selected' },
    { id: '8e6ec84c-5fcd-4cc7-ac8a-2296efc0ed9b', name: 'FileStorageContainerType.Manage.All', scope: 'https://graph.microsoft.com/FileStorageContainerType.Manage.All' },
    { id: 'c319a7df-930e-44c0-a43b-7e5e9c7f4f24', name: 'FileStorageContainerTypeReg.Manage.All', scope: 'https://graph.microsoft.com/FileStorageContainerTypeReg.Manage.All' },
    // Search requires delegated Files.Read.All alongside FileStorageContainer.Selected:
    // https://learn.microsoft.com/sharepoint/dev/embedded/build/configure-authentication-authorization#handle-operations-not-exposed-through-graph
    { id: 'df85f4d6-205c-4ac5-a5ea-6bf408dba283', name: 'Files.Read.All', scope: 'https://graph.microsoft.com/Files.Read.All' },
    { id: '7427e0e9-2fba-42fe-b0c0-848c9e6a8182', name: 'offline_access', scope: 'offline_access' },
];

export function preAuthorizedKey(tenantId: string, appId: string): string {
    return `spe:apiClientPreAuthorized:${tenantId}:${appId}`;
}

function wasPreAuthorized(key: string): boolean {
    try {
        return StorageProvider.get().global.getValue<boolean>(key) === true;
    } catch {
        return false;
    }
}

async function rememberPreAuthorized(key: string): Promise<void> {
    try {
        await StorageProvider.get().global.setValue(key, true);
    } catch {
        // Not persisted; the next export offers pre-authorization again.
    }
}

/**
 * Optional step before exporting or copying a trial environment: list the collections'
 * delegated scopes on the owning app and grant tenant-wide admin consent for exactly those
 * scopes, so the collections' folders don't each show a consent page. Never blocks the export.
 */
export async function preAuthorizeApiClient(appId: string, displayName: string, tenantId: string): Promise<void> {
    if (!tenantId) {
        return;
    }
    const graphProvider = GraphProvider.getInstance();
    const key = preAuthorizedKey(tenantId, appId);

    try {
        const app = await graphProvider.applications.get(appId, { useAppId: true });
        if (!app?.id) {
            return;
        }

        const requiredResourceAccess = [...(app.requiredResourceAccess ?? [])];
        const graphIndex = requiredResourceAccess.findIndex(r => r.resourceAppId === GRAPH_RESOURCE_APP_ID);
        const graphAccess = graphIndex >= 0 ? requiredResourceAccess[graphIndex].resourceAccess ?? [] : [];
        const missing = API_CLIENT_DELEGATED_SCOPES.filter(
            scope => !graphAccess.some(access => access.id === scope.id && access.type === 'Scope')
        );
        const webRedirectUris = app.web?.redirectUris ?? [];
        const needsConsentRedirect = !webRedirectUris.includes(ADMIN_CONSENT_REDIRECT_URI);

        if (missing.length === 0 && !needsConsentRedirect && wasPreAuthorized(key)) {
            return;
        }

        const grant = vscode.l10n.t('Grant consent');
        const choice = await vscode.window.showInformationMessage(
            vscode.l10n.t(
                'Grant admin consent for "{0}" to use with Postman and Bruno? Includes: {1}.',
                displayName,
                API_CLIENT_DELEGATED_SCOPES.map(scope => scope.name).join(', ')
            ),
            grant,
            vscode.l10n.t('Skip')
        );
        if (choice !== grant) {
            return;
        }

        if (missing.length > 0 || needsConsentRedirect) {
            const updates: Record<string, unknown> = {};
            if (missing.length > 0) {
                const updatedGraphAccess = {
                    resourceAppId: GRAPH_RESOURCE_APP_ID,
                    resourceAccess: [...graphAccess, ...missing.map(scope => ({ id: scope.id, type: 'Scope' }))]
                };
                if (graphIndex >= 0) {
                    requiredResourceAccess[graphIndex] = updatedGraphAccess;
                } else {
                    requiredResourceAccess.push(updatedGraphAccess);
                }
                updates.requiredResourceAccess = requiredResourceAccess;
            }
            if (needsConsentRedirect) {
                updates.web = { ...(app.web ?? {}), redirectUris: [...webRedirectUris, ADMIN_CONSENT_REDIRECT_URI] };
            }
            await graphProvider.applications.update(app.id, updates);
            await waitForAppConfiguration(appId);
        }

        await requestConsentWithRetry(appId, tenantId, key);
    } catch (error: any) {
        console.warn('[PreAuthorizeApiClient] Consent failed:', error?.message || error);
        vscode.window.showWarningMessage(
            vscode.l10n.t('Could not grant admin consent. Postman or Bruno will ask for consent when signing in.')
        );
    }
}

/** Overridable in tests. */
export const consentTiming = {
    pollIntervalMs: 3000,
    maxWaitMs: 60000,
    // Graph can return the updated app before sign-in services see it, so wait a little longer.
    settleMs: 10000,
    maxAttempts: 3
};

const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/**
 * Admin consent requested immediately after changing the app registration can be evaluated
 * against the previous configuration and denied. Wait until the change is readable, then settle.
 */
async function waitForAppConfiguration(appId: string): Promise<void> {
    const graphProvider = GraphProvider.getInstance();
    const progress = new ProgressWaitNotification(vscode.l10n.t('Waiting for app permissions to update...'));
    progress.show();
    try {
        const deadline = Date.now() + consentTiming.maxWaitMs;
        while (Date.now() < deadline) {
            await delay(consentTiming.pollIntervalMs);
            try {
                const app = await graphProvider.applications.get(appId, { useAppId: true });
                const access = app?.requiredResourceAccess?.find(r => r.resourceAppId === GRAPH_RESOURCE_APP_ID)?.resourceAccess ?? [];
                const hasScopes = API_CLIENT_DELEGATED_SCOPES.every(
                    scope => access.some(a => a.id === scope.id && a.type === 'Scope')
                );
                if (hasScopes && (app?.web?.redirectUris ?? []).includes(ADMIN_CONSENT_REDIRECT_URI)) {
                    break;
                }
            } catch {
                // Keep polling until the deadline.
            }
        }
        await delay(consentTiming.settleMs);
    } finally {
        progress.hide();
    }
}

async function requestConsentWithRetry(appId: string, tenantId: string, key: string): Promise<void> {
    const tryAgain = vscode.l10n.t('Try again');
    for (let attempt = 1; attempt <= consentTiming.maxAttempts; attempt++) {
        let granted = false;
        try {
            granted = await AdminConsentHelper.listenForAdminConsent(
                appId, tenantId, API_CLIENT_DELEGATED_SCOPES.map(scope => scope.scope)
            );
        } catch (error: any) {
            console.warn(`[PreAuthorizeApiClient] Consent attempt ${attempt} failed:`, error?.message || error);
        }

        if (granted) {
            await rememberPreAuthorized(key);
            vscode.window.showInformationMessage(vscode.l10n.t('Admin consent granted for Postman and Bruno.'));
            return;
        }

        const canRetry = attempt < consentTiming.maxAttempts;
        const message = vscode.l10n.t('Admin consent was not granted. Postman or Bruno will ask for consent when signing in.');
        const choice = canRetry
            ? await vscode.window.showWarningMessage(message, tryAgain)
            : await vscode.window.showWarningMessage(message);
        if (choice !== tryAgain) {
            return;
        }
    }
}
