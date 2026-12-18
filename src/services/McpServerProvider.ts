import * as vscode from 'vscode';
import { SpeMcpInstaller } from './SpeMcpInstaller';

const providerId = 'sharepointEmbedded.speMcp';

export function registerMcpServerProvider(
    context: vscode.ExtensionContext,
    installer: SpeMcpInstaller,
    onDidChangeMcpServerDefinitions: vscode.Event<void>
): void {
    const provider: vscode.McpServerDefinitionProvider = {
        onDidChangeMcpServerDefinitions,
        provideMcpServerDefinitions: async () => {
            const release = await installer.current();
            if (!release) {
                return [];
            }

            // Keep the existing provider and server label. VS Code owns whether to start and trust it.
            const definition = new vscode.McpStdioServerDefinition(
                vscode.l10n.t('SharePoint Embedded'),
                release.node,
                [release.entrypoint, 'start'],
                release.source === 'bundled' ? { ELECTRON_RUN_AS_NODE: '1' } : {},
                release.source === 'bundled' ? context.extension.packageJSON.version : `npm:${release.version}`
            );

            const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
            if (workspaceFolder) {
                definition.cwd = workspaceFolder.uri;
            }

            return [definition];
        }
    };

    context.subscriptions.push(
        vscode.lm.registerMcpServerDefinitionProvider(providerId, provider)
    );
}
