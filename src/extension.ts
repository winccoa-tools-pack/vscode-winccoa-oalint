/**
 * @fileoverview Main extension entry point for WinCC OA VS Code extensions.
 *
 * This file serves as a template/example for building WinCC OA VS Code extensions.
 * It demonstrates:
 * - Basic extension activation and deactivation
 * - Integration with dependent extensions (WinCC OA Project Admin)
 * - Configuration handling
 * - Command registration
 * - Logging setup
 *
 * Key concepts shown:
 * - Extension lifecycle management
 * - Safe dependency handling with activation waiting
 * - Project change event subscription
 * - Configuration change watching
 * - Proper cleanup on deactivation
 *
 * @example
 * ```typescript
 * // Basic extension structure
 * export async function activate(context: vscode.ExtensionContext) {
 *     // Initialize logging
 *     const outputChannel = ExtensionOutputChannel.initialize();
 *     context.subscriptions.push(outputChannel);
 *
 *     // Setup dependent extension integration
 *     await setupCoreExtensionIntegration(context);
 *
 *     // Register commands
 *     const command = vscode.commands.registerCommand('myExtension.command', handler);
 *     context.subscriptions.push(command);
 * }
 *
 * export function deactivate() {
 *     // Cleanup resources
 * }
 * ```
 */

// src/extension.ts
import * as vscode from 'vscode';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { spawn } from 'node:child_process';
import { ExtensionOutputChannel } from './extensionOutput';
import { EXTENSION_CONFIG_SECTION, EXTENSION_ID, EXTENSION_NAME } from './const';
import { setupCoreExtensionIntegration, cleanupCoreExtensionIntegration } from './otherExtensions';
import {
    getSarifDurationMs,
    getSarifResultCount,
    getSarifSourceFileCount,
    mapSarifToDiagnostics,
    type SarifLog,
} from './sarif';
import {
    OalintCodeLensProvider,
    OalintFindingsTreeProvider,
    OalintHoverProvider,
} from './oalintViews';

export interface OalintCheckChoice {
    id: string;
    name: string;
    version: string;
}

export interface OalintProjectConfig {
    projectPath: string;
    sourcePaths: string[];
}

export function resolveRelativeProjectPath(workspacePath: string, projectPath: string): string {
    return path.isAbsolute(projectPath) ? projectPath : path.resolve(workspacePath, projectPath);
}

export function loadOalintProjectConfig(
    workspacePath: string,
    config: {
        projectPath?: string;
        sourcePaths?: string[];
    } = {},
): OalintProjectConfig {
    const projectFile = path.join(workspacePath, 'oalint.project.json');
    let fileConfig: { projectPath?: string; sourcePaths?: string[] } = {};

    if (fs.existsSync(projectFile)) {
        try {
            fileConfig = JSON.parse(fs.readFileSync(projectFile, 'utf8')) as {
                projectPath?: string;
                sourcePaths?: string[];
            };
        } catch {
            fileConfig = {};
        }
    }

    const projectRoot = resolveRelativeProjectPath(
        workspacePath,
        config.projectPath?.trim() || fileConfig.projectPath?.trim() || '.',
    );
    const sourcePaths = config.sourcePaths?.length
        ? config.sourcePaths
        : (fileConfig.sourcePaths ?? []);

    return {
        projectPath: projectRoot,
        sourcePaths: sourcePaths.map((sourcePath) =>
            path.isAbsolute(sourcePath) ? sourcePath : path.resolve(projectRoot, sourcePath),
        ),
    };
}

export function formatOalintTargetContext(
    workspacePath: string,
    projectPath: string,
    targetUris: vscode.Uri[],
): string {
    if (targetUris.length === 0) {
        const relativeProject = path.relative(workspacePath, projectPath);
        return `Directory: ${relativeProject || projectPath}`;
    }

    const labels = targetUris.map((uri) => {
        const relative = path.relative(projectPath, uri.fsPath);
        const display = relative && !relative.startsWith('..') ? relative : uri.fsPath;
        let isDirectory: boolean;
        try {
            isDirectory = fs.statSync(uri.fsPath).isDirectory();
        } catch {
            isDirectory = false;
        }
        return `${isDirectory ? 'Directory' : 'File'}: ${display}`;
    });

    if (labels.length === 1) return labels[0];
    return `${labels.length} targets: ${labels.slice(0, 3).join(', ')}${labels.length > 3 ? `, +${labels.length - 3}` : ''}`;
}

