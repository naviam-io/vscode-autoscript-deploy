/*
 * Unit tests for the create-only handling of the Maximo side deploy scripts, run through the
 * function extraction harness.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';
import * as acorn from 'acorn';
import { loadLibrary, loadScriptFunctions } from '../harness.js';

const LIBRARY_SCRIPT = 'resources/naviam.autoscript.library.js';

describe('deployScript createOnly', () => {
    function mxServerReturning(set, closedRef) {
        const wrapped = Object.assign({}, set, {
            setWhere: set.setWhere || (() => {}),
            cleanup: () => {
                if (closedRef) closedRef.closed = true;
            },
            close: () => {
                if (closedRef) closedRef.closed = true;
            }
        });
        return {
            getMXServer: () => ({
                getMboSet: () => wrapped
            })
        };
    }

    function SqlFormat(where) {
        this.where = where;
        this.setObject = () => {};
        this.format = () => this.where;
    }

    it('leaves an existing script untouched and reports the skip', () => {
        const closedRef = { closed: false };
        const existing = { isEmpty: () => false, getMbo: () => assert.fail('the existing script must not be read or changed') };
        const { deployScript } = loadLibrary({
            parse: (source) => acorn.parse(source, { ecmaVersion: 'latest' }),
            Java: {
                type: (name) => ({ 'psdi.server.MXServer': mxServerReturning(existing, closedRef), 'psdi.mbo.SqlFormat': SqlFormat })[name] || function () {}
            },
            userInfo: {}
        });

        const result = deployScript('var scriptConfig = { "autoscript": "NVTEST.CREATEONLY" };\nmain();', { createOnly: true });

        assert.deepStrictEqual(result, { scriptName: 'NVTEST.CREATEONLY', deploying: false, outcome: 'skipped' });
        assert.strictEqual(closedRef.closed, true);
    });

    it('still deletes a script that asks to be deleted', () => {
        let deleted = false;
        const existing = {
            isEmpty: () => false,
            getMbo: () => ({
                delete: () => {
                    deleted = true;
                }
            }),
            save: () => {}
        };
        const { deployScript } = loadLibrary({
            parse: (source) => acorn.parse(source, { ecmaVersion: 'latest' }),
            Java: {
                type: (name) => ({ 'psdi.server.MXServer': mxServerReturning(existing), 'psdi.mbo.SqlFormat': SqlFormat })[name] || function () {}
            },
            userInfo: {}
        });

        const result = deployScript('var scriptConfig = { "autoscript": "NVTEST.CREATEONLY", "_delete": true };', { createOnly: true });

        assert.strictEqual(deleted, true);
        assert.strictEqual(result.deleted, true);
        assert.strictEqual(result.outcome, 'deleted');
    });
});

describe('runDeployScript', () => {
    function createHarness({ driverRun } = {}) {
        const operations = [];
        const capturedContexts = [];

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
            this.values = [];
            this.setObject = (_idx, _obj, _attr, val) => this.values.push(val);
            this.format = () => this.values[0] || this.where;
        }

        const storedScripts = new Set();

        const MXServer = {
            getMXServer: () => ({
                getMboSet: () => {
                    let targetName = '';
                    const mbo = {
                        getUniqueIDValue: () => 1,
                        setValue: (attr, val) => {
                            if (attr === 'AUTOSCRIPT') {
                                targetName = val;
                            }
                        },
                        getMboValue: () => ({ isFlagSet: () => false }),
                        getMboSet: () => ({ deleteAll: () => {} }),
                        delete: () => {
                            operations.push(['delete', targetName]);
                            storedScripts.delete(targetName);
                        }
                    };
                    return {
                        setWhere: (w) => {
                            targetName = w;
                        },
                        isEmpty: () => !storedScripts.has(targetName),
                        add: () => mbo,
                        getMbo: () => mbo,
                        getMboForUniqueId: () => mbo,
                        reset: () => {},
                        save: () => {
                            if (!operations.length || operations[operations.length - 1][0] !== 'delete') {
                                if (operations[operations.length - 1]?.[0] !== 'save' || operations[operations.length - 1]?.[1] !== targetName) {
                                    operations.push(['save', targetName]);
                                }
                                storedScripts.add(targetName);
                            }
                        },
                        cleanup: () => {},
                        close: () => {}
                    };
                },
                getMaximoDD: () => ({
                    getTranslator: () => ({
                        toExternalDefaultValue: () => 'ACTIVE'
                    })
                })
            })
        };

        const ScriptCache = {
            getInstance: () => ({
                getScriptInfo: (name) => (storedScripts.has(name) ? { getName: () => name } : null)
            })
        };

        const ScriptDriverFactory = {
            getInstance: () => ({
                getScriptDriver: (name) => ({
                    runScript: (runName, ctx) => {
                        operations.push(['run', runName]);
                        capturedContexts.push({ driverFor: name, runName, entries: ctx._entries });
                        if (driverRun) {
                            driverRun(runName, ctx);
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
            Java: { type: (name) => types[name] || function () {} },
            parse: (source) => acorn.parse(source, { ecmaVersion: 5 }),
            userInfo: { userName: 'DEFAULT_USER' }
        });

        return { lib, operations, capturedContexts, storedScripts };
    }

    it('passes custom bindings and onDeploy=true without requiring request or service globals', () => {
        const { lib, operations, capturedContexts, storedScripts } = createHarness();
        const helper = { importSomething: () => {} };
        const customUser = { userName: 'CUSTOM_ADMIN' };
        const source = 'var scriptConfig = { autoscript: "my.temp.deploy" };\nhelper.importSomething();\n';

        const res = lib.runDeployScript(source, { bindings: { helper }, userInfo: customUser });

        assert.deepStrictEqual(res, { scriptName: 'MY.TEMP.DEPLOY', executed: true });
        assert.strictEqual(capturedContexts.length, 1);
        assert.strictEqual(capturedContexts[0].entries.onDeploy, true);
        assert.strictEqual(capturedContexts[0].entries.helper, helper);
        assert.strictEqual(capturedContexts[0].entries.userInfo, customUser);
        assert.strictEqual('service' in capturedContexts[0].entries, false);
        assert.strictEqual('request' in capturedContexts[0].entries, false);
        assert.deepStrictEqual(operations, [
            ['save', 'MY.TEMP.DEPLOY'],
            ['run', 'MY.TEMP.DEPLOY'],
            ['delete', 'MY.TEMP.DEPLOY']
        ]);
        assert.strictEqual(storedScripts.size, 0);
    });

    it('normalizes scriptName override to uppercase and cleans up in finally even when execution throws', () => {
        const { lib, operations, storedScripts } = createHarness({
            driverRun: () => {
                throw new Error('boom inside deploy script');
            }
        });
        const source = 'var scriptConfig = { autoscript: "ignored.name" };\n';

        assert.throws(() => lib.runDeployScript(source, { scriptName: '  pkg.install.temp  ' }), /boom inside deploy script/);

        assert.deepStrictEqual(operations, [
            ['save', 'PKG.INSTALL.TEMP'],
            ['run', 'PKG.INSTALL.TEMP'],
            ['delete', 'PKG.INSTALL.TEMP']
        ]);
        assert.strictEqual(storedScripts.size, 0);
    });

    it('rejects deprecated scriptConfig properties by default and forwards compatibilityMode when enabled', () => {
        const legacyCalls = [];
        const { lib, storedScripts } = createHarness({
            driverRun: (runName, ctx) => {
                if (runName === 'NAVIAM.AUTOSCRIPT.LEGACY') {
                    legacyCalls.push(ctx._entries.scriptName);
                    ctx.get('legacyOutcome').put('result', { status: 'success', scriptName: 'MY.LEGACY.DEPLOY', deploying: false });
                }
            }
        });
        storedScripts.add('NAVIAM.AUTOSCRIPT.LEGACY');

        const source =
            'var scriptConfig = { autoscript: "my.legacy.deploy", messages: [{ msgGroup: "G", msgKey: "K", value: "V" }] };\n';

        assert.throws(
            () => lib.runDeployScript(source),
            (err) => err && (err.reason === 'legacy_feature' || err.reason === 'legacy_feature_not_enabled')
        );

        const res = lib.runDeployScript(source, { compatibilityMode: true });
        assert.deepStrictEqual(res, { scriptName: 'MY.LEGACY.DEPLOY', executed: true });
        assert.deepStrictEqual(legacyCalls, ['MY.LEGACY.DEPLOY']);
        assert.strictEqual(storedScripts.has('MY.LEGACY.DEPLOY'), false);
    });
});

/*
 * A stand-in for MXServer that records the where clause and answers whether the set is empty.
 */
