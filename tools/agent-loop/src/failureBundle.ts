import { cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import * as path from 'node:path';
import { runProcess } from './process';
import type { RunRecord, ValidationResult } from './types';

// Maintainer-facing evidence for a stopped run: isolated check output and the candidate diff.
// Worker prompts, SDK events and runner credentials are never included.
export async function writeFailureBundle(run: RunRecord, directory: string, stage: string): Promise<void> {
    await mkdir(directory, { recursive: true });
    const validationDir = path.join(run.artifactsDir, 'validation');
    const attempts: Array<{ attempt: string; results: Array<Partial<ValidationResult>> }> = [];
    if (existsSync(validationDir)) {
        await cp(validationDir, path.join(directory, 'validation'), { recursive: true });
        for (const name of (await readdir(validationDir)).filter(file => /^result-\d+\.json$/.test(file)).sort()) {
            const results = JSON.parse(await readFile(path.join(validationDir, name), 'utf8')) as ValidationResult[];
            attempts.push({
                attempt: name.replace(/^result-|\.json$/g, ''),
                results: results.map(({ command, status, exitCode, durationSeconds, failureSummary, failureLocations, baseline }) =>
                    ({ command, status, exitCode, durationSeconds, failureSummary, failureLocations, baseline }))
            });
        }
    }
    let patch = false;
    if (run.integratedCommit && /^[0-9a-f]{40}$/.test(run.integratedCommit)) {
        const diff = await runProcess('git', ['--no-pager', 'diff', '--no-ext-diff', '--no-textconv', '--binary',
            run.baseCommit, run.integratedCommit, '--'], { cwd: run.repoRoot, timeoutMs: 60_000 });
        if (diff.exitCode === 0 && diff.stdout) {
            await writeFile(path.join(directory, 'candidate.patch'), diff.stdout, 'utf8');
            patch = true;
        }
    }
    await writeFile(path.join(directory, 'summary.json'), JSON.stringify({
        taskId: run.taskId, runId: run.runId, stage, phase: run.phase, repairPasses: run.repass,
        baseCommit: run.baseCommit, candidateCommit: run.integratedCommit ?? null, candidatePatch: patch,
        progress: run.progress ?? [], validation: attempts
    }, null, 2), 'utf8');
}