export function formatDuration(milliseconds: number): string {
    if (milliseconds < 1000) return `${milliseconds} ms`;
    return `${(milliseconds / 1000).toFixed(2)} s`;
}

export function formatOalintCheckLabel(checkId: string, checkName = checkId): string {
    return checkName && checkName !== checkId ? `${checkId} — ${checkName}` : checkId;
}

export function parseOalintCheckList(output: string): OalintCheckChoice[] {
    return output
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
            const [id, name = id, version = ''] = line.split('\t');
            return { id: id?.trim() ?? '', name: name.trim(), version: version.trim() };
        })
        .filter((choice) => choice.id.length > 0);
}

export function getOalintExitCodeMessage(exitCode: number): string {
    switch (exitCode) {
        case 0:
            return 'OALint completed successfully without findings.';
        case 1:
            return 'OALint found source findings. See the Problems view and OALint Findings tree.';
        case 2:
            return 'OALint configuration is invalid (exit code 2). Check the project path, check ID, config file, and sub-project paths. Open the OALint output channel for details.';
        case 3:
            return 'OALint execution failed (exit code 3). A check could not run. Open the OALint output channel for the runner error.';
        case 4:
            return 'OALint dependency is missing (exit code 4). Install or configure the required check dependency. Open the OALint output channel for details.';
        default:
            return `OALint execution failed with unknown exit code ${exitCode}. Open the OALint output channel for details.`;
    }
}

export interface OalintCliInvocation {
    command: string;
    prefixArgs: string[];
}

/**
 * Build the OALint run arguments for a project path and selected check or config.
 * @param projectPath Project or selected target path to check.
 * @param sarifPath Destination for the SARIF report.
 * @param checkId Check ID used when no config path is supplied.
 * @param configPath Optional resolved OALint config path.
 * @returns Arguments passed to the OALint CLI.
 */
export function buildOalintRunArgs(
    projectPath: string,
    sarifPath: string,
    checkId: string,
    configPath: string,
): string[] {
    const args = ['run', '--project-path', projectPath, '--format', 'sarif', '--out', sarifPath];
    if (configPath) args.push('--config', configPath);
    else args.push('--check', checkId.trim());
    return args;
}

export function getOalintCliInvocation(extensionPath: string): OalintCliInvocation {
    if (process.platform === 'win32') {
        return {
            command: process.execPath,
            prefixArgs: [
                path.join(
                    extensionPath,
                    'node_modules',
                    '@winccoa-tools-pack',
                    'oalint',
                    'dist',
                    'cjs',
                    'cli.js',
                ),
            ],
        };
    }

    return {
        command: path.join(extensionPath, 'node_modules', '.bin', 'oalint'),
        prefixArgs: [],
    };
}

function runOalintCli(
    cli: OalintCliInvocation,
    args: string[],
    cwd: string,
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
        const child = spawn(cli.command, [...cli.prefixArgs, ...args], { cwd, shell: false });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (chunk) => {
            stdout += chunk.toString();
        });
        child.stderr.on('data', (chunk) => {
            stderr += chunk.toString();
        });
        child.on('error', reject);
        child.on('close', (code) => resolve({ exitCode: code ?? 1, stdout, stderr }));
    });
}

/**
 * Interface representing a WinCC OA project.
 *
 * This matches the project structure provided by the WinCC OA Project Admin extension.
 * Used when subscribing to project change events.
 */

/**
 * Extension activation function - called when VS Code activates the extension.
 *
 * This function sets up the extension's core functionality:
 * 1. Initializes logging infrastructure
 * 2. Sets up integration with dependent extensions
 * 3. Registers configuration watchers
 * 4. Registers commands
 *
 * @param context - VS Code extension context for managing subscriptions and state
 *
 * @example
 * ```typescript
 * // VS Code calls this automatically when the extension activates
 * export async function activate(context: vscode.ExtensionContext) {
 *     // Your setup code here
 * }
 * ```
 */
