import { describe, it } from 'node:test';
import assert from 'node:assert';

import { loadLibrary } from '../harness.js';

describe('BIRT reports in NAVIAM.AUTOSCRIPT.LIBRARY', () => {
    it('lazy-initializes MXReportEngine, filters post-import REPORT by reportname and appname, and closes MboSets in finally', () => {
        let engineStarts = 0;
        const queries = [];
        const closed = [];
        const deletedParams = [];
        let savedPresentation = null;

        function MboSetBase(name) {
            this._name = name;
            this.cleanup = () => {};
            this.close = () => {
                closed.push(name);
            };
        }

        const paramRows = [
            { name: 'siteid', delete: () => deletedParams.push('siteid') },
            { name: 'auto_added', delete: () => deletedParams.push('auto_added') }
        ];
        let paramIdx = -1;
        const reportLookupSet = {
            moveFirst: () => {
                paramIdx = 0;
                return { getString: () => paramRows[0].name, delete: paramRows[0].delete };
            },
            moveNext: () => {
                paramIdx += 1;
                const row = paramRows[paramIdx];
                return row ? { getString: () => row.name, delete: row.delete } : null;
            }
        };

        const reportMbo = {
            generateXML: () => '<presentation id="replibrary"/>',
            getMboSet: (rel) => (rel === 'REPORT_LOOKUP' ? reportLookupSet : null),
            getBaseReportXML: () => '<base/>'
        };

        let reportSaved = false;
        const postImportReportSet = Object.assign(new MboSetBase('REPORT_POST'), {
            setWhere: (w) => queries.push(['REPORT_POST', w]),
            moveFirst: () => reportMbo,
            save: () => {
                reportSaved = true;
            }
        });

        const existsReportSet = Object.assign(new MboSetBase('REPORT_EXISTS'), {
            setWhere: (w) => queries.push(['REPORT_EXISTS', w]),
            isEmpty: () => true
        });

        const presentationSet = Object.assign(new MboSetBase('MAXPRESENTATION'), {
            setWhere: (w) => queries.push(['MAXPRESENTATION', w]),
            moveFirst: () => ({
                setValue: (_f, val) => {
                    savedPresentation = val;
                }
            }),
            save: () => {}
        });

        let reportSetCall = 0;
        const MXServer = {
            getMXServer: () => ({
                getMaximoDD: () => ({}),
                lookup: (service) =>
                    service === 'BIRTREPORT'
                        ? {
                            importReport: () => {}
                        }
                        : null,
                getMboSet: (name) => {
                    if (name === 'REPORT') {
                        reportSetCall += 1;
                        return reportSetCall === 1 ? existsReportSet : postImportReportSet;
                    }
                    if (name === 'MAXPRESENTATION') return presentationSet;
                    return null;
                }
            })
        };

        function SqlFormat(expr) {
            this.expr = expr;
            this.binds = {};
            this.setObject = (idx, _obj, _attr, val) => {
                this.binds[idx] = val;
            };
            this.format = () => this.expr.replace(/:(\d+)/g, (_m, n) => "'" + this.binds[n] + "'");
        }

        function ReportImportInfo() {
            this.setAppName = () => {};
            this.setFileName = () => {};
            this.setName = () => {};
            this.setResources = () => {};
            this.setImportResourcesEnabled = () => {};
            this.setXmlReportData = () => {};
            this.setLibrary = () => {};
            this.setAttribute = () => {};
            this.setParameter = () => {};
        }

        function ReportImportParamInfo() {
            this.setAttribute = () => {};
        }

        function JavaString(s) {
            this.getBytes = () => Buffer.from(String(s), 'utf8');
        }

        const lib = loadLibrary({
            Java: {
                type: (name) => {
                    if (name === 'psdi.server.MXServer') return MXServer;
                    if (name === 'psdi.mbo.SqlFormat') return SqlFormat;
                    if (name === 'psdi.mbo.MboSet') return MboSetBase;
                    if (name === 'com.ibm.tivoli.maximo.report.birt.engine.MXReportEngine') {
                        return {
                            getReportEngine: () => {
                                engineStarts += 1;
                            }
                        };
                    }
                    if (name === 'com.ibm.tivoli.maximo.report.birt.admin.ReportImportInfo') return ReportImportInfo;
                    if (name === 'com.ibm.tivoli.maximo.report.birt.admin.ReportImportParamInfo') return ReportImportParamInfo;
                    if (name === 'java.lang.String') return JavaString;
                    if (name === 'java.util.Base64') {
                        return {
                            getDecoder: () => ({ decode: (b64) => Buffer.from(b64, 'base64') })
                        };
                    }
                    return function () {};
                }
            },
            userInfo: { getUserName: () => 'WILSON' }
        });

        assert.strictEqual(engineStarts, 0, 'MXReportEngine must not be initialized on bundle load');

        const outcome = lib.deployReport({
            reportName: 'wo_summary.rptdesign',
            appName: 'WOTRACK',
            reportFolder: 'WOTRACK',
            description: 'Work Order Summary',
            design: '<report/>',
            parameters: [{ parameterName: 'siteid', attributeName: 'SITEID', sequence: 1 }]
        });

        assert.strictEqual(outcome, 'created');
        assert.strictEqual(engineStarts, 1);
        assert.deepStrictEqual(queries, [
            ['REPORT_EXISTS', "reportname = 'wo_summary.rptdesign' and appname = 'WOTRACK'"],
            ['REPORT_POST', "reportname = 'wo_summary.rptdesign' and appname = 'WOTRACK'"],
            ['MAXPRESENTATION', "app = 'REPLIBRARY'"]
        ]);
        assert.strictEqual(savedPresentation, '<presentation id="replibrary"/>');
        assert.deepStrictEqual(deletedParams, ['auto_added']);
        assert.strictEqual(reportSaved, true);
        assert.deepStrictEqual(closed, ['REPORT_EXISTS', 'MAXPRESENTATION', 'REPORT_POST']);
    });

    it('lazy-initializes MXReportEngine before exportReport, throws report_not_found for unknown ids, and encodes resources without stdout dumps', () => {
        let printed = false;
        let engineInitialized = false;
        function MboSetBase() {
            this.cleanup = () => {};
            this.close = () => {};
        }
        const reportMbo = {
            getString: (f) => {
                if (f === 'REPORTNAME') return 'wo_summary.rptdesign';
                if (f === 'REPORTFOLDER') return 'WOTRACK';
                if (f === 'APPNAME') return 'WOTRACK';
                if (f === 'REPORT_DESIGN.DESIGN') return '<report/>';
                return '';
            },
            getInt: () => 1,
            getBoolean: () => false,
            isNull: (f) => f !== 'REPORT_DESIGN.RESOURCES' && f !== 'REPORT_DESIGN.DESIGN',
            getBytes: () => Buffer.from('zip-bytes'),
            getMboSet: () => ({
                setOrderBy: () => {},
                moveFirst: () => null,
                moveNext: () => null
            })
        };
        const reportSet = Object.assign(new MboSetBase(), {
            getMboForUniqueId: (id) => (id === 77 ? reportMbo : null)
        });
        const MXServer = {
            getMXServer: () => ({
                getMaximoDD: () => ({}),
                lookup: () => ({
                    exportReport: () => {
                        if (!engineInitialized) {
                            throw new Error('BMXAA5478E - BIRT Report Engine not initialized properly for this operation to work.');
                        }
                        return Buffer.alloc(0);
                    }
                }),
                getMboSet: () => reportSet
            })
        };
        function ZipInputStream() {
            this.getNextEntry = () => null;
            this.closeEntry = () => {};
            this.close = () => {};
        }

        const lib = loadLibrary({
            Java: {
                type: (name) => {
                    if (name === 'psdi.server.MXServer') return MXServer;
                    if (name === 'psdi.mbo.MboSet') return MboSetBase;
                    if (name === 'com.ibm.tivoli.maximo.report.birt.engine.MXReportEngine') {
                        return {
                            getReportEngine: () => {
                                engineInitialized = true;
                            }
                        };
                    }
                    if (name === 'java.io.ByteArrayInputStream') return function () {};
                    if (name === 'java.util.zip.ZipInputStream') return ZipInputStream;
                    if (name === 'java.util.Base64') {
                        return {
                            getEncoder: () => ({ encodeToString: (buf) => Buffer.from(buf).toString('base64') })
                        };
                    }
                    if (name === 'java.lang.System') {
                        return {
                            out: {
                                println: () => {
                                    printed = true;
                                }
                            }
                        };
                    }
                    return function () {};
                }
            },
            userInfo: { getUserName: () => 'WILSON' }
        });

        assert.strictEqual(engineInitialized, false, 'MXReportEngine must not be initialized on bundle load');

        assert.throws(
            () => lib.extractReport(999),
            (err) => err.reason === 'report_not_found'
        );
        assert.strictEqual(engineInitialized, false, 'MXReportEngine must not be initialized when report is missing');

        const extracted = lib.extractReport(77);
        assert.strictEqual(engineInitialized, true, 'MXReportEngine must be initialized before exportReport');
        assert.strictEqual(extracted.reportName, 'wo_summary.rptdesign');
        assert.strictEqual(extracted.design, '<report/>');
        assert.strictEqual(extracted.resources, Buffer.from('zip-bytes').toString('base64'));
        assert.strictEqual(printed, false);
    });

    it('listReports restricts BIRT reports to rows that have an imported REPORTDESIGN', () => {
        const whereClauses = [];
        let closed = false;
        const rows = [
            {
                getUniqueIDValue: () => 42,
                getString: (f) => {
                    if (f === 'REPORTNAME') return 'woprint.rptdesign';
                    if (f === 'REPORTFOLDER') return 'WOTRACK';
                    if (f === 'DESCRIPTION') return 'Work Order Details';
                    return '';
                }
            }
        ];
        let idx = -1;
        const reportSet = {
            setWhere: (w) => whereClauses.push(w),
            setOrderBy: () => {},
            moveFirst: () => {
                idx = 0;
                return rows[0];
            },
            moveNext: () => {
                idx += 1;
                return rows[idx] || null;
            },
            cleanup: () => {},
            close: () => {
                closed = true;
            }
        };

        function SqlFormat(expr) {
            this.expr = expr;
            this.binds = {};
            this.setObject = (i, _obj, _attr, val) => {
                this.binds[i] = val;
            };
            this.format = () => this.expr.replace(/:(\d+)/g, (_m, n) => "'" + this.binds[n] + "'");
        }

        const lib = loadLibrary({
            Java: {
                type: (name) => {
                    if (name === 'psdi.server.MXServer') {
                        return {
                            getMXServer: () => ({
                                getMboSet: (obj) => {
                                    assert.strictEqual(obj, 'REPORT');
                                    return reportSet;
                                }
                            })
                        };
                    }
                    if (name === 'psdi.mbo.SqlFormat') return SqlFormat;
                    return function () {};
                }
            },
            userInfo: {}
        });

        const list = lib.listReports();
        assert.deepStrictEqual(whereClauses, [
            "runtype = 'BIRT' and reportname in (select reportname from reportdesign where design is not null)"
        ]);
        assert.deepStrictEqual(list, [
            {
                reportId: 42,
                label: 'Work Order Details',
                description: 'woprint.rptdesign (WOTRACK)',
                reportName: 'woprint.rptdesign',
                app: 'WOTRACK'
            }
        ]);
        assert.strictEqual(closed, true);
    });

    it('extractReport passes APPNAME to exportReport and rejects unimported reports before starting MXReportEngine', () => {
        let engineStarts = 0;
        const exportCalls = [];

        function makeReportMbo({ reportName, reportFolder, appName, hasDesign }) {
            return {
                getString: (f) => {
                    if (f === 'REPORTNAME') return reportName;
                    if (f === 'REPORTFOLDER') return reportFolder;
                    if (f === 'APPNAME') return appName;
                    if (f === 'DESCRIPTION') return 'Details';
                    if (f === 'REPORT_DESIGN.DESIGN') return hasDesign ? '<report/>' : '';
                    return '';
                },
                getInt: () => 1,
                getBoolean: () => false,
                isNull: (f) => (f === 'REPORT_DESIGN.DESIGN' ? !hasDesign : true),
                getMboSet: () => ({
                    setOrderBy: () => {},
                    moveFirst: () => null,
                    moveNext: () => null
                })
            };
        }

        const unimported = makeReportMbo({
            reportName: 'wotrack.rptdesign',
            reportFolder: 'WOTRACK',
            appName: 'WOTRACK',
            hasDesign: false
        });
        const activityReport = makeReportMbo({
            reportName: 'woprint.rptdesign',
            reportFolder: 'WOTRACK',
            appName: 'ACTIVITY',
            hasDesign: true
        });

        const reportSet = {
            getMboForUniqueId: (id) => {
                if (id === 88) return unimported;
                if (id === 77) return activityReport;
                return null;
            },
            cleanup: () => {},
            close: () => {}
        };

        function ZipInputStream() {
            this.getNextEntry = () => null;
            this.closeEntry = () => {};
            this.close = () => {};
        }

        const lib = loadLibrary({
            Java: {
                type: (name) => {
                    if (name === 'psdi.server.MXServer') {
                        return {
                            getMXServer: () => ({
                                getMaximoDD: () => ({}),
                                lookup: (svc) =>
                                    svc === 'BIRTREPORT'
                                        ? {
                                            exportReport: (ui, nameArg, appArg) => {
                                                exportCalls.push([ui.getUserName(), nameArg, appArg]);
                                                return Buffer.alloc(0);
                                            }
                                        }
                                        : null,
                                getMboSet: () => reportSet
                            })
                        };
                    }
                    if (name === 'com.ibm.tivoli.maximo.report.birt.engine.MXReportEngine') {
                        return {
                            getReportEngine: () => {
                                engineStarts += 1;
                            }
                        };
                    }
                    if (name === 'java.io.ByteArrayInputStream') return function () {};
                    if (name === 'java.util.zip.ZipInputStream') return ZipInputStream;
                    return function () {};
                }
            },
            userInfo: { getUserName: () => 'WILSON' }
        });

        assert.throws(
            () => lib.extractReport(88),
            (err) => err.reason === 'report_design_not_found' && /wotrack\.rptdesign/.test(err.message)
        );
        assert.strictEqual(engineStarts, 0, 'MXReportEngine must not start when REPORT_DESIGN.DESIGN is null');
        assert.deepStrictEqual(exportCalls, []);

        const extracted = lib.extractReport(77);
        assert.strictEqual(engineStarts, 1);
        assert.deepStrictEqual(exportCalls, [['WILSON', 'woprint.rptdesign', 'ACTIVITY']]);
        assert.strictEqual(extracted.appName, 'ACTIVITY');
        assert.strictEqual(extracted.reportFolder, 'WOTRACK');
    });
});
