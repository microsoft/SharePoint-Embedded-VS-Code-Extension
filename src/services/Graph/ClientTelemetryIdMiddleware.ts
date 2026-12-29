/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Context, Middleware } from '@microsoft/microsoft-graph-client';

export const CLIENT_TELEMETRY_ID_HEADER = 'SPE-Client-Telemetry-Id';

const SPE_GRAPH_PATH = /^\/(v1\.0|beta)\/(storage\/filestorage|drives)(\/|$)/i;

/** True only for SharePoint Embedded resources on Microsoft Graph itself. */
export function isSharePointEmbeddedGraphUrl(url: string): boolean {
    try {
        const { protocol, host, pathname } = new URL(url);
        return protocol === 'https:' && host === 'graph.microsoft.com' && SPE_GRAPH_PATH.test(pathname);
    } catch {
        return false;
    }
}

/**
 * Sends the random installation ID on SharePoint Embedded Graph requests.
 *
 * Must sit directly before the HTTP handler. The SDK's redirect handler drops only
 * `Authorization` when it leaves Graph, so the target has to be re-checked on every hop to
 * keep the ID off pre-authenticated download URLs.
 */
export class ClientTelemetryIdMiddleware implements Middleware {
    private _next: Middleware | undefined;

    /** @param _getId returns undefined when no ID may be sent, e.g. telemetry is turned off. */
    public constructor(private readonly _getId: () => string | undefined) { }

    public setNext(next: Middleware): void {
        this._next = next;
    }

    public async execute(context: Context): Promise<void> {
        const request = context.request as { url?: string } | string;
        const url = typeof request === 'string' ? request : request?.url ?? '';

        const headers = withoutClientTelemetryId((context.options as { headers?: unknown } | undefined)?.headers);
        const id = isSharePointEmbeddedGraphUrl(url) ? this._getId() : undefined;
        if (id) { headers[CLIENT_TELEMETRY_ID_HEADER] = id; }
        context.options = { ...context.options, headers } as Context['options'];

        if (this._next) { await this._next.execute(context); }
    }
}

/** Copy any header container into a plain object, leaving out a previously attached ID. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function withoutClientTelemetryId(headers: any): Record<string, string> {
    const result: Record<string, string> = {};
    const entries: Iterable<[string, string]> =
        !headers ? []
            : typeof headers[Symbol.iterator] === 'function' ? headers
                : Object.entries(headers) as [string, string][];
    for (const [name, value] of entries) {
        if (name.toLowerCase() !== CLIENT_TELEMETRY_ID_HEADER.toLowerCase()) { result[name] = value; }
    }
    return result;
}
