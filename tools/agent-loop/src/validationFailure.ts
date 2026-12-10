// Extracts the actionable part of a failed check's output so a repair sees the error, not trailing noise.
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
const MAX_SUMMARY = 6000;
const MAX_BLOCK = 2500;

export interface ValidationFailureSummary {
    // Stable identity of the failure, used to tell a repeated failure from progress.
    signature: string;
    // Safe, short locations such as "deep-links.spec.ts:42" or "src/x.ts(3,1): TS2322".
    locations: string[];
    summary: string;
}

function clean(text: string): string {
    return text.replace(ANSI, '').replace(/\r\n?/g, '\n');
}

function playwrightFailures(stdout: string): { blocks: string[]; locations: string[]; keys: string[] } {
    const lines = stdout.split('\n');
    const blocks: string[] = [];
    const locations: string[] = [];
    const keys: string[] = [];
    const header = /^ {2}\d+\) (?:\[[^\]]+\] › )?(.+?):(\d+):\d+ › (.+?)\s*(?:─+)?\s*$/;
    for (let i = 0; i < lines.length; i++) {
        const match = header.exec(lines[i]);
        if (!match) continue;
        const file = match[1].split(/[\\/]/).pop()!;
        const block: string[] = [lines[i].trim()];
        for (i++; i < lines.length; i++) {
            const line = lines[i];
            if (header.test(line) || /^ {2}\d+ (?:failed|flaky|passed|skipped|did not run|interrupted)/.test(line)) { i--; break; }
            // Attachment paths, retry banners and trace usage carry no diagnostic value for the editor.
            if (/^\s+(?:attachment #\d+:|Usage:|npx playwright show-trace|─{8,}|Error Context:)/.test(line)) {
                while (i + 1 < lines.length && !header.test(lines[i + 1]) && !/^ {2}\d+ (?:failed|flaky|passed)/.test(lines[i + 1])) i++;
                break;
            }
            block.push(line);
        }
        const text = block.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd();
        blocks.push(text.length > MAX_BLOCK ? `${text.slice(0, MAX_BLOCK)}\n[error block truncated]` : text);
        locations.push(`${file}:${match[2]}`);
        const detail = block.filter(line => /^\s+(?:Error|TypeError|ReferenceError|AssertionError|Locator|Expected|Received)\b/.test(line))
            .slice(0, 6).map(line => line.trim()).join(' / ');
        keys.push(`${file}:${match[2]}|${match[3]}|${detail}`);
    }
    return { blocks, locations, keys };
}

export function summarizeValidationFailure(command: string, stdout = '', stderr = ''): ValidationFailureSummary {
    const out = clean(stdout);
    const err = clean(stderr);
    const all = `${out}\n${err}`;
    const parts: string[] = [];
    const locations: string[] = [];
    const keys: string[] = [];

    const playwright = playwrightFailures(out);
    if (playwright.blocks.length) {
        const summary = /^ {2}\d+ failed[\s\S]*$/m.exec(out)?.[0].trim();
        parts.push(`Playwright failures (${playwright.blocks.length}):`, ...playwright.blocks, ...(summary ? ['Summary:', summary] : []));
        locations.push(...playwright.locations);
        keys.push(...playwright.keys);
    }
    const tsErrors = [...new Set(all.split('\n').filter(line => /error TS\d+:/.test(line)).map(line => line.trim()))];
    if (tsErrors.length) {
        parts.push('TypeScript errors:', ...tsErrors.slice(0, 40));
        for (const line of tsErrors) {
            const m = /([\w./-]+\.tsx?)\(\d+,\d+\): error (TS\d+)/.exec(line);
            if (m) locations.push(`${m[1].split('/').pop()} ${m[2]}`);
        }
        keys.push(...tsErrors);
    }
    const lint = /^(\/\S+|[A-Za-z]:\\\S+|\S+\.tsx?)\n(?:\s+\d+:\d+\s+error\s+.+\n?)+/gm;
    const lintBlocks = command.includes('lint') ? [...out.matchAll(lint)].map(m => m[0].trim()) : [];
    if (lintBlocks.length) {
        parts.push('Lint errors:', ...lintBlocks.slice(0, 20));
        keys.push(...lintBlocks.flatMap(block => block.split('\n').filter(line => /\serror\s/.test(line)).map(line => line.trim())));
    }
    const runtime = [...new Set(all.split('\n').filter(line =>
        /Desktop scenario did not compile|Desktop screenshot runtime is unavailable|Xvfb (?:did not start|could not start)|Timed out waiting \d+ms from config\.webServer|Error: Process from config\.webServer|No tests found|Cannot find module|ERR_MODULE_NOT_FOUND|SyntaxError:|npm ERR!|npm error /.test(line))
        .map(line => line.trim()))].slice(0, 12);
    if (runtime.length) {
        parts.push('Harness or build errors:', ...runtime);
        keys.push(...runtime);
    }
    if (!parts.length) {
        const tail = (text: string) => text.trim().slice(-2500);
        parts.push('No structured failure was recognized. Output tails follow.',
            ...(out.trim() ? ['stdout:', tail(out)] : []), ...(err.trim() ? ['stderr:', tail(err)] : []));
        keys.push(tail(out).split('\n').slice(-5).join('\n'), tail(err).split('\n').slice(-5).join('\n'));
    }
    const summary = parts.join('\n\n');
    const signature = `${command}\n${keys.map(key => key.replace(/\d+(?:\.\d+)?m?s\b/g, '#').replace(/\s+/g, ' ')).sort().join('\n')}`;
    return {
        signature,
        locations: [...new Set(locations)].slice(0, 12),
        summary: summary.length > MAX_SUMMARY ? `${summary.slice(0, MAX_SUMMARY)}\n[failure summary truncated]` : summary,
    };
}
