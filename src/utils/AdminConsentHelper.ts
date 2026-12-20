/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import * as http from 'http';
import * as url from 'url';
import { htmlString } from '../views/html/page';

/**
 * Escape a string for safe interpolation into HTML text/attribute content,
 * preventing reflected XSS from attacker-influenced redirect parameters.
 */
function escapeHtml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/**
 * Utility class for handling admin consent flows
 */
export class AdminConsentHelper {
    /**
     * Listen for admin consent response from Azure AD
     */
    public static async listenForAdminConsent(clientId: string, tenantId: string, scopes?: string[]): Promise<boolean> {
        return new Promise<boolean>((resolve, reject) => {
            let resolved = false; // Prevent double resolution

            const server = http.createServer(async (req, res) => {
                type ConsentResponseQuery = {
                    // eslint-disable-next-line @typescript-eslint/naming-convention
                    admin_consent?: string;
                    tenant?: string;
                    error?: string;
                    // eslint-disable-next-line @typescript-eslint/naming-convention
                    error_description?: string;
                    // eslint-disable-next-line @typescript-eslint/naming-convention
                    error_uri?: string;
                };

                const responseParams = url.parse(req.url || '', true).query as ConsentResponseQuery;
                const adminConsent: boolean = responseParams.admin_consent === 'True' ? true : false;
                const authError = responseParams.error;
                const authErrorDescription = responseParams.error_description;
                // Always respond to the browser to prevent hanging
                if (!authError && !authErrorDescription) {
                    // Success case
                    // eslint-disable-next-line @typescript-eslint/naming-convention
                    res.writeHead(200, { 'Content-Type': 'text/html' });
                    res.end(htmlString);

                    if (!resolved) {
                        resolved = true;
                        server.close(() => {
                            resolve(adminConsent);
                        });
                    }
                } else {
                    // Error case - still send response to browser
                    // eslint-disable-next-line @typescript-eslint/naming-convention
                    res.writeHead(200, { 'Content-Type': 'text/html' });
                    res.end(`<html><body><h1>Consent Failed</h1><p>Error: ${escapeHtml(authError ?? '')}</p><p>${escapeHtml(authErrorDescription ?? '')}</p><p>You can close this window.</p></body></html>`);

                    if (!resolved) {
                        resolved = true;
                        server.close(() => {
                            reject(new Error(`Consent failed: ${authError} - ${authErrorDescription}`));
                        });
                    }
                }
            });

            // Timeout of 3 minutes (3 * 60 * 1000 = 180000 milliseconds)
            const timeout = setTimeout(() => {
                if (!resolved) {
                    resolved = true;
                    server.close(() => {
                        reject(new Error('Consent response not received within the allowed timeout.'));
                    });
                }
            }, 3 * 60 * 1000);

            server.listen(0, async () => {
                const port = (<any>server.address()).port;
                const redirectUri = `http://localhost:${port}/redirect`;

                console.log('[AdminConsentHelper] Starting consent flow with redirect URI:', redirectUri);
                console.log('[AdminConsentHelper] Local server listening on port:', port);

                // Small delay to ensure server is fully ready (prevents race condition)
                await new Promise(r => setTimeout(r, 100));

                // With explicit scopes, the v2 endpoint consents to exactly those permissions
                // instead of everything configured on the app registration.
                const adminConsentUrl = scopes?.length
                    ? `https://login.microsoftonline.com/${tenantId}/v2.0/adminconsent?client_id=${clientId}&scope=${encodeURIComponent(scopes.join(' '))}&redirect_uri=${encodeURIComponent(redirectUri)}`
                    : `https://login.microsoftonline.com/${tenantId}/adminconsent?client_id=${clientId}&redirect_uri=${encodeURIComponent(redirectUri)}`;
                await vscode.env.openExternal(vscode.Uri.parse(adminConsentUrl));
            });

            // Clear the timeout if an authorization code is received
            server.on('close', () => {
                clearTimeout(timeout);
            });
        });
    }
}