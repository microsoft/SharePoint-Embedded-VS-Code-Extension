/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as Graph from '@microsoft/microsoft-graph-client';
import * as vscode from 'vscode';
import { getInstallationId } from '../installationId';
import { ClientTelemetryIdMiddleware } from './ClientTelemetryIdMiddleware';

/** The SDK's default chain, plus the installation ID when VS Code telemetry is enabled. */
export function createGraphMiddlewareChain(authProvider: Graph.AuthenticationProvider): Graph.Middleware[] {
    const chain = Graph.MiddlewareFactory.getDefaultMiddlewareChain(authProvider);
    chain.splice(-1, 0, new ClientTelemetryIdMiddleware(getSendableInstallationId));
    return chain;
}

function getSendableInstallationId(): string | undefined {
    try {
        return vscode.env.isTelemetryEnabled ? getInstallationId() : undefined;
    } catch {
        // Telemetry must never fail a Graph request.
        return undefined;
    }
}
