/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { GraphProvider } from '../../services/Graph/GraphProvider';

/**
 * SharePoint Embedded only creates container types whose owning app is registered in the
 * signed-in tenant. Check before calling Graph so a foreign app fails fast with a clear message
 * instead of after 30 seconds of retries. Unexpected lookup errors don't block; the service
 * still enforces ownership.
 */
export async function ensureTenantOwnedOwningApp(appId: string): Promise<boolean> {
    try {
        const app = await GraphProvider.getInstance().applications.get(appId, { useAppId: true });
        if (app) {
            return true;
        }
    } catch (error: any) {
        console.warn('[ensureTenantOwnedOwningApp] Ownership lookup failed:', error?.message || error);
        return true;
    }

    vscode.window.showErrorMessage(
        vscode.l10n.t('The owning app {0} is not registered in this tenant. Choose or create an app in this tenant to own the container type.', appId)
    );
    return false;
}

/** User-facing message for a failed container type create, explaining authorization denials. */
export function describeContainerTypeCreateFailure(error: any): string {
    const status = error?.statusCode ?? error?.response?.status;
    if (status === 403 || /accessDenied|Forbidden/i.test(String(error?.code ?? ''))) {
        return vscode.l10n.t('You don\'t have permission to create this container type. The owning app must be registered in this tenant, and you must be a SharePoint Embedded Administrator or Global Administrator unless self-service container type creation is enabled.');
    }
    return vscode.l10n.t('Failed to create container type: {0}', error?.message ?? String(error));
}