export async function activate(context: vscode.ExtensionContext) {
    // Initialize output channel
    const outputChannel = ExtensionOutputChannel.initialize();
    context.subscriptions.push(outputChannel);

    ExtensionOutputChannel.info('Extension', `${EXTENSION_NAME} (${EXTENSION_ID}) activated`);
    ExtensionOutputChannel.info('Extension', `Extension Path: ${context.extensionPath}`);
    ExtensionOutputChannel.debug('Extension', `VS Code Version: ${vscode.version}`);

    // Setup Core extension integration if in automatic mode
    await setupCoreExtensionIntegration(context);

    // Watch for configuration changes
    context.subscriptions.push(
        vscode.workspace.onDidChangeConfiguration((e) => {
            if (e.affectsConfiguration(`${EXTENSION_CONFIG_SECTION}.logLevel`)) {
                ExtensionOutputChannel.updateLogLevel();
            }
            if (e.affectsConfiguration(`${EXTENSION_CONFIG_SECTION}.pathSource`)) {
                // Re-setup Core integration when mode changes
                void setupCoreExtensionIntegration(context);
            }
        }),
    );

    const diagnosticCollection = vscode.languages.createDiagnosticCollection('oalint');
    context.subscriptions.push(diagnosticCollection);

    const findingsTree = new OalintFindingsTreeProvider(diagnosticCollection);
    const codeLensProvider = new OalintCodeLensProvider(diagnosticCollection);
    context.subscriptions.push(
        vscode.window.createTreeView('winccoaOalint.findings', {
            treeDataProvider: findingsTree,
            showCollapseAll: true,
        }),
        vscode.languages.registerCodeLensProvider(
            { scheme: 'file', pattern: '**/*.ctl' },
            codeLensProvider,
        ),
        vscode.languages.registerHoverProvider(
            { scheme: 'file', pattern: '**/*.ctl' },
            new OalintHoverProvider(diagnosticCollection),
        ),
    );

    const cli = getOalintCliInvocation(context.extensionPath);

    const executeOalint = async (
        checkId: string,
        targetUris: vscode.Uri[] = [],
        configPathOverride = '',
        checkName = checkId,
    ): Promise<void> => {
        const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
        if (!workspaceFolder) {
            vscode.window.showErrorMessage('OALint requires an open workspace folder.');
            return;
        }

        const config = vscode.workspace.getConfiguration(EXTENSION_CONFIG_SECTION);
        const projectConfig = loadOalintProjectConfig(workspaceFolder.uri.fsPath, {
            projectPath: config.get<string>('projectPath', '').trim(),
            sourcePaths: config.get<string[]>('sourcePaths', []),
        });
        const projectPath = projectConfig.projectPath;
        const configPath = configPathOverride || config.get<string>('configPath', '').trim();
        const resolvedConfig = configPath
            ? path.isAbsolute(configPath)
                ? configPath
                : path.resolve(workspaceFolder.uri.fsPath, configPath)
            : '';

        if (!resolvedConfig && !checkId.trim()) {
            vscode.window.showErrorMessage('OALint requires a check ID or config path.');
            return;
        }

        const reportDir = path.join(context.globalStorageUri.fsPath, 'reports');
        fs.mkdirSync(reportDir, { recursive: true });
        const sarifPath = path.join(reportDir, `oalint-${Date.now()}.sarif`);

        const effectiveTargets =
            targetUris.length > 0
                ? targetUris
                : projectConfig.sourcePaths.map((sourcePath) => vscode.Uri.file(sourcePath));

        const runProjectPath = targetUris.length === 1 ? targetUris[0].fsPath : projectPath;
        const args = buildOalintRunArgs(runProjectPath, sarifPath, checkId, resolvedConfig);

        await vscode.window.withProgress(
            {
                location: vscode.ProgressLocation.Notification,
                title: `Running ${formatOalintCheckLabel(checkId, checkName)} — ${formatOalintTargetContext(workspaceFolder.uri.fsPath, projectPath, effectiveTargets)}`,
            },
            async () => {
                let result;
                try {
                    result = await runOalintCli(cli, args, workspaceFolder.uri.fsPath);
                } catch (error) {
                    ExtensionOutputChannel.error(
                        'OALint',
                        'Failed to start OALint',
                        error as Error,
                    );
                    vscode.window.showErrorMessage(
                        `OALint could not be started: ${(error as Error).message}`,
                    );
                    return;
                }

                if (result.stdout.trim()) {
                    ExtensionOutputChannel.debug('OALint', result.stdout.trim());
                }
                if (result.stderr.trim()) {
                    ExtensionOutputChannel.debug('OALint', result.stderr.trim());
                }

                if (!fs.existsSync(sarifPath)) {
                    vscode.window.showErrorMessage(
                        `OALint did not produce SARIF (exit code ${result.exitCode}).`,
                    );
                    return;
                }

                const sarif = JSON.parse(fs.readFileSync(sarifPath, 'utf8')) as SarifLog;
                const targetUri = targetUris.length === 1 ? targetUris[0] : undefined;
                const mapped = mapSarifToDiagnostics(
                    sarif,
                    vscode.Uri.file(projectPath),
                    targetUri,
                );

                diagnosticCollection.clear();
                for (const [uri, diagnostics] of mapped) {
                    diagnosticCollection.set(vscode.Uri.parse(uri), diagnostics);
                }
                findingsTree.refresh();
                codeLensProvider.refresh();

                const checkLabel = formatOalintCheckLabel(checkId, checkName);
                const durationMs = getSarifDurationMs(sarif);
                const findingCount = getSarifResultCount(sarif);
                const sourceFileCount = getSarifSourceFileCount(sarif);
                const durationText =
                    durationMs > 0 ? formatDuration(durationMs) : 'duration unavailable';
                const fileText =
                    sourceFileCount > 0
                        ? `${sourceFileCount} source file${sourceFileCount === 1 ? '' : 's'}`
                        : 'source file count unavailable';
                const targetContext = formatOalintTargetContext(
                    workspaceFolder.uri.fsPath,
                    projectPath,
                    effectiveTargets,
                );
                const summary = `${checkLabel}: ${targetContext}; ${fileText}, ${findingCount} finding${findingCount === 1 ? '' : 's'}, ${durationText}`;

                if (result.exitCode === 0) {
                    ExtensionOutputChannel.info(
                        'OALint',
                        `Completed without findings — ${summary}.`,
                    );
                    vscode.window.showInformationMessage(
                        `OALint completed without findings — ${summary}.`,
                    );
                } else if (result.exitCode === 1) {
                    const count = [...mapped.values()].reduce(
                        (total, diagnostics) => total + diagnostics.length,
                        0,
                    );
                    ExtensionOutputChannel.info(
                        'OALint',
                        `Found ${count} source finding(s) — ${summary}.`,
                    );
                    vscode.window.showInformationMessage(
                        `OALint found ${count} source finding(s) — ${summary}.`,
                    );
                } else {
                    vscode.window.showErrorMessage(getOalintExitCodeMessage(result.exitCode));
                }
            },
        );
    };

    const getConfiguredCheckChoices = async (): Promise<OalintCheckChoice[]> => {
        const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
        const config = vscode.workspace.getConfiguration(EXTENSION_CONFIG_SECTION);
        const configPath = config.get<string>('configPath', '').trim();

        if (configPath && workspaceFolder) {
            const resolvedConfig = path.isAbsolute(configPath)
                ? configPath
                : path.resolve(workspaceFolder.uri.fsPath, configPath);
            try {
                const parsed = JSON.parse(fs.readFileSync(resolvedConfig, 'utf8')) as {
                    checks?: string[];
                };
                if (parsed.checks?.length) {
                    return parsed.checks.map((id) => ({ id, name: id, version: '' }));
                }
            } catch {
                // Fall back to built-in check discovery.
            }
        }

        if (!workspaceFolder) return [];
        try {
            const listed = await runOalintCli(cli, ['list'], workspaceFolder.uri.fsPath);
            return parseOalintCheckList(listed.stdout);
        } catch (error) {
            ExtensionOutputChannel.error(
                'OALint',
                'Could not discover OALint check IDs',
                error as Error,
            );
            return [];
        }
    };

    const normalizeExplorerUris = (
        resourceUri?: vscode.Uri,
        selectedUris?: vscode.Uri[],
        ...rest: unknown[]
    ): vscode.Uri[] => {
        const values = [resourceUri, ...(selectedUris ?? []), ...rest].flatMap((value) =>
            Array.isArray(value) ? value : value instanceof vscode.Uri ? [value] : [],
        );
        return [...new Map(values.map((uri) => [uri.toString(), uri])).values()];
    };

    const registerDedicatedCheck = (
        commandId: string,
        checkId: string,
        checkName: string,
    ): vscode.Disposable =>
        vscode.commands.registerCommand(
            commandId,
            async (resourceUri?: vscode.Uri, selectedUris?: vscode.Uri[], ...rest: unknown[]) => {
                await executeOalint(
                    checkId,
                    normalizeExplorerUris(resourceUri, selectedUris, ...rest),
                    '',
                    checkName,
                );
            },
        );

    const dedicatedCommands = [
        registerDedicatedCheck(
            'winccoa-oalint.run.ctrlppcheck',
            'winccoa.ctrlppcheck',
            'CtrlPPCheck adapter',
        ),
        registerDedicatedCheck(
            'winccoa-oalint.run.directories',
            'winccoa.directories',
            'Directory check',
        ),
        registerDedicatedCheck(
            'winccoa-oalint.run.markdown',
            'winccoa.markdown',
            'Markdownlint check',
        ),
        registerDedicatedCheck(
            'winccoa-oalint.run.overloaded-files',
            'winccoa.overloaded-files',
            'Overloaded files check',
        ),
        registerDedicatedCheck(
            'winccoa-oalint.run.pictures',
            'winccoa.pictures',
            'Picture file check',
        ),
    ];

    const runCheckById = vscode.commands.registerCommand(
        'winccoa-oalint.runCheckById',
        async (resourceUri?: vscode.Uri, selectedUris?: vscode.Uri[], ...rest: unknown[]) => {
            const choices = await getConfiguredCheckChoices();
            const items = choices.map((choice) => ({
                label: choice.id,
                description: choice.name,
                detail: choice.version ? `Version ${choice.version}` : undefined,
                choice,
            }));
            const selected = await vscode.window.showQuickPick(items, {
                placeHolder: 'Enter or select an OALint check ID',
            });
            if (!selected) {
                const typed = await vscode.window.showInputBox({
                    prompt: 'OALint check ID',
                    placeHolder: 'winccoa.example',
                });
                if (!typed?.trim()) return;
                const typedId = typed.trim();
                const typedChoice = choices.find((choice) => choice.id === typedId);
                await executeOalint(
                    typedId,
                    normalizeExplorerUris(resourceUri, selectedUris, ...rest),
                    '',
                    typedChoice?.name ?? typedId,
                );
                return;
            }

            await executeOalint(
                selected.choice.id,
                normalizeExplorerUris(resourceUri, selectedUris, ...rest),
                '',
                selected.choice.name,
            );
        },
    );

    const clearOalintProblems = vscode.commands.registerCommand('winccoa-oalint.clear', () => {
        diagnosticCollection.clear();
        findingsTree.refresh();
        codeLensProvider.refresh();
        vscode.window.showInformationMessage('OALint Problems cleared.');
    });

    context.subscriptions.push(...dedicatedCommands, runCheckById, clearOalintProblems);
}

