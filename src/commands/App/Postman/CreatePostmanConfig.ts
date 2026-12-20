/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { ContainerType } from "../../../models/schemas";
import { Command } from "../../Command";
import { randomUUID } from 'crypto';
import { GraphProvider } from '../../../services/Graph/GraphProvider';
import { AuthenticationState } from '../../../services/AuthenticationState';
import { preAuthorizeApiClient } from './PreAuthorizeApiClient';

/**
 * Input parameters for creating a Postman config
 */
export interface CreatePostmanConfigParams {
    appId: string;
    objectId: string;
    displayName: string;
    containerType: ContainerType;
}

// Static class that handles the Postman config creation command
export class CreatePostmanConfig extends Command {
    // Command name
    public static readonly COMMAND = 'App.Postman.createConfigFile';

    // Command handler
    public static async run(params?: CreatePostmanConfigParams): Promise<PostmanEnvironmentConfig | undefined> {
        if (!params) {
            return;
        }

        const { appId, objectId, displayName, containerType } = params;
        const graphProvider = GraphProvider.getInstance();

        // Ensure Postman redirect URIs are on the app registration
        await ensurePostmanRedirectUris(graphProvider, objectId, appId);

        // Get tenant info
        const authAccount = AuthenticationState.getCurrentAccountSync();
        const tenantId = authAccount?.tenantId || '';
        const domain = extractDomainFromUsername(authAccount?.username);
        const rootSiteUrl = `https://${domain}.sharepoint.com`;

        // Tenant-wide consent for test tooling is offered only for trial container types.
        if (containerType.billingClassification === 'trial') {
            await preAuthorizeApiClient(appId, displayName, tenantId);
        }

        // Build Postman environment values
        const values: PostmanEnvironmentValue[] = [
            // Collection requests append /v1.0 or /beta themselves.
            {
                key: "GraphUrl",
                value: GRAPH_URL,
                type: "default",
                enabled: true
            },
            // Must match a Web redirect URI ensured on the app registration above.
            {
                key: "CallbackUrl",
                value: API_CLIENT_CALLBACK_URL,
                type: "default",
                enabled: true
            },
            {
                key: "ContainerTypeId",
                value: containerType.id,
                type: "default",
                enabled: true
            },
            {
                key: "ClientID",
                value: appId,
                type: "default",
                enabled: true
            },
            {
                key: "ConsumingTenantId",
                value: tenantId,
                type: "default",
                enabled: true
            },
            {
                key: "TenantName",
                value: domain || '',
                type: "default",
                enabled: true
            },
            {
                key: "RootSiteUrl",
                value: `${rootSiteUrl}/`,
                type: "default",
                enabled: true
            }
        ];

        if (containerType.billingClassification === 'trial') {
            const createSecret = vscode.l10n.t('Create client secret');
            const choice = await vscode.window.showWarningMessage(
                vscode.l10n.t('A client secret is required to use the Postman collection. Would you like to create one for "{0}" now? It will expire in 7 days and be included in the exported environment. Keep it private.', displayName),
                createSecret,
                vscode.l10n.t('Export without secret')
            );
            if (choice === createSecret) {
                try {
                    const current = await graphProvider.containerTypes.get(containerType.id, { noCache: true });
                    if (current?.billingClassification !== 'trial') {
                        throw new Error('Container type is no longer trial');
                    }
                    const app = await graphProvider.applications.get(appId, { useAppId: true });
                    if (!app || app.id !== objectId) {
                        throw new Error('Application identity changed');
                    }
                    const endDateTime = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
                    const secret = await graphProvider.applications.addPassword(
                        objectId, 'SharePoint Embedded trial Postman/Bruno', endDateTime
                    );
                    values.push({ key: "ClientSecret", value: secret, type: "secret", enabled: true });
                } catch {
                    vscode.window.showErrorMessage(vscode.l10n.t('Could not create the trial client secret. Confirm that the container type is still trial, that you can manage the application, and that tenant policies allow a 7-day secret. No environment was exported.'));
                    return;
                }
            } else if (choice !== vscode.l10n.t('Export without secret')) {
                return;
            }
        }

        const envName = `${containerType.name} (appId ${appId})`;
        const pmEnv: PostmanEnvironmentConfig = {
            id: randomUUID(),
            name: envName,
            values: values,
            // eslint-disable-next-line @typescript-eslint/naming-convention
            _postman_variable_scope: "environment",
            // eslint-disable-next-line @typescript-eslint/naming-convention
            _postman_exported_at: (new Date()).toISOString(),
            // eslint-disable-next-line @typescript-eslint/naming-convention
            _postman_exported_using: "Postman/10.13.5"
        };

        return pmEnv;
    }
}

/**
 * Extract domain from username email
 */
function extractDomainFromUsername(username?: string): string {
    if (!username) return '';
    const atIndex = username.indexOf('@');
    if (atIndex === -1) return '';
    const fullDomain = username.substring(atIndex + 1);
    const dotIndex = fullDomain.indexOf('.');
    if (dotIndex !== -1) {
        return fullDomain.substring(0, dotIndex);
    }
    return fullDomain;
}

export const GRAPH_URL = 'https://graph.microsoft.com';
export const API_CLIENT_CALLBACK_URL = 'https://oauth.pstmn.io/v1/callback';

const POSTMAN_REDIRECT_URIS = [
    'https://oauth.pstmn.io/v1/browser-callback',
    API_CLIENT_CALLBACK_URL
];

/**
 * Ensure the app registration has the Postman redirect URIs configured.
 * Adds any missing URIs to web.redirectUris without removing existing ones.
 */
async function ensurePostmanRedirectUris(
    graphProvider: GraphProvider,
    objectId: string,
    appId: string
): Promise<void> {
    try {
        const app = await graphProvider.applications.get(appId, { useAppId: true });
        if (!app) {
            return;
        }

        const existingUris = app.web?.redirectUris ?? [];
        const missingUris = POSTMAN_REDIRECT_URIS.filter(uri => !existingUris.includes(uri));

        if (missingUris.length === 0) {
            return;
        }

        const addUris = vscode.l10n.t('Add redirect URIs');
        const choice = await vscode.window.showInformationMessage(
            vscode.l10n.t(
                'This app registration is missing the required Postman redirect URIs: {0}. Would you like to add them to the "Web" redirect URIs of your app configuration?',
                missingUris.join(', ')
            ),
            addUris,
            vscode.l10n.t('Skip')
        );

        if (choice !== addUris) {
            return;
        }

        await graphProvider.applications.update(app.id!, {
            web: {
                redirectUris: [...existingUris, ...missingUris]
            }
        });

        vscode.window.showInformationMessage(
            vscode.l10n.t('Postman redirect URIs added successfully.')
        );
    } catch (error: any) {
        console.warn('[CreatePostmanConfig] Failed to add Postman redirect URIs:', error.message || error);
        vscode.window.showWarningMessage(
            vscode.l10n.t('Failed to add Postman redirect URIs: {0}', error.message)
        );
    }
}

export interface PostmanEnvironmentValue {
    key: string;
    value: string;
    type: string;
    enabled?: boolean;
}

export type PostmanEnvironmentConfig = {
    id: string;
    name: string;
    values: PostmanEnvironmentValue[];
    // eslint-disable-next-line @typescript-eslint/naming-convention
    _postman_variable_scope: string;
    // eslint-disable-next-line @typescript-eslint/naming-convention
    _postman_exported_at: string;
    // eslint-disable-next-line @typescript-eslint/naming-convention
    _postman_exported_using: string;
};
