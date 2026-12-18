/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { l10n, type AuthenticationSessionAccountInformation } from 'vscode';
import { z } from 'zod';
import { guidSchema } from '../../models/schemas/shared';
import type { AuthenticatedAccount } from '../AuthenticationState';
import { LocalStorageService, StorageProvider } from '../StorageProvider';

const accountEntrySchema = z.object({
    id: z.string().min(1),
    username: z.string(),
    tenantId: guidSchema.optional(),
    label: z.string(),
});

const accountEntriesSchema = z.array(accountEntrySchema);
export type AccountEntry = z.infer<typeof accountEntrySchema>;

export function accountEntryKey(id: string, tenantId?: string): string {
    return JSON.stringify([id, tenantId?.toLowerCase()]);
}

export class AccountDirectory {
    private static readonly _storageKey = 'spe:accountDirectory';
    private static _instance: AccountDirectory | undefined;
    private _pendingWrite: Promise<void> = Promise.resolve();

    public constructor(private readonly _storage: LocalStorageService) {}

    public static getInstance(): AccountDirectory {
        return AccountDirectory._instance ??= new AccountDirectory(StorageProvider.get().global);
    }

    public list(accounts: readonly AuthenticationSessionAccountInformation[]): AccountEntry[] {
        const stored = this._read();
        // VS Code's account list is the source of truth for which accounts appear. Saved tenants and
        // labels are kept for an account VS Code no longer reports and come back if it is added again.
        const reported = new Set(accounts.map(account => account.id));
        const entries = new Map<string, AccountEntry>();
        const knownAccounts = new Set<string>();
        for (const entry of stored) {
            if (entry.tenantId && reported.has(entry.id)) {
                entries.set(accountEntryKey(entry.id, entry.tenantId), entry);
                knownAccounts.add(entry.id);
            }
        }
        const labels = new Map(stored.filter(entry => !entry.tenantId).map(entry => [entry.id, entry.label]));
        for (const account of accounts) {
            if (!knownAccounts.has(account.id)) {
                entries.set(accountEntryKey(account.id), {
                    id: account.id,
                    username: account.label,
                    label: labels.get(account.id) ?? '',
                });
            }
        }
        return [...entries.values()];
    }

    public async remember(account: AuthenticatedAccount): Promise<void> {
        const tenant = guidSchema.safeParse(account.tenantId);
        if (!tenant.success) { return; }
        const tenantId = tenant.data.toLowerCase();
        await this._update(entries => {
            const previous = entries.find(entry => accountEntryKey(entry.id, entry.tenantId) === accountEntryKey(account.id, tenantId));
            const pending = entries.find(entry => entry.id === account.id && !entry.tenantId);
            if (previous?.username === account.username && !pending) { return; }
            return [
                ...entries.filter(entry => entry.id !== account.id || (entry.tenantId && entry.tenantId.toLowerCase() !== tenantId)),
                { id: account.id, username: account.username, tenantId, label: previous?.label ?? pending?.label ?? '' },
            ];
        });
    }

    public async setLabel(account: AccountEntry, label: string): Promise<void> {
        const key = accountEntryKey(account.id, account.tenantId);
        await this._update(entries => {
            const previous = entries.find(entry => accountEntryKey(entry.id, entry.tenantId) === key);
            const resolved = account.tenantId ? [] : entries.filter(entry => entry.id === account.id && entry.tenantId);
            // An edit opened before the first sign-in may finish after the row gained a tenant.
            if (!previous && resolved.length > 1) {
                throw new Error(l10n.t('This account now has multiple tenants. Edit the label on a specific tenant row.'));
            }
            const entry = previous ?? resolved[0] ?? account;
            const entryKey = accountEntryKey(entry.id, entry.tenantId);
            return [...entries.filter(item => accountEntryKey(item.id, item.tenantId) !== entryKey), { ...entry, label }];
        });
    }

    private _read(): AccountEntry[] {
        return accountEntriesSchema.parse(this._storage.getValue<unknown>(AccountDirectory._storageKey) ?? []);
    }

    private _update(edit: (entries: AccountEntry[]) => AccountEntry[] | undefined): Promise<void> {
        const write = this._pendingWrite.then(async () => {
            const entries = edit(this._read());
            if (entries) {
                await this._storage.setValue(AccountDirectory._storageKey, accountEntriesSchema.parse(entries));
            }
        });
        // Report failures to the caller without blocking subsequent edits.
        this._pendingWrite = write.catch(() => {});
        return write;
    }
}