/**
 * Sets up integration with the WinCC OA Project Admin core extension.
 *
 * This function demonstrates best practices for handling dependent extensions:
 * - Checks if the dependent extension is installed
 * - Waits for the dependent extension to activate (with timeout)
 * - Falls back to manual activation if needed
 * - Subscribes to project change events
 * - Handles configuration-based enable/disable
 *
 * The integration supports two modes:
 * - 'automatic': Full integration with project detection
 * - Other values: Static mode (integration disabled)
 *
 * @param context - VS Code extension context for managing subscriptions
 * @returns Promise that resolves when setup is complete
 *
 * @example
 * ```typescript
 * // In your activate function:
 * await setupCoreExtensionIntegration(context);
 *
 * // The extension will now automatically:
 * // - Detect when WinCC OA projects change
 * // - Log project information
 * // - Adapt to the current project context
 * ```
 */

/**
 * Extension deactivation function - called when VS Code deactivates the extension.
 *
 * This function should clean up any resources that were allocated during activation:
 * - Unsubscribe from event listeners
 * - Clear timers/intervals
 * - Close connections
 * - Log deactivation
 *
 * Note: VS Code may call this function at any time, so it should be robust
 * and handle cases where resources may not be initialized.
 *
 * @example
 * ```typescript
 * export function deactivate() {
 *     // Clean up your resources here
 *     ExtensionOutputChannel.info('Extension', 'Extension deactivated');
 * }
 * ```
 */
export function deactivate() {
    ExtensionOutputChannel.info('Extension', `WinCC OA ${EXTENSION_NAME} Extension deactivated`);
    // Clean up core extension integration resources
    cleanupCoreExtensionIntegration();
}
