import { describe, it } from 'node:test';
import assert from 'node:assert';
import * as acorn from 'acorn';
import { loadLibrary } from '../harness.js';

function scriptWithConfig(config, body = 'main();') {
    return 'var scriptConfig = ' + JSON.stringify(config) + ';\n' + body;
}

describe('deployScript legacy feature gate', () => {
    function buildHarness({ sidecarExists = false, legacyInstalled = false, legacyRunner } = {}) {
        let saved = false;
        let legacyInvoked = false;

        function HashMap() {
            const entries = {};
            this.put = (k, v) => {
                entries[k] = v;
            };
            this.get = (k) => entries[k];
            this._entries = entries;
        }

        function SqlFormat(where) {
            this.where = where;
            this.setObject = () => {};
            this.format = () => this.where;
        }

        const mbo = {
            getUniqueIDValue: () => 1,
            setValue: () => {},
            getMboValue: () => ({ isFlagSet: () => false }),
            getMboSet: () => ({ deleteAll: () => {}, add: () => ({ setValue: () => {}, getMboValue: () => ({ isFlagSet: () => false }) }) })
        };

        const MXServer = {
            getMXServer: () => ({
                getMboSet: () => ({
                    setWhere: () => {},
                    isEmpty: () => true,
                    add: () => mbo,
                    getMboForUniqueId: () => mbo,
                    reset: () => {},
                    save: () => {
                        saved = true;
                    },
                    cleanup: () => {},
                    close: () => {}
                }),
                getMaximoDD: () => ({
                    getTranslator: () => ({
                        toExternalDefaultValue: () => 'ACTIVE'
                    })
                })
            })
        };

        const ScriptCache = {
            getInstance: () => ({
                getScriptInfo: (name) => {
                    if (name === 'NAVIAM.AUTOSCRIPT.LEGACY') {
                        return legacyInstalled ? {} : null;
                    }
                    if (name.endsWith('.DEPLOY')) {
                        return sidecarExists ? {} : null;
                    }
                    return null;
                }
            })
        };

        const ScriptDriverFactory = {
            getInstance: () => ({
                getScriptDriver: () => ({
                    runScript: (name, ctx) => {
                        legacyInvoked = true;
                        if (legacyRunner) {
                            legacyRunner(name, ctx);
                        }
                    }
                })
            })
        };

        const types = {
            'java.util.HashMap': HashMap,
            'psdi.mbo.MboConstants': { READONLY: 7, NOACCESSCHECK: 2 },
            'psdi.mbo.SqlFormat': SqlFormat,
            'psdi.server.MXServer': MXServer,
            'com.ibm.tivoli.maximo.script.ScriptCache': ScriptCache,
            'com.ibm.tivoli.maximo.script.ScriptDriverFactory': ScriptDriverFactory
        };

        const lib = loadLibrary({
            parse: (source) => acorn.parse(source, { ecmaVersion: 'latest' }),
            Java: { type: (name) => types[name] || function () {} },
            userInfo: { userName: 'MAXADMIN' }
        });

        return { lib, wasSaved: () => saved, wasLegacyInvoked: () => legacyInvoked };
    }

    it('accepts a clean scriptConfig without legacy properties', () => {
        const { lib, wasSaved, wasLegacyInvoked } = buildHarness();
        const res = lib.deployScript(
            scriptWithConfig({
                autoscript: 'CLEAN.SCRIPT',
                description: 'Clean',
                autoScriptVars: [{ varName: 'x' }],
                scriptLaunchPoints: [{ launchPointName: 'LP', launchPointType: 'ACTION', actionName: 'ACT' }]
            })
        );
        assert.strictEqual(res.outcome, 'created');
        assert.strictEqual(wasSaved(), true);
        assert.strictEqual(wasLegacyInvoked(), false);
    });

    for (const [key, sampleValue] of [
        ['onDeploy', 'afterDeploy'],
        ['onDeployScript', 'HELPER.DEPLOY'],
        ['deleteDeployScript', false],
        ['messages', [{ msgGroup: 'grp', msgKey: 'key', value: 'val' }]],
        ['maxvars', [{ varName: 'MV', varType: 'SYSTEM' }]],
        ['properties', [{ propName: 'mxe.foo', propValue: 'bar' }]],
        ['autoScriptVars.varname', [{ varname: 'x' }]]
    ]) {
        it(`rejects deprecated ${key} on scriptConfig when compatibilityMode is off`, () => {
            const { lib, wasSaved } = buildHarness();
            const config = key === 'autoScriptVars.varname' ? { autoScriptVars: sampleValue } : { [key]: sampleValue };
            assert.throws(
                () => lib.deployScript(scriptWithConfig(Object.assign({ autoscript: 'LEGACY.SCRIPT' }, config))),
                (err) => err.reason === 'legacy_feature' && err.message.includes(key)
            );
            assert.strictEqual(wasSaved(), false);
        });
    }

    it('rejects deprecated scriptConfig properties with legacy_feature before saving when compatibilityMode is off', () => {
        const { lib, wasSaved, wasLegacyInvoked } = buildHarness();

        assert.throws(
            () => lib.deployScript(scriptWithConfig({ autoscript: 'NVTEST.GATE', onDeploy: 'setup', messages: [] })),
            (err) => {
                assert.strictEqual(err.reason, 'legacy_feature');
                assert.match(err.message, /onDeploy/);
                assert.match(err.message, /messages/);
                assert.match(err.message, /naviam\.maximo\.compatibilityMode/);
                return true;
            }
        );

        assert.strictEqual(wasSaved(), false);
        assert.strictEqual(wasLegacyInvoked(), false);
    });

    it('warns and skips sidecar execution when <NAME>.DEPLOY exists in ScriptCache and compatibilityMode is off', () => {
        const { lib, wasSaved, wasLegacyInvoked } = buildHarness({ sidecarExists: true });

        const res = lib.deployScript(scriptWithConfig({ autoscript: 'nvtest.sidecar' }));

        assert.strictEqual(wasSaved(), true);
        assert.strictEqual(wasLegacyInvoked(), false);
        assert.strictEqual(res.deploying, false);
        assert.strictEqual(res.warnings.length, 1);
        assert.match(res.warnings[0], /NVTEST\.SIDECAR\.DEPLOY/);
        assert.match(res.warnings[0], /naviam\.maximo\.compatibilityMode/);
    });

    it('throws no_legacy_script when compatibilityMode is on and NAVIAM.AUTOSCRIPT.LEGACY is missing', () => {
        const { lib, wasSaved } = buildHarness({ legacyInstalled: false });

        assert.throws(
            () => lib.deployScript(scriptWithConfig({ autoscript: 'NVTEST.GATE', onDeploy: 'setup' }), { compatibilityMode: true }),
            (err) => err.reason === 'no_legacy_script'
        );

        assert.strictEqual(wasSaved(), false);
    });

    it('invokes NAVIAM.AUTOSCRIPT.LEGACY with context and returns background result when compatibilityMode is on', () => {
        let capturedCtx = null;
        const { lib, wasSaved, wasLegacyInvoked } = buildHarness({
            legacyInstalled: true,
            legacyRunner: (_name, ctx) => {
                capturedCtx = ctx._entries;
                ctx.put('legacyResult', { deployid: 42, deploying: true, description: 'Deploying script NVTEST.GATE' });
            }
        });

        const res = lib.deployScript(scriptWithConfig({ autoscript: 'nvtest.gate', onDeploy: 'setup' }, 'function setup() {}'), {
            compatibilityMode: true
        });

        assert.strictEqual(wasSaved(), true);
        assert.strictEqual(wasLegacyInvoked(), true);
        assert.strictEqual(capturedCtx.scriptName, 'nvtest.gate');
        assert.strictEqual(typeof capturedCtx.toExternalSynonymValue, 'function');
        assert.strictEqual(res.deploying, true);
        assert.strictEqual(res.deployid, 42);
        assert.strictEqual(res.outcome, 'created');
    });
});
