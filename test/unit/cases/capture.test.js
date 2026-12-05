/*
 * Unit tests for in-memory captureExistingState in the library.
 *
 *   npm run test:unit
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';

import { loadLibrary, loadScriptFunctions } from '../harness.js';

function emptySet() {
    return {
        moveFirst: () => null,
        moveNext: () => null
    };
}

describe('captureExistingState', () => {
    it('extracts in-memory without ScriptDriverFactory and returns a detached JSON copy', () => {
        let scriptDriverUsed = false;
        const propMbo = {
            getName: () => 'MAXPROP',
            getString: (f) => ({ PROPNAME: 'custom.prop', DESCRIPTION: 'Desc', DISPPROPVALUE: 'live-val' }[f] || ''),
            getBoolean: (f) => ({ LIVEREFRESH: true, NULLSALLOWED: true, ONLINECHANGES: true }[f] || false),
            isNull: () => true,
            getMboSet: () => emptySet()
        };

        const types = {
            'com.ibm.tivoli.maximo.script.ScriptDriverFactory': {
                getInstance() {
                    scriptDriverUsed = true;
                    throw new Error('ScriptDriverFactory must not be invoked by captureExistingState');
                }
            },
            'psdi.server.MXServer': {
                getMXServer: () => ({
                    getSystemUserInfo: () => ({}),
                    getMboSet: (name) => ({
                        getMboForUniqueId: (id) => (name === 'MAXPROP' && id === 55 ? propMbo : null),
                        cleanup() {},
                        close() {}
                    })
                })
            }
        };

        const { extractConfigObject } = loadLibrary({
            Java: {
                type: (name) => types[name] || function () {}
            }
        });
        const lib = loadScriptFunctions('resources/naviam.autoscript.library.js', ['captureExistingState'], {
            extractConfigObject
        });

        assert.strictEqual(lib.captureExistingState('properties', null), null);
        assert.strictEqual(lib.captureExistingState('properties', undefined), null);
        assert.strictEqual(lib.captureExistingState('properties', 999), null);

        const first = lib.captureExistingState('properties', 55);
        const second = lib.captureExistingState('properties', '55');
        assert.strictEqual(scriptDriverUsed, false);
        assert.deepStrictEqual(first, {
            propName: 'custom.prop',
            description: 'Desc',
            propValue: 'live-val'
        });
        assert.deepStrictEqual(second, first);
        assert.notStrictEqual(second, first);
    });
});
