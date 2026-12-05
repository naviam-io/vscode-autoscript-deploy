import { describe, it } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

import { loadScriptFunctions, REPO_ROOT, runLibraryBundle } from '../harness.js';

const LIBRARY_SCRIPT = 'resources/naviam.autoscript.library.js';

const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));

describe('library bundle envelope', () => {
    it('emits scriptConfig at the top with the package version and dispatches HTTP requests at the end', () => {
        const source = fs.readFileSync(path.join(REPO_ROOT, 'resources', 'naviam.autoscript.library.js'), 'utf8');
        assert.match(source, /^\s*var scriptConfig\s*=/, 'scriptConfig must be the first declaration');
        const footerIndex = source.indexOf('NaviamAutoscriptLibrary.handleHttpRequest()');
        assert.ok(footerIndex > source.length - 300, 'HTTP footer must appear at the end of the bundle');

        const { scriptConfig } = runLibraryBundle();
        assert.deepStrictEqual(scriptConfig, {
            autoscript: 'NAVIAM.AUTOSCRIPT.LIBRARY',
            description: 'Naviam Developer Tools Library',
            version: pkg.version,
            active: true,
            logLevel: 'ERROR'
        });
    });

    it('invokes handleHttpRequest from the footer when httpMethod is present and sets responseBody', () => {
        const configureService = { getConfigLevel: () => 0, configIsRunning: () => false };
        const maxVarsService = { getBoolean: () => false, getString: () => 'MAXADMIN' };
        const securityService = {
            getProfile: () => ({ hasAppOption: (app, opt) => app === 'NAVIAM_UTILS' && opt === 'DEPLOYSCRIPT' })
        };
        const sigOptionSet = {
            setWhere: () => {},
            moveFirst: () => null,
            cleanup: () => {},
            close: () => {}
        };
        const MXServer = {
            getMXServer: () => ({
                isAdminModeOn: () => false,
                getSystemUserInfo: () => ({ getUserName: () => 'MAXADMIN' }),
                getMboSet: (name) => (name === 'SIGOPTION' ? sigOptionSet : null),
                lookup: (name) => {
                    if (name === 'CONFIGURE') return configureService;
                    if (name === 'MAXVARS') return maxVarsService;
                    if (name === 'SECURITY') return securityService;
                    return null;
                }
            })
        };
        const ConfigureServiceRemote = { CONFIGDB_NONE: 0, CONFIGDB_STRUCT: 3 };
        const Java = {
            type: (name) => {
                if (name === 'psdi.server.MXServer') return MXServer;
                if (name === 'psdi.app.configure.ConfigureServiceRemote') return ConfigureServiceRemote;
                return function () {};
            }
        };
        const request = {
            getHttpServletRequest: () => ({
                getRequestURI: () => '/maximo/oslc/script/naviam.autoscript.library/admin',
                getContextPath: () => '/maximo'
            }),
            getQueryParam: () => null
        };

        const { responseBody } = runLibraryBundle({
            Java,
            httpMethod: 'GET',
            request,
            service: { scriptName: 'NAVIAM.AUTOSCRIPT.LIBRARY', log_error: () => {} },
            userInfo: { getUserName: () => 'WILSON' }
        });

        assert.deepStrictEqual(JSON.parse(responseBody), {
            adminModeOn: false,
            configuring: false,
            configDBRequired: false,
            configDBRequiresAdminMode: false,
            configDBLevel: 0,
            esig: {},
            status: 'success'
        });
    });

    it('rejects HTTP requests without NAVIAM_UTILS/DEPLOYSCRIPT or ADMINGROUP membership', () => {
        const groupUserSet = { setWhere: () => {}, isEmpty: () => true, cleanup: () => {}, close: () => {} };
        const MXServer = {
            getMXServer: () => ({
                getSystemUserInfo: () => ({ getUserName: () => 'MAXADMIN' }),
                getMboSet: () => groupUserSet,
                lookup: (name) => {
                    if (name === 'SECURITY') return { getProfile: () => ({ hasAppOption: () => false }) };
                    if (name === 'MAXVARS') return { getString: () => 'MAXADMIN' };
                    return null;
                }
            })
        };
        function SqlFormat() {
            this.setObject = () => {};
            this.format = () => '';
        }
        const Java = {
            type: (name) => {
                if (name === 'psdi.server.MXServer') return MXServer;
                if (name === 'psdi.mbo.SqlFormat') return SqlFormat;
                return function () {};
            }
        };
        const request = {
            getHttpServletRequest: () => ({
                getRequestURI: () => '/maximo/oslc/script/naviam.autoscript.library/admin',
                getContextPath: () => '/maximo'
            }),
            getQueryParam: () => null
        };

        const { responseBody } = runLibraryBundle({
            Java,
            httpMethod: 'GET',
            request,
            service: { scriptName: 'NAVIAM.AUTOSCRIPT.LIBRARY', log_error: () => {} },
            userInfo: { getUserName: () => 'GUEST' }
        });

        const parsed = JSON.parse(responseBody);
        assert.strictEqual(parsed.status, 'error');
        assert.strictEqual(parsed.reason, 'no_permission');
    });
});

