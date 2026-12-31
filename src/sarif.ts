import * as vscode from 'vscode';

export interface SarifLocation {
    physicalLocation?: {
        artifactLocation?: {
            uri?: string;
        };
        region?: {
            startLine?: number;
            startColumn?: number;
            endLine?: number;
            endColumn?: number;
        };
    };
}

export interface SarifDriverRule {
    id?: string;
    helpUri?: string;
    shortDescription?: {
        text?: string;
    };
}

export interface SarifResult {
    ruleId?: string;
    fixes?: Array<{
        description?: {
            text?: string;
        };
    }>;
    level?: 'error' | 'warning' | 'note' | 'none';
    message?: {
        text?: string;
    };
    locations?: SarifLocation[];
}

export interface SarifRun {
    properties?: {
        durationMs?: number;
        [key: string]: unknown;
    };
    tool?: {
        driver?: {
            name?: string;
            rules?: SarifDriverRule[];
        };
    };
    results?: SarifResult[];
}

export interface SarifLog {
    runs?: SarifRun[];
}

export function getSarifDurationMs(sarif: SarifLog): number {
    const durations = (sarif.runs ?? [])
        .map((run) => run.properties?.durationMs)
        .filter((duration): duration is number => typeof duration === 'number');

    return durations.reduce((total, duration) => total + duration, 0);
}

export function getSarifResultCount(sarif: SarifLog): number {
    return (sarif.runs ?? []).reduce((total, run) => total + (run.results?.length ?? 0), 0);
}

export function getSarifSourceFileCount(sarif: SarifLog): number {
    const uris = new Set<string>();

    for (const run of sarif.runs ?? []) {
        for (const result of run.results ?? []) {
            for (const location of result.locations ?? []) {
                const uri = location.physicalLocation?.artifactLocation?.uri;
                if (uri) uris.add(uri);
            }
        }
    }

    return uris.size;
}

export function sarifSeverity(level: SarifResult['level']): vscode.DiagnosticSeverity {
    switch (level) {
        case 'error':
            return vscode.DiagnosticSeverity.Error;
        case 'warning':
            return vscode.DiagnosticSeverity.Warning;
        case 'note':
            return vscode.DiagnosticSeverity.Information;
        default:
            return vscode.DiagnosticSeverity.Hint;
    }
}

export function resolveSarifArtifactUri(
    baseUri: vscode.Uri,
    uri: string,
    targetUri?: vscode.Uri,
): vscode.Uri {
    if (uri.startsWith('file:')) {
        return vscode.Uri.parse(uri);
    }

    let decodedUri: string;
    try {
        decodedUri = decodeURIComponent(uri);
    } catch {
        decodedUri = uri;
    }

    const normalizedUri = decodedUri.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+/g, '/');

    if (targetUri) {
        const targetRoot = targetUri.fsPath;
        const normalizedTarget = targetRoot.replace(/\\/g, '/').replace(/\/$/, '');
        const targetName = normalizedTarget.split('/').filter(Boolean).pop();

        if (
            targetName &&
            normalizedUri !== targetName &&
            !normalizedUri.startsWith(`${targetName}/`)
        ) {
            return vscode.Uri.joinPath(targetUri, ...normalizedUri.split('/').filter(Boolean));
        }

        return vscode.Uri.joinPath(targetUri, ...normalizedUri.split('/').filter(Boolean));
    }

    return vscode.Uri.joinPath(baseUri, ...normalizedUri.split('/').filter(Boolean));
}

export function getSarifRuleHelpUri(sarif: SarifLog, ruleId?: string): string | undefined {
    if (!ruleId) return undefined;

    for (const run of sarif.runs ?? []) {
        const rule = run.tool?.driver?.rules?.find((candidate) => candidate.id === ruleId);
        if (rule?.helpUri) return rule.helpUri;
    }

    return undefined;
}

export function mapSarifToDiagnostics(
    sarif: SarifLog,
    baseUri: vscode.Uri,
    targetUri?: vscode.Uri,
): Map<string, vscode.Diagnostic[]> {
    const diagnostics = new Map<string, vscode.Diagnostic[]>();

    for (const run of sarif.runs ?? []) {
        for (const result of run.results ?? []) {
            const message = result.message?.text;
            if (!message) continue;

            for (const location of result.locations ?? []) {
                const uri = location.physicalLocation?.artifactLocation?.uri;
                const region = location.physicalLocation?.region;
                if (!uri) continue;

                const fileUri = resolveSarifArtifactUri(baseUri, uri, targetUri);

                const startLine = Math.max(0, (region?.startLine ?? 1) - 1);
                const startColumn = Math.max(0, (region?.startColumn ?? 1) - 1);
                const endLine = Math.max(
                    startLine,
                    (region?.endLine ?? region?.startLine ?? 1) - 1,
                );
                const endColumn = Math.max(
                    startColumn,
                    (region?.endColumn ?? region?.startColumn ?? 1) - 1,
                );

                const diagnostic = new vscode.Diagnostic(
                    new vscode.Range(startLine, startColumn, endLine, endColumn),
                    message,
                    sarifSeverity(result.level),
                );
                diagnostic.source = 'OALint';
                const helpUri = getSarifRuleHelpUri(sarif, result.ruleId);
                diagnostic.code = helpUri
                    ? {
                          value: result.ruleId ?? 'oalint.unknown',
                          target: vscode.Uri.parse(helpUri),
                      }
                    : (result.ruleId ?? 'oalint.unknown');

                Object.assign(diagnostic, {
                    oalintHelpUri: helpUri,
                    oalintFixes: (result.fixes ?? [])
                        .map((fix) => fix.description?.text)
                        .filter((fix): fix is string => Boolean(fix)),
                });

                const key = fileUri.toString();
                const items = diagnostics.get(key) ?? [];
                items.push(diagnostic);
                diagnostics.set(key, items);
            }
        }
    }

    return diagnostics;
}
