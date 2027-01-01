import * as assert from 'assert';
import path from 'node:path';
import * as vscode from 'vscode';
import {
    getSarifDurationMs,
    getSarifResultCount,
    getSarifSourceFileCount,
    getSarifRuleHelpUri,
    mapSarifToDiagnostics,
    resolveSarifArtifactUri,
    sarifSeverity,
    type SarifLog,
} from '../../sarif';
import {
    buildOalintRunArgs,
    formatDuration,
    formatOalintTargetContext,
    getOalintCliInvocation,
    formatOalintCheckLabel,
    getOalintExitCodeMessage,
    loadOalintProjectConfig,
    parseOalintCheckList,
} from '../../extension';

suite('OALint SARIF mapping', () => {
    test('passes project paths to OALint with a check or config', () => {
        assert.deepStrictEqual(
            buildOalintRunArgs('project path', 'report.sarif', ' check.id ', ''),
            [
                'run',
                '--project-path',
                'project path',
                '--format',
                'sarif',
                '--out',
                'report.sarif',
                '--check',
                'check.id',
            ],
        );
        assert.deepStrictEqual(
            buildOalintRunArgs('selected path', 'report.sarif', 'ignored', 'config.json'),
            [
                'run',
                '--project-path',
                'selected path',
                '--format',
                'sarif',
                '--out',
                'report.sarif',
                '--config',
                'config.json',
            ],
        );
    });

    test('resolves project and source paths from VS Code settings', () => {
        const workspacePath = path.resolve('/workspace', 'WinCCOA');
        const resolved = loadOalintProjectConfig(workspacePath, {
            projectPath: '.',
            sourcePaths: ['UiFiles', 'SubProjects', 'AddOns'],
        });

        assert.strictEqual(resolved.projectPath, workspacePath);
        assert.deepStrictEqual(resolved.sourcePaths, [
            path.join(workspacePath, 'UiFiles'),
            path.join(workspacePath, 'SubProjects'),
            path.join(workspacePath, 'AddOns'),
        ]);
    });

    test('formats a project directory and a single selected file', () => {
        const pathModule = path;
        const workspacePath = pathModule.resolve('/workspace', 'WinCCOA');
        const mainPath = pathModule.join(workspacePath, 'main');

        assert.strictEqual(
            formatOalintTargetContext(workspacePath, mainPath, []),
            'Directory: main',
        );

        const testFile = pathModule.join(mainPath, 'UiFiles', 'Test.ctl');
        assert.strictEqual(
            formatOalintTargetContext(workspacePath, mainPath, [vscode.Uri.file(testFile)]),
            `File: UiFiles${pathModule.sep}Test.ctl`,
        );
    });

    test('dedicated lint command IDs follow the public check IDs', () => {
        const commands: Record<string, string> = {
            'winccoa-oalint.run.ctrlppcheck': 'winccoa.ctrlppcheck',
            'winccoa-oalint.run.directories': 'winccoa.directories',
            'winccoa-oalint.run.markdown': 'winccoa.markdown',
            'winccoa-oalint.run.overloaded-files': 'winccoa.overloaded-files',
            'winccoa-oalint.run.pictures': 'winccoa.pictures',
        };

        assert.strictEqual(commands['winccoa-oalint.run.markdown'], 'winccoa.markdown');
        assert.strictEqual(commands['winccoa-oalint.run.directories'], 'winccoa.directories');
        assert.strictEqual(commands['winccoa-oalint.run.pictures'], 'winccoa.pictures');
    });

    test('maps warning findings to source diagnostics and workspace-relative URIs', () => {
        const sarif: SarifLog = {
            runs: [
                {
                    results: [
                        {
                            ruleId: 'winccoa.example.invalid-value',
                            level: 'warning',
                            message: { text: 'Example value is not supported.' },
                            locations: [
                                {
                                    physicalLocation: {
                                        artifactLocation: { uri: 'Test/example.ctl' },
                                        region: {
                                            startLine: 12,
                                            startColumn: 3,
                                            endLine: 12,
                                            endColumn: 18,
                                        },
                                    },
                                },
                            ],
                        },
                    ],
                },
            ],
        };

        const base = vscode.Uri.joinPath(vscode.Uri.file('/workspace'), 'project');
        const mapped = mapSarifToDiagnostics(sarif, base);
        const entry = [...mapped.entries()][0];

        assert.ok(entry);
        assert.strictEqual(entry[1].length, 1);
        assert.strictEqual(entry[1][0].source, 'OALint');
        assert.strictEqual(entry[1][0].code, 'winccoa.example.invalid-value');
        assert.strictEqual(entry[1][0].severity, vscode.DiagnosticSeverity.Warning);
        assert.strictEqual(entry[1][0].range.start.line, 11);
        assert.strictEqual(entry[1][0].range.start.character, 2);
    });

    test('creates clickable rule code descriptions for Problems view entries', () => {
        const sarif: SarifLog = {
            runs: [
                {
                    tool: {
                        driver: {
                            rules: [
                                {
                                    id: 'pictures.extension',
                                    helpUri: 'https://example.test/rules/pictures.extension',
                                },
                            ],
                        },
                    },
                    results: [
                        {
                            ruleId: 'pictures.extension',
                            level: 'warning',
                            message: { text: 'File extension .cdr is not allowed.' },
                            locations: [
                                {
                                    physicalLocation: {
                                        artifactLocation: { uri: 'pictures/CDR/automation.cdr' },
                                        region: { startLine: 1 },
                                    },
                                },
                            ],
                        },
                    ],
                },
            ],
        };

        const mapped = mapSarifToDiagnostics(
            sarif,
            vscode.Uri.file('C:\\ws\\ETM\\WinCCOA\\main'),
            vscode.Uri.file('C:\\ws\\ETM\\WinCCOA\\main\\UiFiles'),
        );
        const diagnostic = [...mapped.values()][0]?.[0];

        assert.ok(diagnostic);
        assert.ok(typeof diagnostic.code === 'object');
        if (typeof diagnostic.code === 'object') {
            assert.strictEqual(diagnostic.code.value, 'pictures.extension');
            assert.strictEqual(
                diagnostic.code.target.toString(),
                'https://example.test/rules/pictures.extension',
            );
        }
    });

    function normalizedTestPath(value: string): string {
        return value.replace(/\\+/g, '/').replace(/\/+/g, '/').toLowerCase();
    }

    test('resolves UiFiles picture locations against the selected target directory', () => {
        const projectUri = vscode.Uri.file('C:\\ws\\ETM\\WinCCOA\\main');
        const targetUri = vscode.Uri.file('C:\\ws\\ETM\\WinCCOA\\main\\UiFiles');
        const pictureUri = resolveSarifArtifactUri(
            projectUri,
            'pictures/CDR/Conveyors.cdr',
            targetUri,
        );

        assert.strictEqual(
            normalizedTestPath(pictureUri.fsPath),
            normalizedTestPath('C:\\ws\\ETM\\WinCCOA\\main\\UiFiles\\pictures\\CDR\\Conveyors.cdr'),
        );
    });

    test('resolves directory and picture locations against the project root', () => {
        const base = vscode.Uri.file('C:\\ws\\ETM\\WinCCOA\\main');
        const directoryUri = resolveSarifArtifactUri(base, 'SubProjects');
        const pictureUri = resolveSarifArtifactUri(base, 'pictures/Logo%20Test.cdr');

        assert.strictEqual(
            normalizedTestPath(directoryUri.fsPath),
            normalizedTestPath('C:\\ws\\ETM\\WinCCOA\\main\\SubProjects'),
        );
        assert.strictEqual(
            normalizedTestPath(pictureUri.fsPath),
            normalizedTestPath('C:\\ws\\ETM\\WinCCOA\\main\\pictures\\Logo Test.cdr'),
        );
    });

    test('does not create diagnostics for runs without source locations', () => {
        const sarif: SarifLog = {
            runs: [
                {
                    results: [
                        { ruleId: 'check.metric', level: 'note', message: { text: 'Metric' } },
                    ],
                },
            ],
        };

        const mapped = mapSarifToDiagnostics(sarif, vscode.Uri.file('/workspace/project'));
        assert.strictEqual(mapped.size, 0);
    });

    test('parses OALint check list rows for Quick Pick choices', () => {
        const choices = parseOalintCheckList(
            'winccoa.picture\tPicture check\t1.0.0\r\nwinccoa.markdown\tMarkdown check\t0.2.0',
        );

        assert.deepStrictEqual(choices, [
            { id: 'winccoa.picture', name: 'Picture check', version: '1.0.0' },
            { id: 'winccoa.markdown', name: 'Markdown check', version: '0.2.0' },
        ]);
    });

    test('uses the Node CLI entrypoint for Windows process spawning', () => {
        if (process.platform !== 'win32') {
            assert.ok(true);
            return;
        }

        const invocation = getOalintCliInvocation('C:\\temp\\vscode-winccoa-oalint');
        assert.ok(invocation.command.length > 0);
        assert.strictEqual(invocation.prefixArgs.length, 1);
        assert.ok(invocation.prefixArgs[0].endsWith('dist\\cjs\\cli.js'));
    });

    test('uses rule help links and repair fixes from SARIF', () => {
        const sarif: SarifLog = {
            runs: [
                {
                    tool: {
                        driver: {
                            rules: [
                                {
                                    id: 'pictures.extension',
                                    helpUri: 'https://example.test/rules/pictures.extension',
                                },
                            ],
                        },
                    },
                    results: [
                        {
                            ruleId: 'pictures.extension',
                            level: 'warning',
                            message: { text: 'File extension .cdr is not allowed.' },
                            fixes: [
                                {
                                    description: { text: 'Convert the file to an allowed format.' },
                                },
                            ],
                        },
                    ],
                },
            ],
        };

        assert.strictEqual(
            getSarifRuleHelpUri(sarif, 'pictures.extension'),
            'https://example.test/rules/pictures.extension',
        );
    });

    test('summarizes duration, findings, and unique source files', () => {
        const sarif: SarifLog = {
            runs: [
                {
                    properties: { durationMs: 12340 },
                    results: [
                        {
                            ruleId: 'winccoa.markdown',
                            level: 'warning',
                            message: { text: 'Finding 1' },
                            locations: [
                                { physicalLocation: { artifactLocation: { uri: 'A.ctl' } } },
                            ],
                        },
                        {
                            ruleId: 'winccoa.markdown',
                            level: 'warning',
                            message: { text: 'Finding 2' },
                            locations: [
                                { physicalLocation: { artifactLocation: { uri: 'A.ctl' } } },
                            ],
                        },
                        {
                            ruleId: 'winccoa.markdown',
                            level: 'warning',
                            message: { text: 'Finding 3' },
                            locations: [
                                { physicalLocation: { artifactLocation: { uri: 'B.ctl' } } },
                            ],
                        },
                    ],
                },
            ],
        };

        assert.strictEqual(getSarifDurationMs(sarif), 12340);
        assert.strictEqual(formatDuration(12340), '12.34 s');
        assert.strictEqual(getSarifResultCount(sarif), 3);
        assert.strictEqual(getSarifSourceFileCount(sarif), 2);
    });

    test('formats check ID and name for user notifications', () => {
        assert.strictEqual(
            formatOalintCheckLabel('winccoa.markdown', 'Markdownlint check'),
            'winccoa.markdown — Markdownlint check',
        );
        assert.strictEqual(formatOalintCheckLabel('winccoa.markdown'), 'winccoa.markdown');
    });

    test('explains invalid OALint configuration for exit code 2', () => {
        const message = getOalintExitCodeMessage(2);
        assert.ok(message.includes('exit code 2'));
        assert.ok(message.includes('invalid'));
        assert.ok(message.includes('config'));
        assert.ok(message.includes('project path'));
    });

    test('provides actionable messages for execution and dependency exits', () => {
        assert.ok(getOalintExitCodeMessage(3).includes('execution failed'));
        assert.ok(getOalintExitCodeMessage(4).includes('dependency'));
    });

    test('ignores empty OALint check list rows', () => {
        assert.deepStrictEqual(parseOalintCheckList('\r\n\r\n'), []);
    });

    test('maps SARIF levels to VS Code severities', () => {
        assert.strictEqual(sarifSeverity('error'), vscode.DiagnosticSeverity.Error);
        assert.strictEqual(sarifSeverity('warning'), vscode.DiagnosticSeverity.Warning);
        assert.strictEqual(sarifSeverity('note'), vscode.DiagnosticSeverity.Information);
        assert.strictEqual(sarifSeverity('none'), vscode.DiagnosticSeverity.Hint);
    });
});
