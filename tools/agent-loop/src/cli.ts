import { appendFileSync } from 'node:fs';
import {
    createExecutionPlan,
    runContract,
    validateContractCommand,
    type ImplementationStage
} from './orchestrator';
import { describeImplementationFailure, IncompleteWorkersError } from './implementationDiagnostics';
import { writeFailureBundle } from './failureBundle';
import type { RunRecord } from './types';

let stage: ImplementationStage = 'contract';
let activeRun: RunRecord | undefined;
const failureBundle = process.env.AGENT_LOOP_FAILURE_BUNDLE;

async function saveFailureBundle(): Promise<void> {
    if (!failureBundle || !activeRun) return;
    try {
        await writeFailureBundle(activeRun, failureBundle, stage);
    } catch (error) {
        console.error(`Could not save failure diagnostics: ${error instanceof Error ? error.message : String(error)}`);
    }
}
const diagnosticsFile = process.env.AGENT_LOOP_DIAGNOSTICS_FILE;

function recordDiagnostic(message: string): void {
    if (diagnosticsFile) {
        appendFileSync(diagnosticsFile, `${message}\n`, 'utf8');
    }
}

async function main(): Promise<void> {
    const [command, contractPath] = process.argv.slice(2);

    if (!command || !contractPath || !['validate', 'plan', 'run', 'run-feature'].includes(command)) {
        printUsage();
        process.exitCode = 1;
        return;
    }

    if (command === 'validate') {
        const loaded = await validateContractCommand(contractPath);
        console.log(`Valid contract: ${loaded.contract.taskId}`);
        return;
    }

    if (command === 'plan') {
        console.log(JSON.stringify(await createExecutionPlan(contractPath), null, 2));
        return;
    }

    const result = await runContract({
        contractPath,
        featureRun: command === 'run-feature',
        onRunCreated: run => { activeRun = run; },
        onRecovery: (role, newOfflinePlan) => {
            recordDiagnostic(`Feature agent retrying worker: ${role}`);
            if (newOfflinePlan) recordDiagnostic(`Feature agent trying offline alternative: ${role}`);
        },
        onStage: value => {
            stage = value;
            recordDiagnostic(`Feature agent stage: ${value}`);
        }
    });
    const handedOff = result.phase === 'awaiting-human-acceptance';
    if (diagnosticsFile && !handedOff) {
        if (result.repairFocus) recordDiagnostic(`Feature repair focus: ${result.repairFocus}`);
        const reason = result.publicStopReason ?? (result.errors.includes('Required validation still fails after repass budget')
            ? 'Required validation did not pass within the retry budget.'
            : 'Independent review did not approve the change.');
        recordDiagnostic(`Feature agent blocked: ${reason}`);
        await saveFailureBundle();
        process.exitCode = 2;
        return;
    }
    console.log(JSON.stringify({
        runId: result.runId,
        taskId: result.taskId,
        phase: result.phase,
        model: result.sdkRuntime.model,
        integrationBranch: result.integrationBranch,
        integratedCommit: result.integratedCommit,
        repass: result.repass,
        reviewAdvisories: result.reviewAdvisories ?? [],
        artifactsDir: result.artifactsDir,
        errors: result.errors
    }, null, 2));

    if (!handedOff) {
        process.exitCode = 2;
    }
}

function printUsage(): void {
    console.error([
        'Usage:',
        '  npm run agent:validate -- <contract.json>',
        '  npm run agent:plan -- <contract.json>',
        '  npm run agent:run -- <contract.json>',
        '  node tools/agent-loop/dist/cli.js run-feature <GitHub issue contract.json>'
    ].join('\n'));
}

main().catch(async error => {
    process.exitCode = 1;
    if (diagnosticsFile) {
        if (error instanceof IncompleteWorkersError && error.focus) recordDiagnostic(`Feature repair focus: ${error.focus}`);
        recordDiagnostic(describeImplementationFailure(stage, error));
    } else {
        console.error(error instanceof Error ? error.stack ?? error.message : String(error));
    }
    await saveFailureBundle();
});
