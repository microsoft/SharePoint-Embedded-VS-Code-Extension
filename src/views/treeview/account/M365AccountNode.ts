/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { guidSchema } from '../../../models/schemas/shared';
import type { AccountEntry } from '../../../services/Auth/AccountDirectory';
import { AuthenticationState, AuthStateChangeListener, AuthenticatedAccount } from '../../../services/AuthenticationState';
import { DynamicNode } from '../DynamicNode';
import { showAccountDetails } from './AccountEntryNode';

export class M365AccountNode extends DynamicNode implements AuthStateChangeListener {
    private _pendingAccount: AuthenticatedAccount | undefined;
    public account: AccountEntry | undefined;
    public visible = false;

    public constructor(private readonly _refresh: () => void) {
        super(vscode.l10n.t('Signing into your account...'), vscode.TreeItemCollapsibleState.None);
        this.id = 'spe-current-account';
        AuthenticationState.subscribe(this);
    }

    public onBeforeSignIn(): void {
        this._pendingAccount = undefined;
        this._showLoading(vscode.l10n.t('Signing into your account...'));
    }

    public onSignIn(account: AuthenticatedAccount): void {
        this._pendingAccount = account;
        this._showLoading(vscode.l10n.t('Loading your data...'));
    }

    public showReady(): void {
        const account = this._pendingAccount;
        if (!account) { return; }
        this._pendingAccount = undefined;
        this.label = account.username;
        // A green check marks the signed-in row; saved accounts use the plain account icon.
        this.iconPath = new vscode.ThemeIcon('pass-filled', new vscode.ThemeColor('testing.iconPassed'));
        this.contextValue = 'signedinM365';
        const tenant = guidSchema.safeParse(account.tenantId);
        this.setAccount({ id: account.id, username: account.username, tenantId: tenant.data?.toLowerCase(), label: '' });
        this._refresh();
    }

    public setAccount(account: AccountEntry): void {
        this.account = account;
        showAccountDetails(this, account);
        this.tooltip = [vscode.l10n.t('Signed in'), this.tooltip].filter(Boolean).join('\n');
    }

    public onSignInFailed(): void {
        this._pendingAccount = undefined;
        this.visible = false;
        this.account = undefined;
        this._refresh();
    }

    public onSignOut(): void {
        if (AuthenticationState.isSigningIn()) {
            this.onBeforeSignIn();
        } else {
            this.onSignInFailed();
        }
    }

    public getChildren(): DynamicNode[] { return []; }
    public getTreeItem(): vscode.TreeItem { return this; }

    public dispose(): void {
        AuthenticationState.unsubscribe(this);
    }

    private _showLoading(label: string): void {
        this.visible = true;
        this.label = label;
        this.iconPath = new vscode.ThemeIcon('loading~spin');
        this.contextValue = 'signingInM365';
        this.account = undefined;
        showAccountDetails(this);
        this._refresh();
    }
}