function mxServer(empty, seen) {
    const set = { setWhere: (where) => seen.push(where), isEmpty: () => empty, cleanup: () => {}, close: () => {} };
    return {
        getMXServer: () => ({
            getMboSet: (name) => {
                seen.push(name);
                return set;
            }
        })
    };
}

function SqlFormat(where) {
    this.where = where;
    this.values = [];
    this.setObject = (index, object, attribute, value) => this.values.push(value);
    this.format = () => this.where + ' ' + JSON.stringify(this.values);
}

for (const [name, args, object] of [
    ['formExists', ['NVTEST'], 'INSPECTIONFORM'],
    ['presentationExists', ['NVTEST'], 'MAXPRESENTATION'],
    ['reportExists', ['nvtest.rptdesign', 'WOTRACK'], 'REPORT']
]) {
    describe(name, () => {
        it(`looks in ${object} and reports whether a record was found`, () => {
            for (const empty of [true, false]) {
                const seen = [];
                const fn = loadScriptFunctions(LIBRARY_SCRIPT, ['util_close', 'currentUserInfo', 'withMboSet', name], {
                    Java: {
                        type: (typeName) =>
                            ({ 'psdi.server.MXServer': mxServer(empty, seen), 'psdi.mbo.SqlFormat': SqlFormat })[typeName] || function () {}
                    },
                    userInfo: {}
                })[name];

                assert.strictEqual(fn(...args), !empty);
                assert.strictEqual(seen[0], object);
                for (const arg of args) {
                    assert.ok(seen[1].includes(arg), seen[1]);
                }
            }
        });
    });
}
