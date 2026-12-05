/* eslint-disable no-undef */
/*
 * End-to-end lifecycle test for BIRT report deployment and extraction through the client modules
 * (deployReport + extractReports, writeMetaData and writeResources) against a live Maximo server.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseStringPromise } from 'xml2js';

import MaximoConfig from '../../../src/core/maximo/maximo-config.js';
import MaximoClient from '../../../src/core/maximo/maximo-client.js';
import { deployReport } from '../../../src/core/deploy/deploy-report.js';
import { extractReports } from '../../../src/core/extract/extract-reports.js';
import { assertEquals, assertNotNull } from '../harness.js';

const REPORT_APP = 'ACTION';
const REPORT_BASE = 'nvtest_report_lifecycle';
const REPORT_NAME = REPORT_BASE + '.rptdesign';
const RESOURCES_DIR = path.resolve(import.meta.dirname, '..', '..', '..', 'resources');

const DESIGN_XML = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<report xmlns="http://www.eclipse.org/birt/2005/design" version="3.2.23" id="1">',
    '  <parameters>',
    '    <scalar-parameter name="siteid" id="10">',
    '      <property name="dataType">string</property>',
    '    </scalar-parameter>',
    '    <scalar-parameter name="actionid" id="11">',
    '      <property name="dataType">string</property>',
    '    </scalar-parameter>',
    '  </parameters>',
    '</report>'
].join('\n');

const DESIGN_NO_PARAMS_XML = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<report xmlns="http://www.eclipse.org/birt/2005/design" version="3.2.23" id="1">',
    '</report>'
].join('\n');

function buildReportsXml({ description, displayOrder, paramColumns, withParameters }) {
    const optionalInts = [
        displayOrder ? `    <attribute name="displayorder">${displayOrder}</attribute>` : null,
        paramColumns ? `    <attribute name="paramcolumns">${paramColumns}</attribute>` : null,
        !withParameters ? '    <attribute name="recordlimit">25</attribute>' : null
    ]
        .filter(Boolean)
        .join('\n');

    const parametersXml = withParameters
        ? [
            '    <parameters>',
            '      <parameter name="siteid">',
            '        <attribute name="attributename">SITEID</attribute>',
            '        <attribute name="lookupname">site</attribute>',
            '        <attribute name="sequence">1</attribute>',
            '        <attribute name="labeloverride">Site</attribute>',
            '        <attribute name="defaultvalue">BEDFORD</attribute>',
            '        <attribute name="required">1</attribute>',
            '        <attribute name="hidden">0</attribute>',
            '        <attribute name="operator">=</attribute>',
            '        <attribute name="multilookup">1</attribute>',
            '      </parameter>',
            '      <parameter name="actionid">',
            '        <attribute name="attributename">ACTION</attribute>',
            '        <attribute name="lookupname"></attribute>',
            '        <attribute name="sequence">2</attribute>',
            '        <attribute name="labeloverride">Action</attribute>',
            '        <attribute name="defaultvalue"></attribute>',
            '        <attribute name="required">0</attribute>',
            '        <attribute name="hidden">1</attribute>',
            '        <attribute name="operator">=</attribute>',
            '        <attribute name="multilookup">0</attribute>',
            '      </parameter>',
            '    </parameters>'
        ].join('\n')
        : null;

    return [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<reports>',
        `  <report name="${REPORT_NAME}">`,
        `    <attribute name="filename">${REPORT_NAME}</attribute>`,
        `    <attribute name="description">${description}</attribute>`,
        `    <attribute name="dploc">${withParameters ? 'NONE' : 'ALL'}</attribute>`,
        `    <attribute name="dp">${withParameters ? '0' : '1'}</attribute>`,
        `    <attribute name="qlloc">${withParameters ? 'NONE' : 'ALL'}</attribute>`,
        `    <attribute name="ql">${withParameters ? '0' : '1'}</attribute>`,
        '    <attribute name="padloc">NONE</attribute>',
        '    <attribute name="pad">0</attribute>',
        '    <attribute name="toolbarsequence">3</attribute>',
        '    <attribute name="norequestpage">0</attribute>',
        `    <attribute name="detail">${withParameters ? '0' : '1'}</attribute>`,
        `    <attribute name="reportfolder">${REPORT_APP}</attribute>`,
        '    <attribute name="priority">2</attribute>',
        '    <attribute name="scheduleonly">0</attribute>',
        `    <attribute name="toolbarlocation">${withParameters ? 'NONE' : 'MAIN'}</attribute>`,
        '    <attribute name="usewherewithparam">1</attribute>',
        optionalInts,
        parametersXml,
        '  </report>',
        '</reports>'
    ]
        .filter(Boolean)
        .join('\n');
}

function createSilentUi() {
    return {
        withProgress: (_options, task) => task({ report() {} }, { isCancellationRequested: false, onCancellationRequested() {} }),
        error: async (message) => {
            throw new Error(message);
        },
        info: async () => {},
        choose: async (_decision, _message, { actions }) => actions[0],
        pause: async () => {}
    };
}

async function deleteTestReport(testClient) {
    const source = [
        'var scriptConfig = {',
        '    "autoscript": "NVTEST.REPORT.CLEANUP",',
        '    "description": "Report lifecycle test cleanup",',
        '    "status": "Active"',
        '};',
        'var MXServer = Java.type("psdi.server.MXServer");',
        'var set = MXServer.getMXServer().getMboSet("REPORT", MXServer.getMXServer().getSystemUserInfo());',
        'try {',
        `    set.setWhere("reportname = '${REPORT_NAME}' and appname = '${REPORT_APP}'");`,
        '    set.deleteAll();',
        '    set.save();',
        '} finally {',
        '    set.close();',
        '}'
    ].join('\n');

    const response = await testClient.runDeployScript(source, false);
    if (!response || response.status !== 'success') {
        throw new Error('Cleaning up test report failed: ' + JSON.stringify(response));
    }
}

async function parseReportEntry(reportsXmlPath) {
    const parsed = await parseStringPromise(fs.readFileSync(reportsXmlPath, 'utf8'));
    const entry = parsed.reports.report.find((item) => item.$.name === REPORT_NAME);
    assertNotNull(entry, 'Expected report entry in ' + reportsXmlPath);
    const attrs = Object.fromEntries(entry.attribute.map((attr) => [attr.$.name, attr._ ?? '']));
    const params = Object.fromEntries(
        ((entry.parameters && entry.parameters[0] && entry.parameters[0].parameter) || []).map((param) => [
            param.$.name,
            {
                raw: param.attribute,
                map: Object.fromEntries(param.attribute.map((attr) => [attr.$.name, attr._ ?? '']))
            }
        ])
    );
    return { entry, attrs, params };
}

export default {
    name: 'reports',
    run: async (testClient) => {
        await deleteTestReport(testClient);

        const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mdt-report-it-'));
        const maximoClient = new MaximoClient(
            new MaximoConfig({
                host: testClient.environment.host,
                port: testClient.environment.port,
                useSSL: testClient.environment.useSSL,
                context: testClient.environment.context,
                apiKey: testClient.environment.apiKey,
                connectTimeout: 30000,
                resourcesDir: RESOURCES_DIR
            })
        );
        const ui = createSilentUi();

        try {
            await maximoClient.connect();

            // Verify metadata-only REPORT rows without REPORTDESIGN are excluded from listing and rejected cleanly on extract.
            const unimportedId = await (async () => {
                const source = [
                    'var scriptConfig = {',
                    '    "autoscript": "NVTEST.REPORT.CLEANUP",',
                    '    "description": "Report unimported seed",',
                    '    "status": "Active"',
                    '};',
                    'var MXServer = Java.type("psdi.server.MXServer");',
                    'var set = MXServer.getMXServer().getMboSet("REPORT", MXServer.getMXServer().getSystemUserInfo());',
                    'var id = 0;',
                    'try {',
                    '    var r = set.add();',
                    `    r.setValue("REPORTNAME", "${REPORT_NAME}", 11);`,
                    `    r.setValue("APPNAME", "${REPORT_APP}", 11);`,
                    `    r.setValue("REPORTFOLDER", "${REPORT_APP}", 11);`,
                    '    r.setValue("RUNTYPE", "BIRT", 11);',
                    '    r.setValue("DESCRIPTION", "NVTEST Unimported Report", 11);',
                    '    set.save();',
                    '    id = Number(r.getUniqueIDValue());',
                    '} finally {',
                    '    set.close();',
                    '}',
                    'throw new Error("SEED_ID[" + id + "]");'
                ].join('\n');
                const res = await testClient.runDeployScript(source, false);
                const match = /SEED_ID\[(\d+)\]/.exec((res && res.message) || '');
                if (!match) {
                    throw new Error('Seeding unimported report failed: ' + JSON.stringify(res));
                }
                return Number(match[1]);
            })();
            const listedUnimported = (await maximoClient.getReportNames()).find(
                (r) => r.reportName === REPORT_NAME && r.app === REPORT_APP
            );
            assertEquals(listedUnimported, undefined, 'Unimported report must not be returned by getReportNames');
            const directUnimported = await testClient.client.request({
                url: 'script/naviam.autoscript.library/reports/' + unimportedId,
                method: 'GET',
                validateStatus: () => true
            });
            assertEquals(directUnimported.data && directUnimported.data.status, 'error', 'Extracting unimported report must fail cleanly');
            assertEquals(directUnimported.data && directUnimported.data.reason, 'report_design_not_found', 'Expected report_design_not_found');
            await deleteTestReport(testClient);

            const srcDir = path.join(tmpRoot, 'src', REPORT_APP);
            const srcResDir = path.join(srcDir, REPORT_BASE);
            fs.mkdirSync(srcResDir, { recursive: true });
            const srcDesignPath = path.join(srcDir, REPORT_NAME);
            fs.writeFileSync(srcDesignPath, DESIGN_XML, 'utf8');
            fs.writeFileSync(
                path.join(srcDir, 'reports.xml'),
                buildReportsXml({ description: 'NVTEST Report Initial', displayOrder: '7', paramColumns: '2', withParameters: true }),
                'utf8'
            );
            const propEn = 'title=Report Lifecycle\n'.repeat(20);
            const propNl = 'title=Rapport Levenscyclus\n'.repeat(20);
            fs.writeFileSync(path.join(srcResDir, REPORT_BASE + '.properties'), propEn, 'utf8');
            fs.writeFileSync(path.join(srcResDir, REPORT_BASE + '_nl.properties'), propNl, 'utf8');

            // 1. Deploy report with resources, parameters, displayorder and paramcolumns.
            await deployReport(maximoClient, ui, srcDesignPath);

            const listed = (await maximoClient.getReportNames()).find((r) => r.reportName === REPORT_NAME && r.app === REPORT_APP);
            assertNotNull(listed, 'Deployed report not listed by getReportNames');

            // 2. Extract into a fresh directory and verify reports.xml, design and unpacked resources.
            const extractDir1 = path.join(tmpRoot, 'extract1');
            fs.mkdirSync(extractDir1, { recursive: true });
            const extractRes1 = await extractReports(maximoClient, ui, [listed], extractDir1);
            assertEquals(extractRes1.extracted, 1, 'Expected 1 extracted report');
            assertEquals(extractRes1.failures.length, 0, 'Expected 0 extraction failures');

            const extractedAppDir1 = path.join(extractDir1, REPORT_APP);
            assertEquals(
                fs.readFileSync(path.join(extractedAppDir1, REPORT_BASE, REPORT_BASE + '.properties'), 'utf8'),
                propEn,
                'Extracted EN resource bundle content mismatch'
            );
            assertEquals(
                fs.readFileSync(path.join(extractedAppDir1, REPORT_BASE, REPORT_BASE + '_nl.properties'), 'utf8'),
                propNl,
                'Extracted NL resource bundle content mismatch'
            );

            const parsed1 = await parseReportEntry(path.join(extractedAppDir1, 'reports.xml'));
            assertEquals(parsed1.attrs.description, 'NVTEST Report Initial', 'Extracted description');
            assertEquals(parsed1.attrs.displayorder, '7', 'Extracted displayorder');
            assertEquals(parsed1.attrs.displayOrder, undefined, 'CamelCase displayOrder must not be emitted');
            assertEquals(parsed1.attrs.paramcolumns, '2', 'Extracted paramcolumns');
            assertEquals(parsed1.attrs.ql, '0', 'Extracted ql flag');
            assertEquals(parsed1.attrs.dp, '0', 'Extracted dp flag');
            assertEquals(parsed1.attrs.detail, '0', 'Extracted detail flag');
            assertEquals(parsed1.attrs.recordlimit, undefined, 'Unset recordlimit must be omitted');
            assertEquals(parsed1.attrs.priority, '2', 'Extracted priority');
            assertEquals(parsed1.attrs.toolbarsequence, '3', 'Extracted toolbarsequence');

            assertNotNull(parsed1.params.siteid, 'Extracted siteid parameter');
            assertEquals(parsed1.params.siteid.map.lookupname, 'site', 'siteid lookupname');
            assertEquals(parsed1.params.siteid.map.lookup, undefined, 'Unused lookup attribute must not be emitted');
            assertEquals(parsed1.params.siteid.map.multilookup, '1', 'siteid multilookup');
            assertEquals(parsed1.params.siteid.map.required, '1', 'siteid required');
            assertEquals(parsed1.params.siteid.map.hidden, '0', 'siteid hidden');
            assertEquals(
                parsed1.params.siteid.raw.filter((a) => a.$.name === 'hidden').length,
                1,
                'Each parameter must emit exactly one hidden attribute'
            );
            assertNotNull(parsed1.params.actionid, 'Extracted actionid parameter');
            assertEquals(parsed1.params.actionid.map.hidden, '1', 'actionid hidden');
            assertEquals(parsed1.params.actionid.map.sequence, '2', 'actionid sequence');

            // 3. Modify the extracted reports.xml and redeploy from the extracted folder to verify lossless round-trip.
            const updatedXml = fs
                .readFileSync(path.join(extractedAppDir1, 'reports.xml'), 'utf8')
                .replace('NVTEST Report Initial', 'NVTEST Report Roundtrip');
            fs.writeFileSync(path.join(extractedAppDir1, 'reports.xml'), updatedXml, 'utf8');
            await deployReport(maximoClient, ui, path.join(extractedAppDir1, REPORT_NAME));

            const extractDir2 = path.join(tmpRoot, 'extract2');
            fs.mkdirSync(extractDir2, { recursive: true });
            await extractReports(maximoClient, ui, [listed], extractDir2);
            const parsed2 = await parseReportEntry(path.join(extractDir2, REPORT_APP, 'reports.xml'));
            assertEquals(parsed2.attrs.description, 'NVTEST Report Roundtrip', 'Round-trip updated description');
            assertEquals(parsed2.attrs.displayorder, '7', 'Round-trip preserved displayorder');
            assertEquals(parsed2.attrs.paramcolumns, '2', 'Round-trip preserved paramcolumns');
            assertEquals(parsed2.params.siteid.map.multilookup, '1', 'Round-trip preserved siteid multilookup');
            assertEquals(parsed2.params.actionid.map.hidden, '1', 'Round-trip preserved actionid hidden');

            // 4. Deploy parameterless Browser View / Direct Print report without displayorder or paramcolumns,
            //    verify nullable integers are omitted, and verify ql/dp = 1 survive round-trip redeploy.
            const noOptionalDir = path.join(tmpRoot, 'src-nulls', REPORT_APP);
            fs.mkdirSync(noOptionalDir, { recursive: true });
            const noOptionalDesignPath = path.join(noOptionalDir, REPORT_NAME);
            fs.writeFileSync(noOptionalDesignPath, DESIGN_NO_PARAMS_XML, 'utf8');
            fs.writeFileSync(
                path.join(noOptionalDir, 'reports.xml'),
                buildReportsXml({ description: 'NVTEST Report Null Ints', displayOrder: null, paramColumns: null, withParameters: false }),
                'utf8'
            );
            // Delete first so Maximo creates a fresh REPORT row with NULL DISPLAYORDER and PARAMCOLUMNS.
            await deleteTestReport(testClient);
            await deployReport(maximoClient, ui, noOptionalDesignPath);

            const listedFresh = (await maximoClient.getReportNames()).find((r) => r.reportName === REPORT_NAME && r.app === REPORT_APP);
            assertNotNull(listedFresh, 'Freshly deployed report not listed');
            const extractDir3 = path.join(tmpRoot, 'extract3');
            fs.mkdirSync(extractDir3, { recursive: true });
            await extractReports(maximoClient, ui, [listedFresh], extractDir3);
            const parsed3 = await parseReportEntry(path.join(extractDir3, REPORT_APP, 'reports.xml'));
            assertEquals(parsed3.attrs.displayorder, undefined, 'Unset displayorder must be omitted');
            assertEquals(parsed3.attrs.paramcolumns, undefined, 'Unset paramcolumns must be omitted');
            assertEquals(parsed3.attrs.ql, '1', 'Extracted ql=1 flag');
            assertEquals(parsed3.attrs.dp, '1', 'Extracted dp=1 flag');
            assertEquals(parsed3.attrs.recordlimit, '25', 'Extracted recordlimit');

            await deployReport(maximoClient, ui, path.join(extractDir3, REPORT_APP, REPORT_NAME));
            const extractDir4 = path.join(tmpRoot, 'extract4');
            fs.mkdirSync(extractDir4, { recursive: true });
            await extractReports(maximoClient, ui, [listedFresh], extractDir4);
            const parsed4 = await parseReportEntry(path.join(extractDir4, REPORT_APP, 'reports.xml'));
            assertEquals(parsed4.attrs.ql, '1', 'Round-trip preserved ql=1');
            assertEquals(parsed4.attrs.dp, '1', 'Round-trip preserved dp=1');
            assertEquals(parsed4.attrs.recordlimit, '25', 'Round-trip preserved recordlimit');
        } finally {
            try {
                await maximoClient.disconnect();
            } catch {
                // Ignore disconnect errors during cleanup.
            }
            fs.rmSync(tmpRoot, { recursive: true, force: true });
            await deleteTestReport(testClient);
        }

        const remaining = (await testClient.listReports()).filter((r) => r.reportName === REPORT_NAME && r.app === REPORT_APP);
        assertEquals(remaining.length, 0, 'Test report was not deleted during cleanup');
    }
};
