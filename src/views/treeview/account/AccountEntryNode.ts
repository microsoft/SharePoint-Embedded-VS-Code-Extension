/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { AccountEntry, accountEntryKey } from '../../../services/Auth/AccountDirectory';
import { DynamicNode } from '../DynamicNode';

export function showAccountDetails(item: vscode.TreeItem, account?: AccountEntry): void {
    item.description = account ? [account.label, account.tenantId].filter(Boolean).join(' | ') : undefined;
    if (!account) {
        item.tooltip = undefined;
        return;
    }
    const details = [vscode.l10n.t('Admin: {0}', account.username)];
    if (account.tenantId) { details.push(vscode.l10n.t('Tenant: {0}', account.tenantId)); }
    if (account.label) { details.push(vscode.l10n.t('Label: {0}', account.label)); }
    item.tooltip = details.join('\n');
}

export class AccountEntryNode extends DynamicNode {
    public constructor(public readonly account: AccountEntry) {
        super(account.username, vscode.TreeItemCollapsibleState.None);
        this.id = `spe-account:${accountEntryKey(account.id, account.tenantId)}`;
        this.contextValue = 'spe:accountEntry';
        this.iconPath = new vscode.ThemeIcon('account');
        this.command = { command: 'spe.switchAccount', title: vscode.l10n.t('Switch Account'), arguments: [this] };
        showAccountDetails(this, account);
    }

    public getChildren(): DynamicNode[] { return []; }
    public getTreeItem(): vscode.TreeItem { return this; }
}
