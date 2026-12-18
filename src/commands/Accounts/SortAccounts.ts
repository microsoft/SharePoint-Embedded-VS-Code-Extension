/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { AccountTreeViewProvider, AccountSortOrder } from '../../views/treeview/account/AccountTreeViewProvider';
import { Command } from '../Command';

export class SortAccounts extends Command {
    public static readonly COMMAND = 'sortAccounts';

    public static async run(): Promise<void> {
        const tree = AccountTreeViewProvider.getInstance();
        const options: (vscode.QuickPickItem & { order: AccountSortOrder })[] = [
            { order: 'admin', label: vscode.l10n.t('Admin'), detail: vscode.l10n.t('Alphabetical by admin UPN') },
            { order: 'label', label: vscode.l10n.t('Label'), detail: vscode.l10n.t('Labeled accounts first, alphabetical by label') },
        ];
        for (const option of options) {
            if (option.order === tree.sortOrder) {
                option.description = vscode.l10n.t('Current');
                option.iconPath = new vscode.ThemeIcon('check');
            }
        }
        const choice = await vscode.window.showQuickPick(options, {
            title: vscode.l10n.t('Sort Accounts'),
            placeHolder: vscode.l10n.t('Order saved accounts by. The signed-in account stays at the top.'),
        });
        if (choice) { tree.sortBy(choice.order); }
    }
}
