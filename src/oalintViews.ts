import * as vscode from 'vscode';

export interface OalintFindingItem {
    uri: vscode.Uri;
    diagnostic: vscode.Diagnostic;
    helpUri?: string;
}

export type OalintTreeItem = vscode.Uri | OalintFindingItem;

export class OalintFindingsTreeProvider implements vscode.TreeDataProvider<OalintTreeItem> {
    private readonly changeEmitter = new vscode.EventEmitter<OalintTreeItem | undefined>();
    readonly onDidChangeTreeData = this.changeEmitter.event;

    constructor(private readonly diagnostics: vscode.DiagnosticCollection) {}

    refresh(): void {
        this.changeEmitter.fire(undefined);
    }

    getTreeItem(element: OalintTreeItem): vscode.TreeItem {
        if (element instanceof vscode.Uri) {
            const item = new vscode.TreeItem(element, vscode.TreeItemCollapsibleState.Collapsed);
            item.description = element.fsPath;
            item.resourceUri = element;
            item.contextValue = 'oalintFile';
            return item;
        }

        const item = new vscode.TreeItem(
            element.diagnostic.message,
            vscode.TreeItemCollapsibleState.None,
        );
        item.description = element.diagnostic.code ? String(element.diagnostic.code) : 'OALint';
        const diagnosticWithHelp = element.diagnostic as vscode.Diagnostic & {
            oalintHelpUri?: string;
            oalintFixes?: string[];
        };
        const helpUri = element.helpUri ?? diagnosticWithHelp.oalintHelpUri;
        const fixes = diagnosticWithHelp.oalintFixes ?? [];
        const sections = [element.diagnostic.message];
        if (fixes.length > 0)
            sections.push(`Suggested fixes:\n${fixes.map((fix) => `- ${fix}`).join('\n')}`);
        if (helpUri) sections.push(`Rule help: ${helpUri}`);
        item.tooltip = sections.join('\n\n');
        item.contextValue = element.helpUri ? 'oalintFindingWithHelp' : 'oalintFinding';
        item.command = {
            command: 'vscode.open',
            title: 'Open finding',
            arguments: [element.uri, { selection: element.diagnostic.range }],
        };
        return item;
    }

    getChildren(element?: OalintTreeItem): OalintTreeItem[] {
        if (!element) {
            const result: vscode.Uri[] = [];
            this.diagnostics.forEach((uri) => result.push(uri));
            return result.sort((a, b) => a.fsPath.localeCompare(b.fsPath));
        }

        if (element instanceof vscode.Uri) {
            return (this.diagnostics.get(element) ?? []).map((diagnostic) => {
                const ruleId = diagnostic.code ? String(diagnostic.code) : '';
                const checkId = ruleId.includes('.') ? `winccoa.${ruleId.split('.')[0]}` : '';
                const checkDirectory = ruleId.startsWith('pictures.')
                    ? 'pictures'
                    : ruleId.startsWith('directories.')
                      ? 'directories'
                      : checkId.replace(/^winccoa\./, '') || 'unknown';

                const diagnosticWithHelp = diagnostic as vscode.Diagnostic & {
                    oalintHelpUri?: string;
                };

                return {
                    uri: element,
                    diagnostic,
                    helpUri:
                        diagnosticWithHelp.oalintHelpUri ??
                        (ruleId
                            ? `https://github.com/winccoa-tools-pack/winccoa-oalint/blob/main/src/checks/${checkDirectory}/README.md#${ruleId}`
                            : undefined),
                };
            });
        }

        return [];
    }
}

export class OalintCodeLensProvider implements vscode.CodeLensProvider {
    private readonly changeEmitter = new vscode.EventEmitter<void>();
    readonly onDidChangeCodeLenses = this.changeEmitter.event;

    constructor(private readonly diagnostics: vscode.DiagnosticCollection) {}

    refresh(): void {
        this.changeEmitter.fire();
    }

    provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
        const uriDiagnostics = this.diagnostics.get(document.uri) ?? [];
        if (uriDiagnostics.length === 0) return [];

        return uriDiagnostics.map(
            (diagnostic) =>
                new vscode.CodeLens(diagnostic.range, {
                    title: `OALint: ${diagnostic.code ?? 'finding'} - ${diagnostic.message}`,
                    command: 'vscode.open',
                    arguments: [document.uri, { selection: diagnostic.range }],
                }),
        );
    }
}

export class OalintHoverProvider implements vscode.HoverProvider {
    constructor(private readonly diagnostics: vscode.DiagnosticCollection) {}

    provideHover(
        document: vscode.TextDocument,
        position: vscode.Position,
    ): vscode.Hover | undefined {
        const findings = (this.diagnostics.get(document.uri) ?? []).filter((diagnostic) =>
            diagnostic.range.contains(position),
        );
        if (findings.length === 0) return undefined;

        const markdown = findings
            .map(
                (diagnostic) =>
                    `**OALint** ${diagnostic.code ? `\`${String(diagnostic.code)}\`` : ''}: ${diagnostic.message}`,
            )
            .join('\n\n');

        return new vscode.Hover(new vscode.MarkdownString(markdown));
    }
}
