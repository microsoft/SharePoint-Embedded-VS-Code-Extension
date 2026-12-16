import * as sinon from 'sinon';
import * as vscode from 'vscode';
import { SpeMcpInstaller } from '../../services/SpeMcpInstaller';
import { captureWorkbench } from './captureWorkbench';

export async function run(): Promise<void> {
    const sandbox = sinon.createSandbox();
    sandbox.stub(SpeMcpInstaller.prototype, 'current').resolves({
        source: 'bundled', version: '0.2.0-alpha.2', entrypoint: 'synthetic-launcher.cjs', node: process.execPath
    });
    sandbox.stub(SpeMcpInstaller.prototype, 'latest').resolves({
        version: '0.3.0', registry: 'https://npm.example.test/', integrity: `sha512-${'A'.repeat(86)}==`
    });
    sandbox.stub(SpeMcpInstaller.prototype, 'install').rejects(new Error('Preview must not install a package.'));
    try {
        await vscode.commands.executeCommand('workbench.view.extension.sharepoint-embedded');
        await captureWorkbench(async workbench => {
            await workbench.getByText('Install / Update SPE MCP', { exact: true }).click({ timeout: 10_000 });
            return workbench.locator('.quick-input-widget')
                .filter({ has: workbench.getByText('Install version 0.3.0', { exact: true }) })
                .filter({ has: workbench.getByText('Latest on npm (https://npm.example.test/)', { exact: true }) })
                .filter({ has: workbench.getByText('Current SPE MCP version: 0.2.0-alpha.2 (bundled)', { exact: true }) });
        });
    } finally {
        sandbox.restore();
    }
}
