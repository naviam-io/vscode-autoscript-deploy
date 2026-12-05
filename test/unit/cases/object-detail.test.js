/*
 * Unit tests for configuration listing and detail extraction routing in the library.
 *
 *   npm run test:unit
 *
 * Capture during a retaining deployment and GET /config/:type[/:id] both dispatch through the
 * declarative config registry. These tests pin all 14 supported configuration types, case-insensitive
 * lookup, formatted list labels, missing-record null handling, and unknown_type rejection.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';

import { loadLibrary, runLibraryBundle } from '../harness.js';

function createJavaStub({ rows = [], mboById = null } = {}) {
    const mboQueries = [];
    const sqlQueries = [];

    class DBShortcut {
        constructor() {
            this.closed = false;
        }
        connect() {}
        executeQuery(sql) {
            sqlQueries.push(sql);
            let idx = -1;
            return {
                closed: false,
                next() {
                    idx += 1;
                    return idx < rows.length;
                },
                getLong() {
                    return rows[idx].id;
                },
                getString(col) {
                    return rows[idx].cols[col - 2] ?? null;
                },
                close() {
                    this.closed = true;
                }
            };
        }
        close() {
            this.closed = true;
        }
    }

    const mxServer = {
        getSystemUserInfo() {
            return {
                getConnectionKey() {
                    return 'sys-conn';
                }
            };
        },
        getMaximoDD() {
            return {
                getMboSetInfo(objectName) {
                    return {
                        getUniqueIDName() {
                            return objectName + 'ID';
                        },
                        getMboValueInfo() {
                            return {};
                        }
                    };
                },
                getTranslator() {
                    return {
                        toInternalString(_domainId, value) {
                            return value;
                        }
                    };
                }
            };
        },
        lookup(serviceName) {
            if (serviceName === 'SECURITY') {
                return {
                    getProfile() {
                        return {
                            hasAppOption() {
                                return true;
                            }
                        };
                    }
                };
            }
            return null;
        },
        getMboSet(objectName) {
            return {
                getMboForUniqueId(id) {
                    mboQueries.push([objectName, id]);
                    return mboById ? mboById(objectName, id) : null;
                },
                cleanup() {},
                close() {}
            };
        }
    };

    const types = {
        'psdi.mbo.DBShortcut': DBShortcut,
        'psdi.server.MXServer': {
            getMXServer() {
                return mxServer;
            }
        }
    };

    return {
        mboQueries,
        sqlQueries,
        Java: {
            type(name) {
                return types[name] || function () {};
            }
        }
    };
}

const EXPECTED_TABLES = {
    messages: 'MAXMESSAGES',
    actions: 'ACTION',
    properties: 'MAXPROP',
    domains: 'MAXDOMAIN',
    crontasks: 'CRONTASKDEF',
    escalations: 'ESCALATION',
    loggers: 'MAXLOGGER',
    integrationobjects: 'MAXINTOBJECT',
    queries: 'QUERY',
    endpoints: 'MAXENDPOINT',
    publishchannels: 'MAXIFACEOUT',
    enterpriseservices: 'MAXIFACEIN',
    externalsystems: 'MAXEXTSYSTEM',
    objects: 'MAXOBJECTCFG'
};

describe('listConfigObjects and extractConfigObject', () => {
    it('routes all 14 configuration types to their Maximo objects for both list and extract', () => {
        Object.entries(EXPECTED_TABLES).forEach(([type, expectedTable]) => {
            const stub = createJavaStub({
                rows: [{ id: 7, cols: ['FIRST', 'SECOND', 'THIRD'] }]
            });
            const lib = loadLibrary({ Java: stub.Java });

            const items = lib.listConfigObjects(type);
            assert.strictEqual(items.length, 1, type + ' should list 1 row');
            assert.strictEqual(items[0].id, 7);
            assert.ok(stub.sqlQueries[0].includes(' from ' + expectedTable), type + ' queried wrong table: ' + stub.sqlQueries[0]);

            const detail = lib.extractConfigObject(type, '42');
            assert.strictEqual(detail, null);
            assert.deepStrictEqual(stub.mboQueries, [[expectedTable, 42]]);
        });
    });

    it('matches camelCase, lowercase, and uppercase type names case-insensitively', () => {
        const stub = createJavaStub();
        const lib = loadLibrary({ Java: stub.Java });

        assert.strictEqual(lib.extractConfigObject('cronTasks', '12345'), null);
        assert.strictEqual(lib.extractConfigObject('CRONTASKS', 99), null);
        assert.deepStrictEqual(stub.mboQueries, [
            ['CRONTASKDEF', 12345],
            ['CRONTASKDEF', 99]
        ]);
    });

    it('formats composite list labels and filters removed MAXOBJECTCFG rows', () => {
        const queryStub = createJavaStub({ rows: [{ id: 1, cols: ['WOTRACK', 'OPEN_WO', 'Open work orders'] }] });
        assert.deepStrictEqual(loadLibrary({ Java: queryStub.Java }).listConfigObjects('queries'), [
            { id: 1, label: 'WOTRACK: OPEN_WO', description: 'Open work orders' }
        ]);

        const domainStub = createJavaStub({ rows: [{ id: 2, cols: ['WOSTATUS', 'SYNONYM', 'Work order status'] }] });
        assert.deepStrictEqual(loadLibrary({ Java: domainStub.Java }).listConfigObjects('domains'), [
            { id: 2, label: 'WOSTATUS (SYNONYM)', description: 'Work order status' }
        ]);

        const msgStub = createJavaStub({ rows: [{ id: 3, cols: ['workorder', 'NotFound', 'Record not found'] }] });
        assert.deepStrictEqual(loadLibrary({ Java: msgStub.Java }).listConfigObjects('messages'), [
            { id: 3, label: 'workorder:NotFound', description: 'Record not found' }
        ]);

        const objStub = createJavaStub({ rows: [] });
        loadLibrary({ Java: objStub.Java }).listConfigObjects('objects');
        assert.match(objStub.sqlQueries[0], /where CHANGED != 'R'/i);
    });

    it('lists every presentation, with the description of its application where there is one', () => {
        const stub = createJavaStub({ rows: [{ id: 4, cols: ['ACTION', 'Actions'] }, { id: 5, cols: ['LIBRARY', null] }] });
        assert.deepStrictEqual(loadLibrary({ Java: stub.Java }).listConfigObjects('presentations'), [
            { id: 4, label: 'ACTION', description: 'Actions' },
            { id: 5, label: 'LIBRARY', description: '' }
        ]);
        assert.match(stub.sqlQueries[0], /\(select DESCRIPTION from MAXAPPS where MAXAPPS\.APP = MAXPRESENTATION\.APP\) from MAXPRESENTATION order by APP$/);
    });

    it('throws unknown_type ScriptError for unknown or deploy-only types', () => {
        const stub = createJavaStub();
        const lib = loadLibrary({ Java: stub.Java });

        assert.throws(
            () => lib.listConfigObjects('widgets'),
            (err) => err && err.reason === 'unknown_type'
        );
        assert.throws(
            () => lib.extractConfigObject('presentations', '1'),
            (err) => err && err.reason === 'unknown_type'
        );
        assert.deepStrictEqual(stub.sqlQueries, []);
        assert.deepStrictEqual(stub.mboQueries, []);
    });

    it('dispatches GET /config/:type and GET /config/:type/:id over HTTP', () => {
        const stub = createJavaStub({ rows: [{ id: 11, cols: ['mxe.hostname', 'Host name'] }] });
        const userInfo = { getUserName: () => 'MAXADMIN' };

        const servletReq = (subpath) => ({
            getHttpServletRequest: () => ({
                getRequestURI: () => '/maximo/api/script/naviam.autoscript.library' + subpath,
                getContextPath: () => '/maximo',
                getMethod: () => 'GET'
            }),
            getQueryParam: () => null
        });

        const listRun = runLibraryBundle({
            Java: stub.Java,
            userInfo,
            httpMethod: 'GET',
            request: servletReq('/config/properties')
        });
        assert.deepStrictEqual(JSON.parse(listRun.responseBody), {
            status: 'success',
            data: [{ id: 11, label: 'mxe.hostname', description: 'Host name' }]
        });

        const detailRun = runLibraryBundle({
            Java: stub.Java,
            userInfo,
            httpMethod: 'GET',
            request: servletReq('/config/properties/11')
        });
        assert.deepStrictEqual(JSON.parse(detailRun.responseBody), {
            status: 'success',
            data: null
        });

        const badRun = runLibraryBundle({
            Java: stub.Java,
            userInfo,
            httpMethod: 'GET',
            request: servletReq('/config/widgets')
        });
        const parsedBad = JSON.parse(badRun.responseBody);
        assert.strictEqual(parsedBad.status, 'error');
        assert.strictEqual(parsedBad.reason, 'unknown_type');
    });
});
