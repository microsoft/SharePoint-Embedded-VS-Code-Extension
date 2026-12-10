/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { SpeMcpInstaller, SpeMcpOffer, SpeMcpRegistryLookupError } from '../services/SpeMcpInstaller';

export function registerInstallSpeMcp(
    context: Pick<vscode.ExtensionContext, 'subscriptions'>,
    installer: Pick<SpeMcpInstaller, 'current' | 'latest' | 'install'>,
    onInstalled: () => void
): void {
    let inProgress = false;
    context.subscriptions.push(vscode.commands.registerCommand('spe.installSpeMcp', async () => {
        if (inProgress) {
            return;
        }
        inProgress = true;
        try {
            const current = await installer.current().then(release => {
                if (!release) { return vscode.l10n.t('Not installed'); }
                return release.source === 'bundled'
                    ? vscode.l10n.t('{0} (bundled)', release.version)
                    : release.version;
            }, () => vscode.l10n.t('Unavailable (reinstall to repair)'));

            let offer: SpeMcpOffer;
            try {
                const registryOverride = vscode.workspace.getConfiguration('sharepointEmbedded').get<string>('speMcp.registry');
                offer = await vscode.window.withProgress({
                    location: vscode.ProgressLocation.Notification,
                    title: vscode.l10n.t('Checking npm for the latest SPE MCP version...')
                }, () => installer.latest(registryOverride));
            } catch (error) {
                const settingsHelp = vscode.l10n.t(
                    "Change the sharepointEmbedded.speMcp.registry setting or npm's @microsoft:registry or registry on the extension host.");
                void vscode.window.showErrorMessage(error instanceof SpeMcpRegistryLookupError ? vscode.l10n.t(
                    'Could not check {0} for the latest SPE MCP version. Current version: {1}. Check that the registry is reachable and provides @microsoft/spe-mcp with SHA-512 integrity metadata. {2}',
                    error.registry, current, settingsHelp) : vscode.l10n.t(
                    'Could not determine the npm registry for SPE MCP. Current version: {0}. Check that npm is on the extension host PATH and that the registry is an HTTP(S) URL without credentials. {1}',
                    current, settingsHelp));
                return;
            }

            const { version, registry } = offer;
            const choice = await vscode.window.showQuickPick([{
                label: vscode.l10n.t('Install version {0}', version),
                description: vscode.l10n.t('Latest on npm ({0})', registry),
                detail: vscode.l10n.t('Current SPE MCP version: {0}', current)
            }], {
                title: vscode.l10n.t('Install / Update SPE MCP'),
                placeHolder: vscode.l10n.t('Select the version to install it, or press Escape to cancel.'),
                ignoreFocusOut: true
            });
            if (!choice) {
                return;
            }

            try {
                await vscode.window.withProgress({
                    location: vscode.ProgressLocation.Notification,
                    title: vscode.l10n.t('Installing SPE MCP {0}...', version)
                }, () => installer.install(offer));
            } catch {
                // npm output can include local paths or sensitive configuration; do not surface it.
                void vscode.window.showErrorMessage(vscode.l10n.t(
                    'Could not install SPE MCP {0} from {1}. Your previous selection was not changed. Check that compatible Node.js and npm are on the extension host PATH and that npm can download from the configured registries, then try again.',
                    version, registry));
                return;
            }
            onInstalled();
            void vscode.window.showInformationMessage(vscode.l10n.t(
                'Installed SPE MCP {0}. Use MCP: List Servers to start or restart SharePoint Embedded and review any trust prompt.', version));
        } finally {
            inProgress = false;
        }
    }));
}
