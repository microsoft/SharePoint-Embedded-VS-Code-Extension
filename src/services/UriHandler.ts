/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { AuthenticationState } from './AuthenticationState';
import { DevelopmentTreeViewProvider } from '../views/treeview/development/DevelopmentTreeViewProvider';
import { StorageExplorerPanel } from '../views/StorageExplorer/StorageExplorerPanel';
import { OPERATION_SCHEMAS } from './StorageExplorer/operationSchemas';
import { guidSchema } from '../models/schemas/shared';

/**
 * Handles deep-link URIs of the form:
 * vscode://sharepointembedded.ms-sharepoint-embedded-vscode-extension/{tenant-id}/{container-type-id}?action=open[&view=storage[&containerId={encoded-container-id}]]
 *
 * `view=storage` opens Storage Explorer for the container type; `containerId` is optional and
 * navigates to that container.
 */
export class SpeUriHandler implements vscode.UriHandler {

    async handleUri(uri: vscode.Uri): Promise<void> {
        // Parse path segments: /{tenant-id}/{container-type-id}
        const pathSegments = uri.path.split('/').filter(s => s.length > 0);

        // No path segments means this is a bare "return focus to VS Code" redirect
        // (e.g., after admin consent). Just bring VS Code to the foreground.
        if (pathSegments.length === 0) {
            return;
        }

        if (pathSegments.length < 2) {
            vscode.window.showWarningMessage(
                vscode.l10n.t('Invalid SharePoint Embedded link format.')
            );
            return;
        }

        const tenantId = pathSegments[0];
        const containerTypeId = pathSegments[1];

        const params = new URLSearchParams(uri.query);
        const action = params.get('action');
        const view = params.get('view');
        const containerId = params.get('containerId');

        if ((view !== null && view !== 'storage')
            || (containerId !== null && view !== 'storage')
            || (view === 'storage' && (pathSegments.length !== 2
                || !guidSchema.safeParse(tenantId).success
                || !guidSchema.safeParse(containerTypeId).success
                || (containerId !== null
                    && !OPERATION_SCHEMAS['containers.get'].safeParse({ containerId }).success)))) {
            vscode.window.showWarningMessage(vscode.l10n.t('Invalid SharePoint Embedded link format.'));
            return;
        }

        if (action === 'open') {
            await this._handleOpenAction(tenantId, containerTypeId, view === 'storage', containerId ?? undefined);
        } else {
            vscode.window.showWarningMessage(
                vscode.l10n.t('Unknown action: {0}', action ?? '')
            );
        }
    }

    private async _handleOpenAction(
        tenantId: string,
        containerTypeId: string,
        openStorage: boolean,
        containerId?: string
    ): Promise<void> {
        try {
            const isSignedIn = await AuthenticationState.isSignedIn();
            const currentAccount = AuthenticationState.getCurrentAccountSync();

            if (!isSignedIn || !currentAccount) {
                // Not signed in (or account state lost after sign-out) —
                // trigger full sign-in flow to restore context keys and state.
                if (!await AuthenticationState.signInToTenant(tenantId)) { return; }
            } else if (currentAccount.tenantId.toLowerCase() !== tenantId.toLowerCase()) {
                // Signed into wrong tenant — prompt to switch
                const switchLabel = vscode.l10n.t('Switch');
                const choice = await vscode.window.showInformationMessage(
                    vscode.l10n.t('This link targets a different tenant. Switch accounts to continue?'),
                    switchLabel,
                    vscode.l10n.t('Cancel')
                );
                if (choice !== switchLabel) {
                    return;
                }
                await AuthenticationState.signOut();
                if (!await AuthenticationState.signInToTenant(tenantId)) { return; }
            }
            // else: already signed into correct tenant — proceed
            if (AuthenticationState.getCurrentAccountSync()?.tenantId.toLowerCase() !== tenantId.toLowerCase()) {
                return;
            }

            // Resolve through the tree so links use the same registration and readiness as the UI.
            const devTree = DevelopmentTreeViewProvider.getInstance();
            devTree.refresh();

            if (openStorage) {
                const item = await devTree.findContainerType(containerTypeId.toLowerCase());
                if (item) {
                    if (AuthenticationState.getCurrentAccountSync()?.tenantId.toLowerCase() !== tenantId.toLowerCase()) {
                        return;
                    }
                    await StorageExplorerPanel.open(
                        item.containerType, item.registration, item.storageExplorerReadiness, containerId
                    );
                    return;
                }
                vscode.window.showWarningMessage(
                    vscode.l10n.t('Container type not found or you do not have access.')
                );
                return;
            }

            const found = await devTree.revealContainerType(containerTypeId);
            if (!found) {
                vscode.window.showWarningMessage(
                    vscode.l10n.t('Container type not found or you do not have access.')
                );
            }
        } catch (error) {
            console.error('[SpeUriHandler] Error handling open action:', error);
            vscode.window.showErrorMessage(
                vscode.l10n.t('Failed to open shared link: {0}', error instanceof Error ? error.message : String(error))
            );
        }
    }
}
