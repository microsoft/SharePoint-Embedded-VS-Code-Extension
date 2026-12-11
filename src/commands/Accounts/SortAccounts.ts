/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { AccountTreeViewProvider } from '../../views/treeview/account/AccountTreeViewProvider';
import { Command } from '../Command';

export class SortAccountsByAdmin extends Command {
    public static readonly COMMAND = 'sortAccountsByAdmin';

    public static async run(): Promise<void> {
        AccountTreeViewProvider.getInstance().sortBy('admin');
    }
}

export class SortAccountsByLabel extends Command {
    public static readonly COMMAND = 'sortAccountsByLabel';

    public static async run(): Promise<void> {
        AccountTreeViewProvider.getInstance().sortBy('label');
    }
}
