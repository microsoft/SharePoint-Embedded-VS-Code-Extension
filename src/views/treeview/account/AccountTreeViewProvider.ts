/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { AccountDirectory, AccountEntry, accountEntryKey } from '../../../services/Auth/AccountDirectory';
import { VSCodeAuthProvider } from '../../../services/Auth/VSCodeAuthProvider';
import { DynamicNode } from '../DynamicNode';
import { AccountEntryNode } from './AccountEntryNode';
import { M365AccountNode } from './M365AccountNode';

export type AccountSortOrder = 'admin' | 'label';

export class AccountTreeViewProvider implements vscode.TreeDataProvider<DynamicNode> {
    private static _instance: AccountTreeViewProvider | undefined;
    public static readonly viewId = 'spe-accounts';

    private readonly _onDidChangeTreeData = new vscode.EventEmitter<DynamicNode | undefined | void>();
    public readonly onDidChangeTreeData = this._onDidChangeTreeData.event;
    public readonly m365AccountNode = new M365AccountNode(() => this.refresh());
    private _sortBy: AccountSortOrder = 'admin';
    private readonly _collator = new Intl.Collator(undefined, { sensitivity: 'base' });

    private constructor() {}

    public static getInstance(): AccountTreeViewProvider {
        return AccountTreeViewProvider._instance ??= new AccountTreeViewProvider();
    }

    public static resetInstance(): void {
        AccountTreeViewProvider._instance?.dispose();
        AccountTreeViewProvider._instance = undefined;
    }

    public refresh(): void {
        this._onDidChangeTreeData.fire();
    }

    public get sortOrder(): AccountSortOrder {
        return this._sortBy;
    }

    public sortBy(field: AccountSortOrder): void {
        this._sortBy = field;
        this.refresh();
    }

    public getTreeItem(element: DynamicNode): vscode.TreeItem | Promise<vscode.TreeItem> {
        return element.getTreeItem();
    }

    public async getChildren(element?: DynamicNode): Promise<DynamicNode[] | null | undefined> {
        if (element) { return element.getChildren(); }
        if (this.m365AccountNode.visible && !this.m365AccountNode.account) { return [this.m365AccountNode]; }

        let accounts: readonly vscode.AuthenticationSessionAccountInformation[] = [];
        try {
            accounts = await VSCodeAuthProvider.getAccounts();
        } catch {
            void vscode.window.showWarningMessage(vscode.l10n.t('Could not list Microsoft accounts from VS Code. Only the active account is shown.'));
        }

        const entries = AccountDirectory.getInstance().list(accounts);
        const current = this.m365AccountNode.account;
        const key = current && accountEntryKey(current.id, current.tenantId);
        const others = entries.filter(entry => accountEntryKey(entry.id, entry.tenantId) !== key);
        if (current) {
            const saved = entries.find(entry => accountEntryKey(entry.id, entry.tenantId) === key);
            this.m365AccountNode.setAccount({ ...current, label: saved?.label ?? current.label });
        }
        const nodes: DynamicNode[] = others.sort((a, b) => this._compareEntries(a, b)).map(entry => new AccountEntryNode(entry));
        if (this.m365AccountNode.visible) { nodes.unshift(this.m365AccountNode); }
        return nodes;
    }

    public dispose(): void {
        this.m365AccountNode.dispose();
        this._onDidChangeTreeData.dispose();
    }

    private _compareEntries(a: AccountEntry, b: AccountEntry): number {
        const compare = this._collator.compare;
        if (this._sortBy === 'label') {
            if (!a.label && b.label) { return 1; }
            if (a.label && !b.label) { return -1; }
            const labelOrder = compare(a.label, b.label);
            if (labelOrder) { return labelOrder; }
        }
        return compare(a.username, b.username) || compare(a.tenantId ?? '', b.tenantId ?? '');
    }
}
