import { currentUserInfo, toInternalSynonymValue, withMboSet } from '../core/util';
import { HttpRequest, isCreateOnly, parseJsonBody, Route, ScriptError } from '../http/router';

export interface ReportSummary {
    reportId: number;
    label: string;
    description: string;
    reportName: string;
    app: string;
}

export interface ReportParameterPayload {
    parameterName: string;
    attributeName?: string | null;
    defaultValue?: string | null;
    labelOverride?: string | null;
    sequence?: number | string | null;
    lookupName?: string | null;
    required?: boolean;
    hidden?: boolean;
    multiLookup?: boolean;
    operator?: string | null;
}

export interface ReportPayload {
    reportName: string;
    appName: string;
    description?: string | null;
    reportFolder?: string | null;
    toolbarLocation?: string | null;
    toolbarIcon?: string | null;
    toolbarSequence?: number | string | null;
    noRequestPage?: boolean;
    detail?: boolean;
    langCode?: string | null;
    useWhereWithParam?: boolean;
    recordLimit?: number | string | null;
    browserView?: boolean;
    directPrint?: boolean;
    printWithAttachments?: boolean;
    browserViewLocation?: string | null;
    directPrintLocation?: string | null;
    printWithAttachmentsLocation?: string | null;
    priority?: number | string | null;
    scheduleOnly?: boolean;
    displayOrder?: number | string | null;
    paramColumns?: number | string | null;
    design: string;
    resources?: string | null;
    parameters?: ReportParameterPayload[];
}

export interface DeployReportOptions {
    createOnly?: boolean;
}

export function reportExists(reportName: string, appName: string): boolean {
    const SqlFormat = Java.type('psdi.mbo.SqlFormat');
    return withMboSet('REPORT', function (reportSet: any): boolean {
        const sqlf = new SqlFormat('reportname = :1 and appname = :2');
        sqlf.setObject(1, 'REPORT', 'REPORTNAME', reportName);
        sqlf.setObject(2, 'REPORT', 'APPNAME', appName);
        reportSet.setWhere(sqlf.format());
        return !reportSet.isEmpty();
    });
}

export function listReports(): ReportSummary[] {
    const SqlFormat = Java.type('psdi.mbo.SqlFormat');
    return withMboSet('REPORT', function (reportSet: any): ReportSummary[] {
        const sqlf = new SqlFormat('runtype = :1 and reportname in (select reportname from reportdesign where design is not null)');
        sqlf.setObject(1, 'REPORT', 'RUNTYPE', 'BIRT');
        reportSet.setWhere(sqlf.format());
        reportSet.setOrderBy('description');

        const reports: ReportSummary[] = [];
        let report = reportSet.moveFirst();
        while (report) {
            const reportName = String(report.getString('REPORTNAME'));
            const reportFolder = String(report.getString('REPORTFOLDER'));
            reports.push({
                reportId: Number(report.getUniqueIDValue()),
                label: String(report.getString('DESCRIPTION')),
                description: reportName + ' (' + reportFolder + ')',
                reportName: reportName,
                app: reportFolder
            });
            report = reportSet.moveNext();
        }
        return reports;
    });
}

function readZipEntryDesign(zis: any, reportName: string): string | undefined {
    const ByteArrayOutputStream = Java.type('java.io.ByteArrayOutputStream');
    const JavaString = Java.type('java.lang.String');
    const ByteArray = Java.type('byte[]');

    let entry = zis.getNextEntry();
    while (entry != null) {
        if (String(entry.getName()) === reportName) {
            const baos = new ByteArrayOutputStream();
            const buffer = new ByteArray(1024);
            let count = zis.read(buffer);
            while (count !== -1) {
                baos.write(buffer, 0, count);
                count = zis.read(buffer);
            }
            const design = String(new JavaString(baos.toByteArray()));
            baos.close();
            return design;
        }
        zis.closeEntry();
        entry = zis.getNextEntry();
    }
    return undefined;
}