describe('HTTP router in the library', () => {
    it('routePath strips contextPath and /oslc/script or /api/script case-insensitively and decodes segments', () => {
        const { routePath } = loadScriptFunctions(LIBRARY_SCRIPT, ['routePath']);
        assert.deepStrictEqual(
            routePath('/maximo/oslc/script/naviam.autoscript.library/admin', '/maximo', 'NAVIAM.AUTOSCRIPT.LIBRARY'),
            ['admin']
        );
        assert.deepStrictEqual(
            routePath('/maximo/api/script/NAVIAM.AUTOSCRIPT.LIBRARY/admin/dbconfig/messages', '/maximo', 'naviam.autoscript.library'),
            ['admin', 'dbconfig', 'messages']
        );
        assert.deepStrictEqual(
            routePath('/oslc/script/naviam.autoscript.library/screens/WOTRACK%2BCUST/', '', 'NAVIAM.AUTOSCRIPT.LIBRARY'),
            ['screens', 'WOTRACK+CUST']
        );
        assert.deepStrictEqual(
            routePath('/maximo/api/script/naviam.autoscript.library/', '/maximo', 'NAVIAM.AUTOSCRIPT.LIBRARY'),
            []
        );
        assert.deepStrictEqual(
            routePath('/maximo/oslc/os/mxapiautoscript', '/maximo', 'NAVIAM.AUTOSCRIPT.LIBRARY'),
            []
        );
        assert.deepStrictEqual(
            routePath('/maximo/oslc/script/naviam.autoscript.libraryother/admin', '/maximo', 'NAVIAM.AUTOSCRIPT.LIBRARY'),
            []
        );
    });

    it('isCreateOnly checks query("createOnly") === "true"', () => {
        const { isCreateOnly } = loadScriptFunctions(LIBRARY_SCRIPT, ['isCreateOnly']);
        const reqWith = (val) => ({ method: 'POST', path: [], query: (k) => (k === 'createOnly' ? val : null), body: '' });
        assert.strictEqual(isCreateOnly(reqWith('true')), true);
        assert.strictEqual(isCreateOnly(reqWith('false')), false);
        assert.strictEqual(isCreateOnly(reqWith(null)), false);
    });

    it('dispatch matches method, binds :params, adds status: "success", and handles SSE undefined', () => {
        const { ScriptError, dispatch } = loadScriptFunctions(LIBRARY_SCRIPT, [
            'ScriptError',
            'matchPattern',
            'logHttpError',
            'errorResponse',
            'dispatch'
        ]);
        const routes = [
            { method: 'GET', path: '/items', handle: () => ({ items: [1, 2] }) },
            { method: 'GET', path: '/items/:id', handle: (_req, params) => ({ id: params.id }) },
            { method: 'POST', path: '/stream', handle: () => undefined },
            {
                method: 'POST',
                path: '/fail',
                handle: () => {
                    throw new ScriptError('bad_req', 'Invalid input');
                }
            }
        ];
        const makeReq = (method, segs) => ({ method, path: segs, query: () => null, body: '' });

        assert.deepStrictEqual(JSON.parse(dispatch(routes, makeReq('GET', ['items']))), {
            items: [1, 2],
            status: 'success'
        });
        assert.deepStrictEqual(JSON.parse(dispatch(routes, makeReq('GET', ['items', 'abc']))), {
            id: 'abc',
            status: 'success'
        });
        assert.strictEqual(dispatch(routes, makeReq('POST', ['stream'])), undefined);

        const wrongMethod = JSON.parse(dispatch(routes, makeReq('DELETE', ['items'])));
        assert.strictEqual(wrongMethod.status, 'error');
        assert.strictEqual(wrongMethod.reason, 'method_not_allowed');

        const missing = JSON.parse(dispatch(routes, makeReq('GET', ['unknown'])));
        assert.strictEqual(missing.status, 'error');
        assert.strictEqual(missing.reason, 'not_found');

        assert.deepStrictEqual(JSON.parse(dispatch(routes, makeReq('POST', ['fail']))), {
            status: 'error',
            reason: 'bad_req',
            message: 'Invalid input'
        });
    });

    it('dispatch maps MXException and RuntimeException wrapping MXException', () => {
        function MXException(group, key, msg) {
            this.getErrorGroup = () => group;
            this.getErrorKey = () => key;
            this.getMessage = () => msg;
        }
        function RuntimeException(cause, msg) {
            this.getCause = () => cause;
            this.getMessage = () => msg;
        }
        const { dispatch } = loadScriptFunctions(
            LIBRARY_SCRIPT,
            ['ScriptError', 'matchPattern', 'logHttpError', 'errorResponse', 'dispatch'],
            {
                Java: {
                    type: (name) => {
                        if (name === 'psdi.util.MXException') return MXException;
                        if (name === 'java.lang.RuntimeException') return RuntimeException;
                        return function () {};
                    }
                }
            }
        );

        const routes = [
            {
                method: 'POST',
                path: '/mx',
                handle: () => {
                    throw new MXException('system', 'notfound', 'BMXAA0001E - Not found');
                }
            },
            {
                method: 'POST',
                path: '/rt',
                handle: () => {
                    throw new RuntimeException(new MXException('iface', 'bad', 'BMXAA0002E - Bad'), 'wrapped');
                }
            }
        ];
        const makeReq = (segs) => ({ method: 'POST', path: segs, query: () => null, body: '' });

        assert.deepStrictEqual(JSON.parse(dispatch(routes, makeReq(['mx']))), {
            status: 'error',
            reason: 'system_notfound',
            message: 'BMXAA0001E - Not found'
        });
        assert.deepStrictEqual(JSON.parse(dispatch(routes, makeReq(['rt']))), {
            status: 'error',
            reason: 'iface_bad',
            message: 'BMXAA0002E - Bad'
        });
    });

    it('handles admin write and dbconfig routes and enforces CONFIGUR options', () => {
        const calls = [];
        let adminOn = false;
        let esigEnabled = true;
        const configureService = {
            getConfigLevel: () => 3,
            configIsRunning: () => false,
            listenToConfigDB: (listener) => {
                listener._status = 'BMXAA6819I - ConfigDB completed.';
            },
            runConfigDB: () => {
                calls.push('runConfigDB');
            }
        };
        const sigOptionRow = {
            getString: (f) => (f === 'OPTIONNAME' ? 'ADMINMODE' : ''),
            getBoolean: (f) => (f === 'ESIGENABLED' ? esigEnabled : false),
            setValue: (_f, val) => {
                esigEnabled = Boolean(val);
            }
        };
        let rowIdx = 0;
        const sigOptionSet = {
            setWhere: () => {},
            moveFirst: () => {
                rowIdx = 0;
                return sigOptionRow;
            },
            moveNext: () => {
                rowIdx += 1;
                return rowIdx === 0 ? sigOptionRow : null;
            },
            save: () => {
                calls.push('sigOptionSet.save');
            },
            cleanup: () => {},
            close: () => {}
        };
        const monitorSet = {
            add: () => ({
                _status: '',
                getString: () => 'BMXAA6819I - ConfigDB completed.'
            }),
            cleanup: () => {},
            close: () => {}
        };
        const groupUserSet = { setWhere: () => {}, isEmpty: () => true, cleanup: () => {}, close: () => {} };
        let grantedOptions = new Set(['NAVIAM_UTILS:DEPLOYSCRIPT', 'CONFIGUR:ADMINMODE', 'CONFIGUR:CONFIGURE']);

        const MXServer = {
            getMXServer: () => ({
                isAdminModeOn: () => adminOn,
                isAdminModeOff: () => !adminOn,
                reloadAdminModeByThread: (mode) => {
                    adminOn = mode === 'ON';
                    calls.push('adminMode:' + mode);
                },
                reloadMaximoCache: (cache) => {
                    calls.push('reloadCache:' + cache);
                },
                getSystemUserInfo: () => ({ getUserName: () => 'MAXADMIN' }),
                getMboSet: (name) => {
                    if (name === 'SIGOPTION') return sigOptionSet;
                    if (name === 'PROCESSMONITOR') return monitorSet;
                    if (name === 'GROUPUSER') return groupUserSet;
                    return null;
                },
                lookup: (name) => {
                    if (name === 'CONFIGURE') return configureService;
                    if (name === 'MAXVARS') return { getBoolean: () => false, getString: () => 'MAXADMIN' };
                    if (name === 'SECURITY') {
                        return {
                            getProfile: () => ({
                                hasAppOption: (app, opt) => grantedOptions.has(app + ':' + opt)
                            })
                        };
                    }
                    return null;
                }
            })
        };
        function SqlFormat() {
            this.setObject = () => {};
            this.format = () => '';
        }
        const Java = {
            type: (name) => {
                if (name === 'psdi.server.MXServer') return MXServer;
                if (name === 'psdi.app.configure.ConfigureServiceRemote') return { CONFIGDB_NONE: 0, CONFIGDB_STRUCT: 3 };
                if (name === 'psdi.security.AdminModeManager') return { ADMIN_ON: 'ON', ADMIN_OFF: 'OFF' };
                if (name === 'psdi.mbo.SqlFormat') return SqlFormat;
                return function () {};
            }
        };

        const callHttp = (method, subpath, body = '') => {
            const { responseBody } = runLibraryBundle({
                Java,
                httpMethod: method,
                requestBody: body,
                request: {
                    getHttpServletRequest: () => ({
                        getRequestURI: () => '/maximo/oslc/script/naviam.autoscript.library' + subpath,
                        getContextPath: () => '/maximo'
                    }),
                    getQueryParam: () => null
                },
                service: { scriptName: 'NAVIAM.AUTOSCRIPT.LIBRARY', log_error: () => {} },
                userInfo: { getUserName: () => 'WILSON' }
            });
            return responseBody ? JSON.parse(responseBody) : undefined;
        };

        assert.deepStrictEqual(callHttp('POST', '/admin/mode', JSON.stringify({ enabled: true })), { status: 'success' });
        assert.strictEqual(adminOn, true);

        assert.deepStrictEqual(callHttp('POST', '/admin/esig', JSON.stringify({ ADMINMODE: false })), { status: 'success' });
        assert.strictEqual(esigEnabled, false);
        assert.ok(calls.includes('sigOptionSet.save'));
        assert.ok(calls.includes('reloadCache:SIGNATURE'));

        assert.deepStrictEqual(callHttp('POST', '/admin/dbconfig/apply'), { status: 'success' });
        assert.ok(calls.includes('runConfigDB'));

        assert.deepStrictEqual(callHttp('GET', '/admin/dbconfig/messages'), {
            messages: 'BMXAA6819I - ConfigDB completed.',
            status: 'success'
        });

        assert.deepStrictEqual(callHttp('POST', '/config', ''), {
            status: 'error',
            reason: 'missing_body',
            message: 'A configuration deployment requires a JSON request body.'
        });

        grantedOptions = new Set(['NAVIAM_UTILS:DEPLOYSCRIPT']);
        const denied = callHttp('POST', '/admin/mode', JSON.stringify({ enabled: false }));
        assert.strictEqual(denied.status, 'error');
        assert.strictEqual(denied.reason, 'no_permission');
    });

    it('handles /forms routes including GET /forms, GET /forms/:id, form_not_found, and POST /forms?createOnly=true', () => {
        const rows = [
            { INSPFORMNUM: '1001', NAME: 'Safety Check', STATUS: 'ACTIVE', ID: 42 },
            { INSPFORMNUM: '1001', NAME: 'Safety Check Old', STATUS: 'INACTIVE', ID: 41 }
        ];
        let cursor = -1;
        const makeRowMbo = (r) => ({
            getName: () => 'INSPECTIONFORM',
            getString: (f) => r[f] || '',
            getInt: () => 1,
            getBoolean: () => false,
            isNull: () => true,
            getUniqueIDValue: () => r.ID,
            getMboSet: () => ({ moveFirst: () => null, moveNext: () => null })
        });
        let formExistsFlag = true;
        const formSet = {
            setOrderBy: () => {},
            setWhere: () => {},
            isEmpty: () => !formExistsFlag,
            moveFirst: () => {
                cursor = 0;
                return makeRowMbo(rows[0]);
            },
            moveNext: () => {
                cursor += 1;
                return rows[cursor] ? makeRowMbo(rows[cursor]) : null;
            },
            getMboForUniqueId: (id) => (id === 42 ? makeRowMbo(rows[0]) : null),
            cleanup: () => {},
            close: () => {}
        };
        const MXServer = {
            getMXServer: () => ({
                getMaximoDD: () => ({ getMboSetInfo: () => ({ getMboValueInfo: () => null }) }),
                getSystemUserInfo: () => ({ getUserName: () => 'MAXADMIN' }),
                getMboSet: (name) => (name === 'INSPECTIONFORM' ? formSet : null),
                lookup: (name) => {
                    if (name === 'SECURITY') {
                        return { getProfile: () => ({ hasAppOption: () => true }) };
                    }
                    return null;
                }
            })
        };
        function SqlFormat() {
            this.setObject = () => {};
            this.format = () => '';
        }
        const Java = {
            type: (name) => {
                if (name === 'psdi.server.MXServer') return MXServer;
                if (name === 'psdi.mbo.SqlFormat') return SqlFormat;
                if (name === 'psdi.util.Version') return { getProductVersion: () => '9.0' };
                return function () {};
            }
        };
        const callHttp = (method, subpath, queryParams = {}, body = '') => {
            const { responseBody } = runLibraryBundle({
                Java,
                httpMethod: method,
                requestBody: body,
                request: {
                    getHttpServletRequest: () => ({
                        getRequestURI: () => '/maximo/oslc/script/naviam.autoscript.library' + subpath,
                        getContextPath: () => '/maximo'
                    }),
                    getQueryParam: (k) => (k in queryParams ? queryParams[k] : null)
                },
                service: { scriptName: 'NAVIAM.AUTOSCRIPT.LIBRARY', log_error: () => {} },
                userInfo: { getUserName: () => 'WILSON', getInsertSite: () => 'BEDFORD' }
            });
            return JSON.parse(responseBody);
        };

        const listed = callHttp('GET', '/forms');
        assert.strictEqual(listed.status, 'success');
        assert.strictEqual(listed.inspectionForms.length, 1);
        assert.strictEqual(listed.inspectionForms[0].id, 42);

        const extracted = callHttp('GET', '/forms/42');
        assert.strictEqual(extracted.status, 'success');
        assert.strictEqual(extracted.form.name, 'Safety Check');
        assert.strictEqual(extracted.form.inspformnum, '1001');

        const missing = callHttp('GET', '/forms/999');
        assert.deepStrictEqual(missing, {
            status: 'error',
            reason: 'form_not_found',
            message: 'Inspection form 999 was not found.'
        });

        formExistsFlag = true;
        const skipped = callHttp('POST', '/forms', { createOnly: 'true' }, JSON.stringify({ name: 'Safety Check' }));
        assert.deepStrictEqual(skipped, { outcome: 'skipped', status: 'success' });
    });

    it('handles /reports routes including GET /reports, GET /reports/:id, report_not_found, and POST /reports?createOnly=true', () => {
        const row = {
            getUniqueIDValue: () => 11,
            getString: (f) => {
                if (f === 'REPORTNAME') return 'woprint.rptdesign';
                if (f === 'REPORTFOLDER') return 'WOTRACK';
                if (f === 'APPNAME') return 'WOTRACK';
                if (f === 'DESCRIPTION') return 'Work Order Details';
                if (f === 'REPORT_DESIGN.DESIGN') return '<report/>';
                return '';
            },
            getInt: () => 1,
            getBoolean: () => false,
            isNull: (f) => f !== 'REPORT_DESIGN.DESIGN',
            getMboSet: () => ({ setOrderBy: () => {}, moveFirst: () => null, moveNext: () => null })
        };
        const unimportedRow = {
            ...row,
            getString: (f) => (f === 'REPORT_DESIGN.DESIGN' ? '' : row.getString(f)),
            isNull: () => true
        };
        let done = false;
        const reportSet = {
            setWhere: () => {},
            setOrderBy: () => {},
            isEmpty: () => false,
            moveFirst: () => {
                done = false;
                return row;
            },
            moveNext: () => {
                if (!done) {
                    done = true;
                }
                return null;
            },
            getMboForUniqueId: (id) => {
                if (id === 11) return row;
                if (id === 12) return unimportedRow;
                return null;
            },
            cleanup: () => {},
            close: () => {}
        };
        let engineInitialized = false;
        const MXServer = {
            getMXServer: () => ({
                getMaximoDD: () => ({}),
                getSystemUserInfo: () => ({ getUserName: () => 'MAXADMIN' }),
                getMboSet: (name) => (name === 'REPORT' ? reportSet : null),
                lookup: (name) => {
                    if (name === 'SECURITY') return { getProfile: () => ({ hasAppOption: () => true }) };
                    if (name === 'BIRTREPORT') {
                        return {
                            exportReport: () => {
                                if (!engineInitialized) {
                                    throw new Error('BIRT Report Engine not initialized properly for this operation to work.');
                                }
                                return null;
                            }
                        };
                    }
                    return null;
                }
            })
        };
        function SqlFormat() {
            this.setObject = () => {};
            this.format = () => '';
        }
        const Java = {
            type: (name) => {
                if (name === 'psdi.server.MXServer') return MXServer;
                if (name === 'psdi.mbo.SqlFormat') return SqlFormat;
                if (name === 'com.ibm.tivoli.maximo.report.birt.engine.MXReportEngine') {
                    return {
                        getReportEngine: () => {
                            engineInitialized = true;
                        }
                    };
                }
                return function () {};
            }
        };
        const callHttp = (method, subpath, queryParams = {}, body = '') => {
            const { responseBody } = runLibraryBundle({
                Java,
                httpMethod: method,
                requestBody: body,
                request: {
                    getHttpServletRequest: () => ({
                        getRequestURI: () => '/maximo/oslc/script/naviam.autoscript.library' + subpath,
                        getContextPath: () => '/maximo'
                    }),
                    getQueryParam: (k) => (k in queryParams ? queryParams[k] : null)
                },
                service: { scriptName: 'NAVIAM.AUTOSCRIPT.LIBRARY', log_error: () => {} },
                userInfo: { getUserName: () => 'WILSON' }
            });
            return JSON.parse(responseBody);
        };

        const listed = callHttp('GET', '/reports');
        assert.strictEqual(listed.status, 'success');
        assert.deepStrictEqual(listed.reports, [
            {
                reportId: 11,
                label: 'Work Order Details',
                description: 'woprint.rptdesign (WOTRACK)',
                reportName: 'woprint.rptdesign',
                app: 'WOTRACK'
            }
        ]);

        const extracted = callHttp('GET', '/reports/11');
        assert.strictEqual(extracted.status, 'success');
        assert.strictEqual(extracted.report.reportName, 'woprint.rptdesign');

        assert.deepStrictEqual(callHttp('GET', '/reports/12'), {
            status: 'error',
            reason: 'report_design_not_found',
            message: 'Report woprint.rptdesign (WOTRACK) has no imported design in Maximo.'
        });

        assert.deepStrictEqual(callHttp('GET', '/reports/999'), {
            status: 'error',
            reason: 'report_not_found',
            message: 'Report 999 was not found.'
        });

        assert.deepStrictEqual(
            callHttp('POST', '/reports', { createOnly: 'true' }, JSON.stringify({ reportName: 'woprint.rptdesign', appName: 'WOTRACK', design: '<r/>' })),
            { outcome: 'skipped', status: 'success' }
        );
    });

    it('handles /scripts, /scripts/run, and /scripts/source routes including language=python and createOnly=true', () => {
        const storedSources = new Map();
        const runCalls = [];

        function HashMap() {
            const entries = {};
            this.put = (k, v) => {
                entries[k] = v;
            };
            this.get = (k) => entries[k];
        }

        function SqlFormat(where) {
            this.where = where;
            this.values = [];
            this.setObject = (_idx, _obj, _attr, val) => this.values.push(val);
            this.format = () => String(this.values[0] || this.where).toUpperCase();
        }

        const MXServer = {
            getMXServer: () => ({
                getMaximoDD: () => ({}),
                getSystemUserInfo: () => ({ getUserName: () => 'MAXADMIN' }),
                lookup: (name) => (name === 'SECURITY' ? { getProfile: () => ({ hasAppOption: () => true }) } : null),
                getMboSet: (name) => {
                    if (name !== 'AUTOSCRIPT') return null;
                    let key = '';
                    let pendingSource = '';
                    let pendingDelete = false;
                    const mbo = {
                        getUniqueIDValue: () => 1,
                        getString: (f) => (f === 'SOURCE' ? storedSources.get(key) || '' : ''),
                        setValue: (f, val) => {
                            if (f === 'AUTOSCRIPT') key = String(val).toUpperCase();
                            if (f === 'SOURCE') pendingSource = val;
                        },
                        getMboValue: () => ({ isFlagSet: () => false }),
                        getMboSet: () => ({ deleteAll: () => {} }),
                        delete: () => {
                            pendingDelete = true;
                        }
                    };
                    return {
                        setWhere: (w) => {
                            key = w;
                        },
                        isEmpty: () => !storedSources.has(key),
                        add: () => mbo,
                        getMbo: () => mbo,
                        getMboForUniqueId: () => mbo,
                        reset: () => {},
                        save: () => {
                            if (pendingDelete) {
                                storedSources.delete(key);
                            } else if (pendingSource) {
                                storedSources.set(key, pendingSource);
                            }
                        },
                        cleanup: () => {},
                        close: () => {}
                    };
                }
            })
        };

        const ScriptCache = {
            getInstance: () => ({
                getScriptInfo: (name) => (storedSources.has(name) ? { getName: () => name } : null)
            })
        };

        const ScriptDriverFactory = {
            getInstance: () => ({
                getScriptDriver: () => ({
                    runScript: (name) => runCalls.push(name)
                })
            })
        };

        const Java = {
            type: (name) => {
                if (name === 'psdi.server.MXServer') return MXServer;
                if (name === 'psdi.mbo.SqlFormat') return SqlFormat;
                if (name === 'psdi.mbo.MboConstants') return { READONLY: 7, NOACCESSCHECK: 2 };
                if (name === 'java.util.HashMap') return HashMap;
                if (name === 'com.ibm.tivoli.maximo.script.ScriptCache') return ScriptCache;
                if (name === 'com.ibm.tivoli.maximo.script.ScriptDriverFactory') return ScriptDriverFactory;
                return function () {};
            }
        };

        const callHttp = (method, subpath, queryParams = {}, body = '') => {
            const { responseBody } = runLibraryBundle({
                Java,
                httpMethod: method,
                requestBody: body,
                request: {
                    getHttpServletRequest: () => ({
                        getRequestURI: () => '/maximo/oslc/script/naviam.autoscript.library' + subpath,
                        getContextPath: () => '/maximo'
                    }),
                    getQueryParam: (k) => (k in queryParams ? queryParams[k] : null)
                },
                service: { scriptName: 'NAVIAM.AUTOSCRIPT.LIBRARY', log_error: () => {} },
                userInfo: { getUserName: () => 'WILSON' }
            });
            return JSON.parse(responseBody);
        };

        const pySource = 'scriptConfig = """{"autoscript": "PY.ROUTE.TEST", "description": "Python route"}"""\nprint("hi")\n';

        assert.deepStrictEqual(callHttp('POST', '/scripts/source', { language: 'python' }, pySource), {
            source: '',
            status: 'success'
        });

        const deployed = callHttp('POST', '/scripts', { language: 'python' }, pySource);
        assert.deepStrictEqual(deployed, {
            scriptName: 'PY.ROUTE.TEST',
            warnings: [],
            outcome: 'created',
            status: 'success'
        });

        assert.deepStrictEqual(callHttp('POST', '/scripts/source', { language: 'python' }, pySource), {
            source: pySource,
            status: 'success'
        });

        assert.deepStrictEqual(callHttp('POST', '/scripts', { language: 'python', createOnly: 'true' }, pySource), {
            scriptName: 'PY.ROUTE.TEST',
            deploying: false,
            outcome: 'skipped',
            status: 'success'
        });

        const oneOffSource = 'scriptConfig = """{"autoscript": "PY.ONEOFF"}"""\nprint("once")\n';
        const ran = callHttp('POST', '/scripts/run', { language: 'python' }, oneOffSource);
        assert.deepStrictEqual(ran, {
            scriptName: 'PY.ONEOFF',
            executed: true,
            status: 'success'
        });
        assert.deepStrictEqual(runCalls, ['PY.ONEOFF']);
        assert.strictEqual(storedSources.has('PY.ONEOFF'), false);

        const deprecatedOneOff =
            'scriptConfig = """{"autoscript": "PY.DEPRECATED.ONEOFF", "messages": [{"msgGroup": "G", "msgKey": "K", "value": "V"}]}"""\nprint("legacy")\n';
        const rejectedDeprecated = callHttp('POST', '/scripts/run', { language: 'python' }, deprecatedOneOff);
        assert.strictEqual(rejectedDeprecated.status, 'error');
        assert.strictEqual(rejectedDeprecated.reason, 'legacy_feature');
    });

    it('extracts a script with its scriptConfig through GET /scripts/:name', () => {
        const mboSet = (rows) => {
            let i = 0;
            return {
                isEmpty: () => rows.length === 0,
                getMbo: () => rows[0],
                moveFirst: () => ((i = 0), rows[0] || null),
                moveNext: () => rows[++i] || null
            };
        };
        const mbo = (fields, sets = {}) => ({
            getString: (k) => (fields[k] == null ? '' : String(fields[k])),
            getBoolean: (k) => Boolean(fields[k]),
            getInt: (k) => Number(fields[k] || 0),
            isNull: (k) => fields[k] == null,
            getMboSet: (k) => mboSet(sets[k] || [])
        });
        const scripts = {
            'EX.JS': mbo(
                {
                    AUTOSCRIPT: 'EX.JS',
                    SCRIPTLANGUAGE: 'javascript',
                    DESCRIPTION: 'Extract test',
                    VERSION: '1.0.0',
                    ACTIVE: true,
                    LOGLEVEL: 'ERROR',
                    INTERFACE: false,
                    SOURCE:
                        '// scriptConfig is below\nmain();\n\nfunction main() {\n    service.log_info("x");\n}\n\nvar scriptConfig = {\n    "autoscript": "EX.JS",\n    "description": "old { \\"brace\\" }"\n};\n'
                },
                {
                    AUTOSCRIPTVARS: [
                        mbo({ VARNAME: 'v1', VARBINDINGTYPE: 'ATTRIBUTE', VARTYPE: 'IN', ALLOWOVERRIDE: false, VARBINDINGVALUE: 'DESCRIPTION' })
                    ],
                    SCRIPTLAUNCHPOINT: [
                        mbo(
                            {
                                LAUNCHPOINTNAME: 'EX.JS.SAVE',
                                LAUNCHPOINTTYPE: 'OBJECT',
                                ACTIVE: true,
                                OBJECTNAME: 'ASSET',
                                EVENTTYPE: 4,
                                ADD: true,
                                UPDATE: true,
                                DELETE: false,
                                EVCONTEXT: 2
                            },
                            { LAUNCHPOINTVARS: [mbo({ VARNAME: 'v1', VARBINDINGVALUE: 'ASSETNUM' })] }
                        )
                    ]
                }
            ),
            'EX.PY': mbo(
                {
                    AUTOSCRIPT: 'EX.PY',
                    SCRIPTLANGUAGE: 'jython',
                    ACTIVE: false,
                    LOGLEVEL: 'INFO',
                    INTERFACE: true,
                    SOURCE: '# scriptConfig comment\nprint("hi")\n\nscriptConfig = """{\n    "autoscript": "EX.PY"\n}"""\n'
                },
                {
                    SCRIPTLAUNCHPOINT: [
                        mbo({
                            LAUNCHPOINTNAME: 'EX.PY.ATTR',
                            LAUNCHPOINTTYPE: 'ATTRIBUTE',
                            ACTIVE: true,
                            DESCRIPTION: 'Attr',
                            OBJECTNAME: 'WORKORDER',
                            ATTRIBUTENAME: 'STATUS',
                            ATTRIBUTEEVENT: 2
                        })
                    ]
                }
            ),
            'EX.MBR': mbo({ AUTOSCRIPT: 'EX.MBR', SCRIPTLANGUAGE: 'MBR' })
        };

        function SqlFormat() {
            this.setObject = (_idx, _obj, _attr, val) => {
                this.value = val;
            };
            this.format = () => String(this.value).toUpperCase();
        }
        const MXServer = {
            getMXServer: () => ({
                lookup: (name) => (name === 'SECURITY' ? { getProfile: () => ({ hasAppOption: () => true }) } : null),
                getMboSet: () => {
                    let rows = [];
                    return Object.assign(
                        {
                            setWhere: (w) => {
                                rows = scripts[w] ? [scripts[w]] : [];
                            },
                            cleanup: () => {},
                            close: () => {}
                        },
                        {
                            isEmpty: () => rows.length === 0,
                            getMbo: () => rows[0]
                        }
                    );
                }
            })
        };
        const Java = {
            type: (name) => {
                if (name === 'psdi.server.MXServer') return MXServer;
                if (name === 'psdi.mbo.SqlFormat') return SqlFormat;
                return function () {};
            }
        };

        const extract = (name) =>
            JSON.parse(
                runLibraryBundle({
                    Java,
                    httpMethod: 'GET',
                    requestBody: '',
                    request: {
                        getHttpServletRequest: () => ({
                            getRequestURI: () => '/maximo/oslc/script/naviam.autoscript.library/scripts/' + name,
                            getContextPath: () => '/maximo'
                        }),
                        getQueryParam: () => null
                    },
                    service: { scriptName: 'NAVIAM.AUTOSCRIPT.LIBRARY', log_error: () => {} },
                    userInfo: { getUserName: () => 'WILSON' }
                }).responseBody
            );

        // Expected scripts are the output of the retired naviam.autoscript.extract.js for the same records.
        assert.deepStrictEqual(extract('ex.js'), {
            script:
                '// scriptConfig is below\nmain();\n\nfunction main() {\n    service.log_info("x");\n}\n\n\n\nvar scriptConfig={\n    "autoscript": "EX.JS",\n    "description": "Extract test",\n    "version": "1.0.0",\n    "active": true,\n    "logLevel": "ERROR",\n    "allowInvokingScriptFunctions": false,\n    "autoScriptVars": [\n        {\n            "varName": "v1",\n            "varBindingType": "ATTRIBUTE",\n            "varType": "IN",\n            "allowOverride": false,\n            "varBindingValue": "DESCRIPTION"\n        }\n    ],\n    "scriptLaunchPoints": [\n        {\n            "launchPointName": "EX.JS.SAVE",\n            "launchPointType": "OBJECT",\n            "active": true,\n            "objectName": "ASSET",\n            "save": true,\n            "add": true,\n            "update": true,\n            "delete": false,\n            "afterCommit": true,\n            "launchPointVars": [\n                {\n                    "varName": "v1",\n                    "varBindingValue": "ASSETNUM"\n                }\n            ]\n        }\n    ]\n};',
            scriptLanguage: 'javascript',
            status: 'success'
        });
        assert.deepStrictEqual(extract('EX.PY'), {
            script:
                '# scriptConfig comment\nprint("hi")\n\n\n\nscriptConfig="""{\n    "autoscript": "EX.PY",\n    "description": "",\n    "version": "",\n    "active": false,\n    "logLevel": "INFO",\n    "allowInvokingScriptFunctions": true,\n    "scriptLaunchPoints": [\n        {\n            "launchPointName": "EX.PY.ATTR",\n            "launchPointType": "ATTRIBUTE",\n            "active": true,\n            "description": "Attr",\n            "objectName": "WORKORDER",\n            "attributeName": "STATUS",\n            "validate": true\n        }\n    ]\n}"""',
            scriptLanguage: 'jython',
            status: 'success'
        });
        assert.deepStrictEqual(extract('EX.MBR'), {
            status: 'error',
            reason: 'mbr_not_supported',
            message: 'MBR language support is not available.'
        });
        assert.deepStrictEqual(extract('MISSING'), {
            status: 'error',
            reason: 'script_not_found',
            message: 'The automation script MISSING was not found.'
        });
    });

    it('requires strict CONFIGUR app options without ADMINGROUP fallback on admin mode, esig, and dbconfig apply', () => {
        const groupUserSet = { setWhere: () => {}, isEmpty: () => false, cleanup: () => {}, close: () => {} };
        const sigOptionSet = { setWhere: () => {}, moveFirst: () => null, cleanup: () => {}, close: () => {} };
        const MXServer = {
            getMXServer: () => ({
                isAdminModeOn: () => false,
                getSystemUserInfo: () => ({ getUserName: () => 'MAXADMIN' }),
                getMboSet: (name) => (name === 'SIGOPTION' ? sigOptionSet : groupUserSet),
                lookup: (name) => {
                    if (name === 'CONFIGURE') return { getConfigLevel: () => 0, configIsRunning: () => false };
                    if (name === 'SECURITY') return { getProfile: () => ({ hasAppOption: () => false }) };
                    if (name === 'MAXVARS') return { getBoolean: () => false, getString: () => 'MAXADMIN' };
                    return null;
                }
            })
        };
        function SqlFormat() {
            this.setObject = () => {};
            this.format = () => '';
        }
        const Java = {
            type: (name) => {
                if (name === 'psdi.server.MXServer') return MXServer;
                if (name === 'psdi.mbo.SqlFormat') return SqlFormat;
                if (name === 'psdi.app.configure.ConfigureServiceRemote') return { CONFIGDB_NONE: 0, CONFIGDB_STRUCT: 3 };
                return function () {};
            }
        };

        const callAdmin = (method, subpath, body = '') => {
            const { responseBody } = runLibraryBundle({
                Java,
                httpMethod: method,
                requestBody: body,
                request: {
                    getHttpServletRequest: () => ({
                        getRequestURI: () => '/maximo/oslc/script/naviam.autoscript.library' + subpath,
                        getContextPath: () => '/maximo'
                    }),
                    getQueryParam: () => null
                },
                service: { scriptName: 'NAVIAM.AUTOSCRIPT.LIBRARY', log_error: () => {} },
                userInfo: { getUserName: () => 'ADMIN_NO_CONFIGUR' }
            });
            return JSON.parse(responseBody);
        };

        assert.strictEqual(callAdmin('GET', '/admin').status, 'success');

        for (const [subpath, body, option] of [
            ['/admin/mode', '{"enabled":true}', 'ADMINMODE'],
            ['/admin/esig', '{"ADMINMODE":false}', 'ADMINMODE'],
            ['/admin/dbconfig/apply', '', 'CONFIGURE']
        ]) {
            const res = callAdmin('POST', subpath, body);
            assert.strictEqual(res.status, 'error', subpath);
            assert.strictEqual(res.reason, 'no_permission', subpath);
            assert.match(res.message, new RegExp(option), subpath);
        }
    });

    it('POST /config returns JSON error when SSE stream fails to open and formats multi-line errors when SSE is open', () => {
        const groupUserSet = { setWhere: () => {}, isEmpty: () => false, cleanup: () => {}, close: () => {} };
        function SqlFormat() {
            this.setObject = () => {};
            this.format = () => '';
        }
        const MXServer = {
            getMXServer: () => ({
                getSystemUserInfo: () => ({ getUserName: () => 'MAXADMIN' }),
                getMboSet: () => groupUserSet,
                lookup: (name) => {
                    if (name === 'SECURITY') return { getProfile: () => ({ hasAppOption: () => true }) };
                    if (name === 'MAXVARS') return { getString: () => 'MAXADMIN' };
                    return null;
                }
            })
        };

        const unopenedRes = runLibraryBundle({
            Java: {
                type: (name) => {
                    if (name === 'psdi.server.MXServer') return MXServer;
                    if (name === 'psdi.mbo.SqlFormat') return SqlFormat;
                    return function () {};
                }
            },
            httpMethod: 'POST',
            requestBody: '{"messages":[{"prefix":"X"}]}',
            request: {
                getHttpServletRequest: () => ({
                    getRequestURI: () => '/maximo/oslc/script/naviam.autoscript.library/config',
                    getContextPath: () => '/maximo'
                }),
                getHttpServletResponse: () => null,
                getQueryParam: () => null
            },
            service: { scriptName: 'NAVIAM.AUTOSCRIPT.LIBRARY', log_error: () => {} },
            userInfo: { getUserName: () => 'WILSON' }
        });
        assert.ok(unopenedRes.responseBody, 'responseBody must not be swallowed when SSE fails to open');
        assert.strictEqual(JSON.parse(unopenedRes.responseBody).status, 'error');

        const writtenChunks = [];
        const openedRes = runLibraryBundle({
            Java: {
                type: (name) => {
                    if (name === 'psdi.server.MXServer') return MXServer;
                    if (name === 'psdi.mbo.SqlFormat') return SqlFormat;
                    if (name === 'java.lang.String') {
                        return function (s) {
                            this.getBytes = () => s;
                        };
                    }
                    if (name === 'java.lang.Thread') {
                        return { sleep: () => {} };
                    }
                    if (name === 'java.lang.System') {
                        return { currentTimeMillis: () => 1 };
                    }
                    return function () {};
                }
            },
            httpMethod: 'POST',
            requestBody: '{"messages":[{"prefix":"X"}]}',
            request: {
                getHttpServletRequest: () => ({
                    getRequestURI: () => '/maximo/oslc/script/naviam.autoscript.library/config',
                    getContextPath: () => '/maximo'
                }),
                getHttpServletResponse: () => ({
                    setStatus: () => {},
                    setBufferSize: () => {},
                    setContentType: () => {},
                    setCharacterEncoding: () => {},
                    addHeader: () => {},
                    setHeader: () => {},
                    flushBuffer: () => {},
                    getOutputStream: () => ({
                        write: (bytes) => writtenChunks.push(String(bytes)),
                        flush: () => {}
                    })
                }),
                getQueryParam: () => null
            },
            service: { scriptName: 'NAVIAM.AUTOSCRIPT.LIBRARY', log_error: () => {} },
            userInfo: { getUserName: () => 'WILSON' }
        });
        assert.strictEqual(openedRes.responseBody, undefined);
        const combinedSse = writtenChunks.join('');
        assert.match(combinedSse, /event: error\ndata: /);
    });

    it('keeps http/index.ts free of circular imports back to src/index.ts', () => {
        const httpEntrySource = fs.readFileSync(
            path.join(REPO_ROOT, 'resources', 'library', 'src', 'http', 'index.ts'),
            'utf8'
        );
        assert.doesNotMatch(httpEntrySource, /from\s+['"]\.\.\/index['"]|from\s+['"]\.\.['"]/);
    });
});
