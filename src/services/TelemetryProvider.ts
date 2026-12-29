/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import TelemetryReporter from '@vscode/extension-telemetry';
import { telemetryKey } from '../client';
import { createHash, randomUUID } from 'crypto';
import { TelemetryEvent, TelemetryErrorEvent } from '../models/telemetry/telemetry';
import { getInstallationId } from './installationId';
import { AuthenticationState } from './AuthenticationState';

export class TelemetryProvider {
    public static readonly instance: TelemetryProvider = new TelemetryProvider();
    private reporter: TelemetryReporter;
    private _sessionId;
    private _sessionStartTime;

    public constructor() {
        this.reporter = new TelemetryReporter('');
        this._sessionId = randomUUID();
        this._sessionStartTime = Date.now();
    }

    public async send(ev: TelemetryEvent): Promise<void> {
        ev.addProperty("installationId", getInstallationId());
        const account = AuthenticationState.getCurrentAccountSync();
        if (account) {
            // Hash the UPN and tenant ID (both EUII) before sending so the raw
            // identity never leaves the client.
            ev.addProperty("userId", createHash('sha256').update(account.username).digest('hex'));
            ev.addProperty("tenantId", createHash('sha256').update(account.tenantId).digest('hex'));
        }
        if (ev instanceof TelemetryErrorEvent) {
            this.sendTelemetryErrorEvent(ev);
        } else {
            this.sendTelemetryEvent(ev);
        }
    }

    public sendTelemetryEvent(ev: TelemetryEvent): void {
        if (this.reporter) {
            ev.addProperty("sessionId", this._sessionId);
            ev.addProperty("sessionDurationMinutes", ((Date.now() - this._sessionStartTime) / 60000).toString());
            this.reporter.sendTelemetryEvent(ev.name, ev.properties);
        }
    }

    public sendTelemetryErrorEvent(ev: TelemetryErrorEvent): void {
        if (this.reporter) {
            ev.addProperty("sessionId", this._sessionId);
            ev.addProperty("sessionDurationMinutes", ((Date.now() - this._sessionStartTime) / 60000).toString());
            this.reporter.sendTelemetryErrorEvent(ev.name, ev.properties);
        }
    }

    public dispose() {
        if (this.reporter) {
            this.reporter.dispose();
        }
    }
}