function readDesignFromExportZip(reportExport: any, reportName: string): string | undefined {
    if (!reportExport) {
        return undefined;
    }
    const ByteArrayInputStream = Java.type('java.io.ByteArrayInputStream');
    const ZipInputStream = Java.type('java.util.zip.ZipInputStream');

    const zis = new ZipInputStream(new ByteArrayInputStream(reportExport));
    try {
        return readZipEntryDesign(zis, reportName);
    } finally {
        zis.close();
    }
}

export function extractReport(reportId: string | number): any {
    const MXServer = Java.type('psdi.server.MXServer');
    const Base64 = Java.type('java.util.Base64');
    return withMboSet('REPORT', function (reportSet: any): any {
        const report = reportSet.getMboForUniqueId(Number(reportId));
        if (!report) {
            throw new ScriptError('report_not_found', 'Report ' + reportId + ' was not found.');
        }

        const reportName = String(report.getString('REPORTNAME'));
        const reportFolder = String(report.getString('REPORTFOLDER'));
        const appName = String(report.getString('APPNAME'));
        if (report.isNull('REPORT_DESIGN.DESIGN')) {
            throw new ScriptError('report_design_not_found', 'Report ' + reportName + ' (' + appName + ') has no imported design in Maximo.');
        }
        Java.type('com.ibm.tivoli.maximo.report.birt.engine.MXReportEngine').getReportEngine();
        const reportService = MXServer.getMXServer().lookup('BIRTREPORT');
        const reportExport = reportService.exportReport(currentUserInfo(), reportName, appName);
        const exportedDesign = readDesignFromExportZip(reportExport, reportName);

        const result: Record<string, any> = {
            reportName: reportName,
            description: String(report.getString('DESCRIPTION')),
            reportFolder: reportFolder,
            appName: appName,
            toolbarLocation: String(toInternalSynonymValue('TOOLBARLOCATIONS', String(report.getString('TOOLBARLOCATION')), report)),
            toolbarIcon: String(toInternalSynonymValue('TOOLBARICONS', String(report.getString('TOOLBARICON')), report)),
            toolbarSequence: !report.isNull('TOOLBARSEQUENCE') ? Number(report.getInt('TOOLBARSEQUENCE')) : null,
            noRequestPage: Boolean(report.getBoolean('NOREQUESTPAGE')),
            detail: Boolean(report.getBoolean('DETAIL')),
            langCode: String(report.getString('LANGCODE')),
            useWhereWithParam: Boolean(report.getBoolean('USEWHEREWITHPARAM')),
            recordLimit: !report.isNull('RECORDLIMIT') ? Number(report.getInt('RECORDLIMIT')) : null,
            browserView: Boolean(report.getBoolean('QL')),
            directPrint: Boolean(report.getBoolean('DP')),
            printWithAttachments: Boolean(report.getBoolean('PAD')),
            browserViewLocation: String(toInternalSynonymValue('TOOLBARLOCATIONS', String(report.getString('QLLOC')), report)),
            directPrintLocation: String(toInternalSynonymValue('TOOLBARLOCATIONS', String(report.getString('DPLOC')), report)),
            printWithAttachmentsLocation: String(toInternalSynonymValue('TOOLBARLOCATIONS', String(report.getString('PADLOC')), report)),
            priority: !report.isNull('PRIORITY') ? Number(report.getInt('PRIORITY')) : null,
            scheduleOnly: Boolean(report.getBoolean('SCHEDULEONLY')),
            design: exportedDesign ? exportedDesign : String(report.getString('REPORT_DESIGN.DESIGN')),
            displayOrder: String(report.getString('DISPLAYORDER')),
            paramColumns: String(report.getString('PARAMCOLUMNS'))
        };

        if (!report.isNull('REPORT_DESIGN.RESOURCES')) {
            result.resources = String(Base64.getEncoder().encodeToString(report.getBytes('REPORT_DESIGN.RESOURCES')));
        }

        const params: any[] = [];
        const reportParamSet = report.getMboSet('REPORT_LOOKUP');
        reportParamSet.setOrderBy('SEQUENCE');
        let reportParam = reportParamSet.moveFirst();
        while (reportParam) {
            params.push({
                parameterName: String(reportParam.getString('PARAMETERNAME')),
                attributeName: String(reportParam.getString('ATTRIBUTENAME')),
                lookupName: String(reportParam.getString('LOOKUPNAME')),
                sequence: Number(reportParam.getInt('SEQUENCE')),
                labelOverride: String(reportParam.getString('LABELOVERRIDE')),
                defaultValue: String(reportParam.getString('DEFAULTVALUE')),
                required: Boolean(reportParam.getBoolean('REQUIRED')),
                hidden: Boolean(reportParam.getBoolean('HIDDEN')),
                operator: String(reportParam.getString('OPERATOR')),
                multiLookup: Boolean(reportParam.getBoolean('MULTILOOKUP'))
            });
            reportParam = reportParamSet.moveNext();
        }
        result.parameters = params;

        return result;
    });
}

