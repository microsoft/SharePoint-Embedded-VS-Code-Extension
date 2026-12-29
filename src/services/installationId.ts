/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { randomUUID } from 'crypto';
import { StorageProvider } from './StorageProvider';

const STORAGE_KEY = 'SharePointEmbeddedTelemetryInstallationId';

/**
 * Random ID for this extension installation. Not derived from the user, tenant or machine,
 * and not registered with `setKeysForSync`, so it never follows the user to another machine.
 */
export function getInstallationId(): string {
    const storage = StorageProvider.get().global;
    let id = storage.getValue<string>(STORAGE_KEY);
    if (!id) {
        id = randomUUID();
        storage.setValue(STORAGE_KEY, id);
    }
    return id;
}
