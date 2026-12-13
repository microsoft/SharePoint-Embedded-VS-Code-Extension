import { cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import * as path from 'node:path';
import { runProcess } from './process';
import type { ReviewResult, RunRecord, ValidationResult, WorkerResult } from './types';

async function readResult<T>(file: string | undefined): Promise<T | undefined> {
    if (!file || !existsSync(file)) {return undefined;}
    try {
        return JSON.parse(await readFile(file, 'utf8')) as T;
    } catch {
        return undefined;
    }
}

const bullet = (text: unknown) => (typeof text === 'string' ? text : '').trim().replace(/\r?\n/g, '\n  ');
const list = <T>(value: T[] | undefined): T[] => Array.isArray(value) ? value : [];

const defined = <T>(value: T | undefined): value is T => value !== undefined;

// A worker that crashed records failure.json ({ workerId, status, error }) instead of a WorkerResult.
type StoredWorkerResult = Partial<WorkerResult> & { error?: string };

// The workers' and reviewer's own explanations, so a maintainer can see why a criterion was
// reported blocked (for example, what context was missing) without rerunning the issue.
async function writeReasons(run: RunRecord, directory: string): Promise<boolean> {
    const workers = (await Promise.all(list(run.workers).map(record => readResult<StoredWorkerResult>(record.resultArtifact))))
        .filter(defined)
        .map(result => ({
            workerId: result.workerId ?? 'unknown', role: result.role ?? 'worker', status: result.status ?? 'unknown',
            blockerCode: result.blockerCode ?? null, summary: result.summary ?? '', error: result.error,
            criteria: list(result.criteria), risks: list(result.risks), approvalRequests: list(result.approvalRequests)
        }));
    const reviews = (await Promise.all(list(run.reviewArtifacts).map(file => readResult<Partial<ReviewResult>>(file))))
        .filter(defined)
        .map(review => ({
            workerId: review.workerId ?? 'reviewer', reviewedCommit: review.reviewedCommit, decision: review.decision ?? 'unknown',
            summary: review.summary ?? '', criteria: list(review.criteria), findings: list(review.findings)
        }));
    if (!workers.length && !reviews.length) {return false;}
    await writeFile(path.join(directory, 'reasons.json'), JSON.stringify({ workers, reviews }, null, 2), 'utf8');
    const lines = ['# Why the feature agent stopped', '',
        'Model-written explanations from each worker and review, newest last. Treat them as unverified notes.', ''];
    for (const worker of workers) {
        lines.push(`## Worker ${worker.workerId} (${worker.role}): ${worker.status}${worker.blockerCode ? `, ${worker.blockerCode}` : ''}`, '');
        if (worker.summary) {lines.push(bullet(worker.summary), '');}
        if (worker.error) {lines.push(`Error: ${bullet(worker.error)}`, '');}
        for (const criterion of worker.criteria.filter(c => c.status !== 'satisfied')) {
            lines.push(`- ${criterion.id} ${criterion.status}: ${bullet(criterion.evidence)}`);
        }
        for (const request of worker.approvalRequests) {lines.push(`- Approval request (${request.category}): ${bullet(request.reason)}`);}
        for (const risk of worker.risks) {lines.push(`- Risk: ${bullet(risk)}`);}
        lines.push('');
    }
    for (const review of reviews) {
        lines.push(`## Review ${review.workerId}: ${review.decision}`, '', bullet(review.summary), '');
        for (const criterion of review.criteria.filter(c => c.status !== 'satisfied')) {
            lines.push(`- ${criterion.id} ${criterion.status}: ${bullet(criterion.evidence)}`);
        }
        for (const finding of review.findings) {
            lines.push(`- ${finding.id} ${finding.severity} ${finding.category} (${list(finding.criterionIds).join(', ') || 'general'}): ${bullet(finding.rationale)}`,
                `  Requested change: ${bullet(finding.repassInstruction)}`);
        }
        lines.push('');
    }
    await writeFile(path.join(directory, 'reasons.md'), lines.join('\n'), 'utf8');
    return true;
}

// Maintainer-facing evidence for a stopped run: isolated check output, the candidate diff, and the
// workers' and reviewer's structured explanations. Worker prompts, SDK events and runner credentials are never included.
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
    let reasons = false;
    try {
        reasons = await writeReasons(run, directory);
    } catch (error) {
        console.error(`Could not save worker reasons: ${error instanceof Error ? error.message : String(error)}`);
    }
    await writeFile(path.join(directory, 'summary.json'), JSON.stringify({
        taskId: run.taskId, runId: run.runId, stage, phase: run.phase, repairPasses: run.repass,
        baseCommit: run.baseCommit, candidateCommit: run.integratedCommit ?? null, candidatePatch: patch, reasons,
        progress: run.progress ?? [], validation: attempts
    }, null, 2), 'utf8');
}
