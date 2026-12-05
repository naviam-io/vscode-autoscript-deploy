/*
 * Unit tests for getConfigFromScript in resources/naviam.autoscript.deploy.js, which locates the
 * scriptConfig declaration in an automation script and converts it.
 *
 * A script may bind the name scriptConfig more than once: this script holds the result of a
 * function call in a local of that name, and the extract script builds one up from an empty
 * object. Picking one of those up made the deploy script itself undeployable with "The auto
 * script name (autoscript) is required in the script configuration".
 */
import fs from 'fs';
import path from 'path';
import { describe, it } from 'node:test';
import assert from 'node:assert';
import * as acorn from 'acorn';
import { loadLibrary, REPO_ROOT } from '../harness.js';

const RESOURCES_DIR = path.join(REPO_ROOT, 'resources');

const lib = loadLibrary({
    parse: (source) => acorn.parse(source, { ecmaVersion: 5 })
});
const { extractScriptConfig } = lib;

const shippedScripts = fs.readdirSync(RESOURCES_DIR).filter((file) => /^naviam\.autoscript\..*\.js$/.test(file));

describe('extractScriptConfig', () => {
    it('ignores a local scriptConfig holding a function call', () => {
        const config = extractScriptConfig(
            'function deployScript(source) {' +
                '    var scriptConfig = extractScriptConfig(source);' +
                '    return scriptConfig;' +
                '}' +
                'var scriptConfig = { autoscript: "NAVIAM.AUTOSCRIPT.DEPLOY", version: "1.0.0" };',
            false
        );

        assert.deepStrictEqual(config, { autoscript: 'NAVIAM.AUTOSCRIPT.DEPLOY', version: '1.0.0' });
    });

    it('ignores a local scriptConfig built up from an empty object', () => {
        const config = extractScriptConfig(
            'function extractConfig(autoScript) {' +
                '    var scriptConfig = {};' +
                '    scriptConfig.autoscript = autoScript.getString("AUTOSCRIPT");' +
                '    return scriptConfig;' +
                '}' +
                'var scriptConfig = { autoscript: "NAVIAM.AUTOSCRIPT.EXTRACT", version: "1.0.0" };',
            false
        );

        assert.deepStrictEqual(config, { autoscript: 'NAVIAM.AUTOSCRIPT.EXTRACT', version: '1.0.0' });
    });

    it('reads a configuration assigned rather than declared', () => {
        const config = extractScriptConfig('function run() { var scriptConfig = load(); }\nscriptConfig = { autoscript: "A" };', false);

        assert.deepStrictEqual(config, { autoscript: 'A' });
    });

    it('reads a configuration assigned to a property', () => {
        const config = extractScriptConfig('this.scriptConfig = { autoscript: "A" };', false);

        assert.deepStrictEqual(config, { autoscript: 'A' });
    });

    it('finds a configuration wrapped in a function, as the generated library script is', () => {
        const config = extractScriptConfig('(function () { var scriptConfig = { autoscript: "A" }; })();', false);

        assert.deepStrictEqual(config, { autoscript: 'A' });
    });

    it('throws when the only configuration is an empty object', () => {
        assert.throws(() => extractScriptConfig('var scriptConfig = {};', false), { reason: 'config_not_found' });
    });

    it('throws when the script has no configuration', () => {
        assert.throws(() => extractScriptConfig('var somethingElse = { autoscript: "A" };', false), { reason: 'config_not_found' });
    });

    it('parses an indented Python scriptConfig block completely', () => {
        const pySource = [
            'def run():',
            '    pass',
            '',
            '    scriptConfig = """{',
            '        "autoscript": "PY.INDENTED",',
            '        "description": "Indented block"',
            '    }"""'
        ].join('\n');

        assert.deepStrictEqual(extractScriptConfig(pySource, true), {
            autoscript: 'PY.INDENTED',
            description: 'Indented block'
        });
    });

    it('ignores indented Python # scriptConfig comments', () => {
        const pySource = [
            '    # scriptConfig = """{"autoscript": "COMMENTED.OUT"}"""',
            'scriptConfig = """{"autoscript": "PY.REAL"}"""'
        ].join('\n');

        assert.deepStrictEqual(extractScriptConfig(pySource, true), { autoscript: 'PY.REAL' });

        const onlyComment = '    # scriptConfig = """{"autoscript": "COMMENTED.OUT"}"""';
        assert.throws(() => extractScriptConfig(onlyComment, true), { reason: 'config_not_found' });
    });

    it('falls back to Python parsing when JS parse fails without language hint', () => {
        const pySource = 'print "hello"\nscriptConfig = """{"autoscript": "PY.FALLBACK"}"""';
        assert.deepStrictEqual(extractScriptConfig(pySource), { autoscript: 'PY.FALLBACK' });
    });

    shippedScripts.forEach((file) => {
        it('reads the configuration of ' + file, () => {
            const config = extractScriptConfig(fs.readFileSync(path.join(RESOURCES_DIR, file), 'utf8'), false);

            assert.match(config.autoscript, /^NAVIAM\.AUTOSCRIPT\./);
        });
    });
});
