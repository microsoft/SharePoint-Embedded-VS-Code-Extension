/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Command } from './../Command';
import * as vscode from 'vscode';
import { AuthenticationState } from '../../services/AuthenticationState';
import { AccountEntryNode } from '../../views/treeview/account/AccountEntryNode';

export class SwitchAccount extends Command {
    public static readonly COMMAND = 'switchAccount';

    public static async run(item?: unknown): Promise<void> {
        try {
            // The existing active-row action still opens the Microsoft account picker.
            await AuthenticationState.switchAccount(item instanceof AccountEntryNode ? item.account : undefined);
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            void vscode.window.showErrorMessage(vscode.l10n.t('Failed to switch account: {0}', message));
        }
    }
}
