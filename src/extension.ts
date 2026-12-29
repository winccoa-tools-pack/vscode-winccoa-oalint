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
import { mapSarifToDiagnostics, type SarifLog } from './sarif';
import {
    OalintCodeLensProvider,
    OalintFindingsTreeProvider,
    OalintHoverProvider,
} from './oalintViews';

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

    const runOalint = vscode.commands.registerCommand('winccoa-oalint.run', async () => {
        const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
        if (!workspaceFolder) {
            vscode.window.showErrorMessage('OALint requires an open workspace folder.');
            return;
        }

        const config = vscode.workspace.getConfiguration(EXTENSION_CONFIG_SECTION);
        let checkId = config.get<string>('checkId', '').trim();
        let configPath = config.get<string>('configPath', '').trim();
        let projectPath = config.get<string>('projectPath', '').trim();

        if (!projectPath) {
            projectPath =
                (await vscode.window.showInputBox({
                    prompt: 'WinCC OA project path',
                    value: workspaceFolder.uri.fsPath,
                })) ?? '';
        }

        if (!configPath && !checkId) {
            checkId =
                (await vscode.window.showInputBox({
                    prompt: 'OALint check ID',
                    placeHolder: 'winccoa.example',
                })) ?? '';
        }

        if (!projectPath || (!configPath && !checkId)) {
            vscode.window.showErrorMessage(
                'OALint requires a project path and either a check ID or config path.',
            );
            return;
        }

        const resolvedProject = path.isAbsolute(projectPath)
            ? projectPath
            : path.resolve(workspaceFolder.uri.fsPath, projectPath);
        const resolvedConfig = configPath
            ? path.isAbsolute(configPath)
                ? configPath
                : path.resolve(workspaceFolder.uri.fsPath, configPath)
            : '';

        const reportDir = path.join(context.globalStorageUri.fsPath, 'reports');
        fs.mkdirSync(reportDir, { recursive: true });
        const sarifPath = path.join(reportDir, `oalint-${Date.now()}.sarif`);

        const cli =
            process.platform === 'win32'
                ? path.join(context.extensionPath, 'node_modules', '.bin', 'oalint.cmd')
                : path.join(context.extensionPath, 'node_modules', '.bin', 'oalint');

        const args = ['run', '--project', resolvedProject, '--format', 'sarif', '--out', sarifPath];
        if (resolvedConfig) args.push('--config', resolvedConfig);
        else args.push('--check', checkId);

        await vscode.window.withProgress(
            {
                location: vscode.ProgressLocation.Notification,
                title: 'Running OALint',
            },
            async () => {
                const exitCode = await new Promise<number>((resolve, reject) => {
                    const child = spawn(cli, args, {
                        cwd: workspaceFolder.uri.fsPath,
                        shell: false,
                    });
                    let stderr = '';
                    child.stderr.on('data', (chunk) => {
                        stderr += chunk.toString();
                    });
                    child.on('error', reject);
                    child.on('close', (code) => {
                        if (stderr.trim()) {
                            ExtensionOutputChannel.debug('OALint', stderr.trim());
                        }
                        resolve(code ?? 1);
                    });
                }).catch((error) => {
                    ExtensionOutputChannel.error(
                        'OALint',
                        'Failed to start OALint',
                        error as Error,
                    );
                    vscode.window.showErrorMessage(
                        `OALint could not be started: ${(error as Error).message}`,
                    );
                    return -1;
                });

                if (exitCode === -1) return;

                if (!fs.existsSync(sarifPath)) {
                    vscode.window.showErrorMessage(
                        `OALint did not produce SARIF (exit code ${exitCode}).`,
                    );
                    return;
                }

                const sarif = JSON.parse(fs.readFileSync(sarifPath, 'utf8')) as SarifLog;
                const mapped = mapSarifToDiagnostics(sarif, workspaceFolder.uri);

                diagnosticCollection.clear();
                for (const [uri, diagnostics] of mapped) {
                    diagnosticCollection.set(vscode.Uri.parse(uri), diagnostics);
                }
                findingsTree.refresh();
                codeLensProvider.refresh();

                if (exitCode === 0) {
                    vscode.window.showInformationMessage('OALint completed without findings.');
                } else if (exitCode === 1) {
                    vscode.window.showInformationMessage(
                        `OALint found ${[...mapped.values()].reduce((count, items) => count + items.length, 0)} source finding(s).`,
                    );
                } else {
                    vscode.window.showErrorMessage(
                        `OALint execution failed (exit code ${exitCode}).`,
                    );
                }
            },
        );
    });

    context.subscriptions.push(runOalint);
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
