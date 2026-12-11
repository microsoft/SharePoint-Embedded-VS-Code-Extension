/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { VSCodeAuthProvider, VSCodeAuthConfig } from './VSCodeAuthProvider';
import { clientId } from '../../client';
import { decodeJwt, getJwtTenantId } from '../../utils/token';

/**
 * Authentication provider specifically configured for Microsoft Graph operations
 * including container type management, applications, and other Graph resources.
 */
export class GraphAuthProvider extends VSCodeAuthProvider {
    private static readonly GRAPH_SCOPES = [
        'https://graph.microsoft.com/.default'
    ];

    private static _instance: GraphAuthProvider | undefined;
    private _signedInTenantId: string | undefined;

    constructor(private readonly _tenantId?: string) {
        const config: VSCodeAuthConfig = {
            clientId,
            scopes: GraphAuthProvider.GRAPH_SCOPES,
            tenantId: _tenantId
        };
        super(config);
    }

    protected validateSession(session: vscode.AuthenticationSession, account?: vscode.AuthenticationSessionAccountInformation): void {
        super.validateSession(session, account);
        const expectedTenant = this._tenantId ?? this._signedInTenantId;
        if (expectedTenant) {
            const tenantId = getJwtTenantId(decodeJwt(session.accessToken));
            if (typeof tenantId !== 'string' || tenantId.toLowerCase() !== expectedTenant.toLowerCase()) {
                throw new Error(vscode.l10n.t('Microsoft sign-in did not return the requested tenant. Try switching again.'));
            }
        }
    }

    /**
     * Get or create the singleton. Calls without a tenant keep the instance
     * selected by AuthenticationState, including its tenant-specific session.
     */
    public static getInstance(tenantId?: string): GraphAuthProvider {
        if (GraphAuthProvider._instance && tenantId !== undefined && GraphAuthProvider._instance._tenantId !== tenantId) {
            GraphAuthProvider.resetInstance();
        }
        return GraphAuthProvider._instance ??= new GraphAuthProvider(tenantId);
    }

    public static useSignedInProvider(provider: GraphAuthProvider, tenantId: string): void {
        GraphAuthProvider.resetInstance();
        // A first switch may use the common authority before we know the tenant.
        provider._signedInTenantId = tenantId;
        GraphAuthProvider._instance = provider;
    }

    /**
     * Reset the singleton instance (useful for testing or tenant changes)
     * Also resets GraphProvider to ensure consistency
     */
    public static resetInstance(): void {
        GraphAuthProvider._instance = undefined;
        
        // Also reset GraphProvider since it depends on GraphAuthProvider
        try {
            const { GraphProvider: graphProvider } = require('../Graph/GraphProvider');
            graphProvider.resetInstance();
        } catch {
            // GraphProvider might not be loaded yet, ignore
        }
    }
}