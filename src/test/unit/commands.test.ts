import * as assert from 'assert';
import * as fs from 'node:fs';
import * as path from 'node:path';

suite('OALint command manifest', () => {
    test('contributes one dedicated command per built-in check', () => {
        const packagePath = path.resolve(__dirname, '../../../package.json');
        const manifest = JSON.parse(fs.readFileSync(packagePath, 'utf8')) as {
            contributes?: { commands?: Array<{ command: string }> };
        };
        const commands = new Set(
            (manifest.contributes?.commands ?? []).map((entry) => entry.command),
        );

        assert.ok(commands.has('winccoa-oalint.run.ctrlppcheck'));
        assert.ok(commands.has('winccoa-oalint.run.directories'));
        assert.ok(commands.has('winccoa-oalint.run.markdown'));
        assert.ok(commands.has('winccoa-oalint.run.overloaded-files'));
        assert.ok(commands.has('winccoa-oalint.run.pictures'));
        assert.ok(commands.has('winccoa-oalint.runCheckById'));
        assert.ok(commands.has('winccoa-oalint.clear'));
    });

    test('does not expose the redundant Select check and run command', () => {
        const packagePath = path.resolve(__dirname, '../../../package.json');
        const manifest = JSON.parse(fs.readFileSync(packagePath, 'utf8')) as {
            contributes?: { commands?: Array<{ command: string }> };
        };
        const commands = (manifest.contributes?.commands ?? []).map((entry) => entry.command);

        assert.ok(!commands.includes('winccoa-oalint.run'));
    });
});
