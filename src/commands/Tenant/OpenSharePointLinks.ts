/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { Command } from '../Command';
import { GraphProvider } from '../../services/Graph/GraphProvider';
import { AuthenticationState } from '../../services/AuthenticationState';

const rootSiteUrlByTenant = new Map<string, string>();

/**
 * Resolve the signed-in tenant's SharePoint root site URL. Prefers Graph's root site (correct for
 * custom domains and sovereign clouds), then the tenant's initial *.onmicrosoft.com domain.
 */
export async function resolveSharePointRootUrl(): Promise<string | undefined> {
    const tenantId = AuthenticationState.getCurrentAccountSync()?.tenantId;
    if (tenantId && rootSiteUrlByTenant.has(tenantId)) {
        return rootSiteUrlByTenant.get(tenantId);
    }

    const client = GraphProvider.getInstance().client;
    let rootUrl: string | undefined;
    try {
        const site = await client.api('/sites/root').select('webUrl').get();
        if (typeof site?.webUrl === 'string') {
            rootUrl = new URL(site.webUrl).origin;
        }
    } catch {
        // Fall back to the tenant's initial domain.
    }

    if (!rootUrl) {
        try {
            const org = await client.api('/organization').select('verifiedDomains').get();
            const initial = (org?.value?.[0]?.verifiedDomains ?? [])
                .find((d: any) => d?.isInitial && typeof d.name === 'string')?.name as string | undefined;
            const prefix = initial?.toLowerCase().endsWith('.onmicrosoft.com')
                ? initial.slice(0, -'.onmicrosoft.com'.length)
                : undefined;
            if (prefix && /^[a-z0-9-]+$/i.test(prefix)) {
                rootUrl = `https://${prefix}.sharepoint.com`;
            }
        } catch {
            // Reported by the caller.
        }
    }

    if (rootUrl && tenantId) {
        rootSiteUrlByTenant.set(tenantId, rootUrl);
    }
    return rootUrl;
}

/** `https://contoso.sharepoint.com` → `https://contoso-admin.sharepoint.com` */
export function toAdminUrl(rootUrl: string): string {
    const url = new URL(rootUrl);
    const [tenant, ...rest] = url.hostname.split('.');
    return `${url.protocol}//${tenant}-admin.${rest.join('.')}`;
}

async function openResolved(toUrl: (rootUrl: string) => string): Promise<void> {
    const rootUrl = await resolveSharePointRootUrl();
    if (!rootUrl) {
        vscode.window.showErrorMessage(vscode.l10n.t('Could not determine the SharePoint address for this tenant.'));
        return;
    }
    await vscode.env.openExternal(vscode.Uri.parse(toUrl(rootUrl)));
}

export class OpenSharePointAdminCenter extends Command {
    public static readonly COMMAND = 'Tenant.openSharePointAdminCenter';

    public static async run(): Promise<void> {
        await openResolved(toAdminUrl);
    }
}

export class OpenSharePointSite extends Command {
    public static readonly COMMAND = 'Tenant.openSharePointSite';

    public static async run(): Promise<void> {
        await openResolved(rootUrl => rootUrl);
    }
}
