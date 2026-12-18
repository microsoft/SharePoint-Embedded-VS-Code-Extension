/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { AccountDirectory } from '../../services/Auth/AccountDirectory';
import { AccountEntryNode } from '../../views/treeview/account/AccountEntryNode';
import { AccountTreeViewProvider } from '../../views/treeview/account/AccountTreeViewProvider';
import { M365AccountNode } from '../../views/treeview/account/M365AccountNode';
import { Command } from '../Command';

export class EditAccountLabel extends Command {
    public static readonly COMMAND = 'editAccountLabel';

    public static async run(item?: unknown): Promise<void> {
        const account = item instanceof AccountEntryNode || item instanceof M365AccountNode ? item.account : undefined;
        if (!account) { return; }

        const label = await vscode.window.showInputBox({
            title: vscode.l10n.t('Edit Account Label'),
            prompt: vscode.l10n.t('Enter a label for {0}, or leave it empty to clear the label.', account.username),
            value: account.label,
        });
        if (label === undefined) { return; }

        try {
            await AccountDirectory.getInstance().setLabel(account, label);
            AccountTreeViewProvider.getInstance().refresh();
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            void vscode.window.showErrorMessage(vscode.l10n.t('Failed to save the account label: {0}', message));
        }
    }
}