function importReport(report: ReportPayload): void {
    const MXServer = Java.type('psdi.server.MXServer');
    const SqlFormat = Java.type('psdi.mbo.SqlFormat');
    const ReportImportInfo = Java.type('com.ibm.tivoli.maximo.report.birt.admin.ReportImportInfo');
    const ReportImportParamInfo = Java.type('com.ibm.tivoli.maximo.report.birt.admin.ReportImportParamInfo');
    const JavaString = Java.type('java.lang.String');
    const Base64 = Java.type('java.util.Base64');

    Java.type('com.ibm.tivoli.maximo.report.birt.engine.MXReportEngine').getReportEngine();

    const reportService = MXServer.getMXServer().lookup('BIRTREPORT');
    const reportInfo = new ReportImportInfo();

    reportInfo.setAppName(report.appName);
    reportInfo.setFileName(report.reportName);
    reportInfo.setName(report.reportName);

    if (typeof report.resources !== 'undefined' && report.resources) {
        reportInfo.setResources(Base64.getDecoder().decode(report.resources));
        reportInfo.setImportResourcesEnabled(true);
    }

    reportInfo.setXmlReportData(new JavaString(report.design).getBytes());
    reportInfo.setLibrary(false);

    reportInfo.setAttribute('filename', report.reportName);
    reportInfo.setAttribute('description', report.description);
    reportInfo.setAttribute('dp', report.directPrint);
    reportInfo.setAttribute('dploc', report.directPrintLocation);
    reportInfo.setAttribute('ql', report.browserView);
    reportInfo.setAttribute('qlloc', report.browserViewLocation);
    reportInfo.setAttribute('pad', report.printWithAttachments);
    reportInfo.setAttribute('padloc', report.printWithAttachmentsLocation);
    reportInfo.setAttribute('toolbarsequence', report.toolbarSequence);
    reportInfo.setAttribute('norequestpage', report.noRequestPage);
    reportInfo.setAttribute('detail', report.detail);
    if (report.paramColumns && Number(report.paramColumns) > 0) {
        reportInfo.setAttribute('paramcolumns', report.paramColumns);
    }
    if (report.displayOrder && Number(report.displayOrder) > 0) {
        reportInfo.setAttribute('displayorder', report.displayOrder);
    }
    if (report.detail && report.recordLimit && Number(report.recordLimit) > 0) {
        reportInfo.setAttribute('recordlimit', report.recordLimit);
    }
    reportInfo.setAttribute('reportfolder', report.reportFolder);
    reportInfo.setAttribute('priority', report.priority);
    reportInfo.setAttribute('scheduleonly', report.scheduleOnly);
    reportInfo.setAttribute('toolbarlocation', report.toolbarLocation);
    if (report.toolbarIcon) {
        reportInfo.setAttribute('toolbaricon', report.toolbarIcon);
    }
    reportInfo.setAttribute('usewherewithparam', report.useWhereWithParam);

    const paramNames: string[] = [];
    if (Array.isArray(report.parameters) && report.parameters.length > 0) {
        report.parameters.forEach(function (param: ReportParameterPayload): void {
            const reportParam = new ReportImportParamInfo();
            if (param.defaultValue) {
                reportParam.setAttribute('defaultvalue', param.defaultValue);
            }
            reportParam.setAttribute('attributename', param.attributeName);
            reportParam.setAttribute('labeloverride', param.labelOverride);
            reportParam.setAttribute('sequence', param.sequence);
            reportParam.setAttribute('lookupname', param.lookupName);
            reportParam.setAttribute('required', param.required);
            reportParam.setAttribute('hidden', param.hidden);
            reportParam.setAttribute('multiLookup', param.multiLookup);
            reportParam.setAttribute('operator', param.operator);
            reportInfo.setParameter(param.parameterName, reportParam);
            paramNames.push(param.parameterName);
        });
    }

    reportService.importReport(currentUserInfo(), reportInfo, true);

    withMboSet('REPORT', function (reportSet: any): void {
        let sqlf = new SqlFormat('reportname = :1 and appname = :2');
        sqlf.setObject(1, 'REPORT', 'REPORTNAME', report.reportName);
        sqlf.setObject(2, 'REPORT', 'APPNAME', report.appName);
        reportSet.setWhere(sqlf.format());
        const reportMbo = reportSet.moveFirst();
        if (reportMbo) {
            const xml = reportMbo.generateXML(reportMbo, reportMbo.getMboSet('REPORT_LOOKUP'), reportMbo.getBaseReportXML());

            withMboSet('MAXPRESENTATION', function (presentationSet: any): void {
                sqlf = new SqlFormat('app = :1');
                sqlf.setObject(1, 'MAXPRESENTATION', 'APP', 'REPLIBRARY');
                presentationSet.setWhere(sqlf.format());
                const presentationMbo = presentationSet.moveFirst();
                if (presentationMbo) {
                    presentationMbo.setValue('PRESENTATION', xml);
                    presentationSet.save();
                }
            });

            const reportParamSet = reportMbo.getMboSet('REPORT_LOOKUP');
            let reportParam = reportParamSet.moveFirst();
            while (reportParam) {
                if (paramNames.indexOf(String(reportParam.getString('PARAMETERNAME'))) === -1) {
                    reportParam.delete();
                }
                reportParam = reportParamSet.moveNext();
            }

            reportSet.save();
        }
    });
}

export function deployReport(report: ReportPayload, opts?: DeployReportOptions): 'created' | 'updated' | 'skipped' {
    if (!report || typeof report !== 'object' || !report.reportName || !report.appName) {
        throw new ScriptError('missing_report_fields', 'A report payload requires reportName and appName.');
    }
    const existed = reportExists(String(report.reportName), String(report.appName));
    if (opts && opts.createOnly && existed) {
        return 'skipped';
    }
    importReport(report);
    return existed ? 'updated' : 'created';
}

export const reportRoutes: Route[] = [
    {
        method: 'GET',
        path: '/reports',
        handle: function () {
            return { reports: listReports() };
        }
    },
    {
        method: 'GET',
        path: '/reports/:id',
        handle: function (_req: HttpRequest, params: Record<string, string>) {
            return { report: extractReport(params.id) };
        }
    },
    {
        method: 'POST',
        path: '/reports',
        handle: function (req: HttpRequest) {
            const parsed = parseJsonBody(req, 'Deploying a report requires a JSON request body.');
            return { outcome: deployReport(parsed, { createOnly: isCreateOnly(req) }) };
        }
    }
];
