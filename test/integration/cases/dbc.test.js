/* eslint-disable no-undef */
/*
 * Integration test for DBC extraction across all 15 supported DBC_TYPES through MaximoClient
 * (getDBCObjectList, getDBCAttributeList, getDBCObject) and extractDbc.
 *
 * Thirteen types extract standard Maximo metadata read-only; the two tables that are empty out
 * of the box (MAXWSREGISTRY and MAXINTERACTION) are seeded before extraction and removed after.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseStringPromise } from 'xml2js';

import MaximoConfig from '../../../src/core/maximo/maximo-config.js';
import MaximoClient from '../../../src/core/maximo/maximo-client.js';
import { DBC_TYPES, extractDbc } from '../../../src/core/extract/extract-dbc.js';
import { assertEquals, assertNotNull } from '../harness.js';

const RESOURCES_DIR = path.resolve(import.meta.dirname, '..', '..', '..', 'resources');
const WS_NAME = 'NVTEST_DBC_WS';
const INT_NAME = 'NVTEST_DBC_INT';
const INT_FILE = 'nvtest_dbc_int.dbc';

const TYPE_BY_GROUP = Object.fromEntries(DBC_TYPES.map((type) => [type.group, type]));

async function seedWsAndInteraction(testClient, invokeChannelName) {
    const source = [
        'var scriptConfig = {',
        '    "autoscript": "NVTEST.DBC.SEED",',
        '    "description": "Seed WS and Interaction for DBC extraction test",',
        '    "status": "Active"',
        '};',
        'var MXServer = Java.type("psdi.server.MXServer");',
        'var MboConstants = Java.type("psdi.mbo.MboConstants");',
        'var HashMap = Java.type("java.util.HashMap");',
        'var JavaString = Java.type("java.lang.String");',
        'var OBPInfo = Java.type("com.ibm.tivoli.maximo.interaction.obp.OBPInfo");',
        'var OBPGenerator = Java.type("com.ibm.tivoli.maximo.interaction.obp.OBPGenerator");',
        'var WSIO = Java.type("com.ibm.tivoli.maximo.interaction.obp.WSIO");',
        'var server = MXServer.getMXServer();',
        'var sysUser = server.getSystemUserInfo();',
        'var wsSet = server.getMboSet("MAXWSREGISTRY", sysUser);',
        'try {',
        `    wsSet.setWhere("wsname = '${WS_NAME}'");`,
        '    wsSet.deleteAll(MboConstants.NOACCESSCHECK);',
        '    wsSet.save();',
        '    var ws = wsSet.add(MboConstants.NOACCESSCHECK);',
        `    ws.setValue("WSNAME", "${WS_NAME}", MboConstants.NOACCESSCHECK | MboConstants.NOVALIDATION);`,
        '    ws.setValue("SOURCENAME", "MXINTOBJECT", MboConstants.NOACCESSCHECK | MboConstants.NOVALIDATION);',
        '    ws.setValue("SOURCE", "Object Structure Service", MboConstants.NOACCESSCHECK | MboConstants.NOVALIDATION);',
        '    ws.setValue("SERVICENAME", "MXINTOBJECT", MboConstants.NOACCESSCHECK | MboConstants.NOVALIDATION);',
        '    ws.setValue("ISDEPLOYED", false, MboConstants.NOACCESSCHECK | MboConstants.NOVALIDATION);',
        '    ws.setValue("ISSYNCHRONOUS", true, MboConstants.NOACCESSCHECK | MboConstants.NOVALIDATION);',
        '    ws.setValue("USERDEFINED", true, MboConstants.NOACCESSCHECK | MboConstants.NOVALIDATION);',
        '    wsSet.save();',
        '} finally {',
        '    wsSet.close();',
        '}',
        'var reqWsio = new WSIO();',
        'reqWsio.setName("MAXINTOBJECT");',
        'var obp = new OBPInfo("NVTESTDoc", "NVTESTService", "NVTESTPort", "process", reqWsio, reqWsio, new HashMap());',
        'var obpXml = new JavaString(OBPGenerator.toBytes(obp), "UTF-8");',
        'var intSet = server.getMboSet("MAXINTERACTION", sysUser);',
        'try {',
        `    intSet.setWhere("interaction = '${INT_NAME}'");`,
        '    intSet.deleteAll(MboConstants.NOACCESSCHECK);',
        '    intSet.save();',
        '    var inter = intSet.add(MboConstants.NOACCESSCHECK);',
        '    var silentMode = server.getMaximoDD().getTranslator().toExternalDefaultValue("INTMODE", "SILENT", inter);',
        `    inter.setValue("INTERACTION", "${INT_NAME}", MboConstants.NOACCESSCHECK | MboConstants.NOVALIDATION);`,
        `    inter.setValue("CHANNELNAME", "${invokeChannelName}", MboConstants.NOACCESSCHECK | MboConstants.NOVALIDATION);`,
        '    inter.setValue("INTMAINOBJECT", "ASSET", MboConstants.NOACCESSCHECK | MboConstants.NOVALIDATION);',
        '    inter.setValue("APPNAME", "ASSET", MboConstants.NOACCESSCHECK | MboConstants.NOVALIDATION);',
        '    inter.setValue("MAPOPTION", "READ", MboConstants.NOACCESSCHECK | MboConstants.NOVALIDATION);',
        '    inter.setValue("INTMODE", silentMode, MboConstants.NOACCESSCHECK | MboConstants.NOVALIDATION);',
        '    inter.setValue("COMMITRESPONSE", false, MboConstants.NOACCESSCHECK | MboConstants.NOVALIDATION);',
        '    inter.setValue("SHOWSINGLERESPONSE", false, MboConstants.NOACCESSCHECK | MboConstants.NOVALIDATION);',
        '    inter.setValue("ACTIVE", true, MboConstants.NOACCESSCHECK | MboConstants.NOVALIDATION);',
        '    inter.setValue("OBP", obpXml, MboConstants.NOACCESSCHECK | MboConstants.NOVALIDATION);',
        '    intSet.save();',
        '} finally {',
        '    intSet.close();',
        '}',
        'server.reloadMaximoCache("INTERACTION", true);'
    ].join('\n');

    const response = await testClient.runDeployScript(source, false);
    if (!response || response.status !== 'success') {
        throw new Error('Seeding DBC test fixtures failed: ' + JSON.stringify(response));
    }
}

async function cleanupWsAndInteraction(testClient) {
    const source = [
        'var scriptConfig = {',
        '    "autoscript": "NVTEST.DBC.CLEANUP",',
        '    "description": "Clean up WS and Interaction for DBC extraction test",',
        '    "status": "Active"',
        '};',
        'var MXServer = Java.type("psdi.server.MXServer");',
        'var MboConstants = Java.type("psdi.mbo.MboConstants");',
        'var MicUtil = Java.type("psdi.iface.mic.MicUtil");',
        'var File = Java.type("java.io.File");',
        'var server = MXServer.getMXServer();',
        'var sysUser = server.getSystemUserInfo();',
        'var wsSet = server.getMboSet("MAXWSREGISTRY", sysUser);',
        'try {',
        `    wsSet.setWhere("wsname = '${WS_NAME}'");`,
        '    wsSet.deleteAll(MboConstants.NOACCESSCHECK);',
        '    wsSet.save();',
        '} finally {',
        '    wsSet.close();',
        '}',
        'var intSet = server.getMboSet("MAXINTERACTION", sysUser);',
        'try {',
        `    intSet.setWhere("interaction = '${INT_NAME}'");`,
        '    intSet.deleteAll(MboConstants.NOACCESSCHECK);',
        '    intSet.save();',
        '} finally {',
        '    intSet.close();',
        '}',
        'server.reloadMaximoCache("INTERACTION", true);',
        'var intDir = new File(MicUtil.getMeaGlobalDir(false) + File.separator + "interaction");',
        'if (intDir.isDirectory()) {',
        '    var files = intDir.listFiles();',
        '    for (var i = 0; files && i < files.length; i++) {',
        '        if (files[i].getName().indexOf("nvtest_dbc_int") === 0) {',
        '            files[i].delete();',
        '        }',
        '    }',
        '}'
    ].join('\n');

    const response = await testClient.runDeployScript(source, false);
    if (!response || response.status !== 'success') {
        throw new Error('Cleaning up DBC test fixtures failed: ' + JSON.stringify(response));
    }
}

function findListed(list, group, label) {
    assert.ok(Array.isArray(list) && list.length > 0, `Expected non-empty DBC list for "${group}"`);
    const match = label ? list.find((item) => item.label.toUpperCase() === label.toUpperCase()) : list[0];
    assertNotNull(match, `Expected "${label || '<first>'}" in DBC list for "${group}"`);
    return match;
}

async function runExtract(client, extractDir, group, objects, fileName, where = null) {
    const type = TYPE_BY_GROUP[group];
    const filePath = await extractDbc(
        client,
        { group, objects, fileName, where, label: type.label, plural: type.plural },
        extractDir
    );
    const xml = fs.readFileSync(filePath, 'utf8');
    const parsed = await parseStringPromise(xml);
    return { xml, parsed };
}

export default {
    name: 'dbc',
    run: async (testClient) => {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdt-dbc-it-'));
        const maximoClient = new MaximoClient(
            new MaximoConfig({
                host: testClient.environment.host,
                port: testClient.environment.port,
                useSSL: testClient.environment.useSSL,
                context: testClient.environment.context,
                apiKey: testClient.environment.apiKey,
                resourcesDir: RESOURCES_DIR
            })
        );
        const exercised = new Set();

        try {
            await maximoClient.connect();

            // 1. Object DBC (#173303): exercises SQLConverterUtil.buildDefaineTableDBC, indexes and relationships.
            testClient.log('extracting object (ASSET)');
            const objectTarget = findListed(await maximoClient.getDBCObjectList('object'), 'object', 'ASSET');
            const objectRes = await runExtract(maximoClient, tmpDir, 'object', [objectTarget], 'object.dbc');
            const objectStmts = objectRes.parsed.script.statements[0];
            assertEquals(objectStmts.define_table[0].$.object, 'ASSET', 'object define_table name');
            assert.ok(Array.isArray(objectStmts.specify_index) && objectStmts.specify_index.length > 0, 'object specify_index present');
            assert.ok(
                Array.isArray(objectStmts.create_relationship) && objectStmts.create_relationship.length > 0,
                'object create_relationship present'
            );
            const relCfg = await testClient.extractObjectCfg('MAXRELATIONSHIP');
            const serverHasIsDefault = Boolean(
                relCfg &&
                Array.isArray(relCfg.maxattributecfg) &&
                relCfg.maxattributecfg.some((attr) => attr.attributename === 'ISDEFAULT')
            );
            const emittedIsDefault = objectStmts.create_relationship.some((rel) => rel.$.isdefault === 'true');
            assertEquals(emittedIsDefault, serverHasIsDefault, 'isdefault relationship attribute matches Manage schema');
            exercised.add('object');

            // 2. Attribute DBC.
            testClient.log('extracting attribute (ASSET.ASSETNUM)');
            const attrTarget = findListed(await maximoClient.getDBCAttributeList('ASSET'), 'attribute', 'ASSETNUM');
            const attrRes = await runExtract(maximoClient, tmpDir, 'attribute', [attrTarget], 'attribute.dbc');
            const modAttr = attrRes.parsed.script.statements[0].modify_attribute[0].$;
            assertEquals(modAttr.object, 'ASSET', 'modify_attribute object');
            assertEquals(modAttr.attribute, 'ASSETNUM', 'modify_attribute attribute');
            exercised.add('attribute');

            // 3. Property DBC.
            testClient.log('extracting prop (mxe.hostname)');
            const propTarget = findListed(await maximoClient.getDBCObjectList('prop'), 'prop', 'mxe.hostname');
            const propRes = await runExtract(maximoClient, tmpDir, 'prop', [propTarget], 'prop.dbc');
            assertEquals(propRes.parsed.script.statements[0].add_property[0].$.name, 'mxe.hostname', 'add_property name');
            exercised.add('prop');

            // 4. Message DBC (.msg format).
            testClient.log('extracting msg');
            const msgTarget = findListed(await maximoClient.getDBCObjectList('msg'), 'msg');
            const msgRes = await runExtract(maximoClient, tmpDir, 'msg', [msgTarget], 'messages.msg');
            assert.ok(Array.isArray(msgRes.parsed.messages.Message) && msgRes.parsed.messages.Message.length === 1, 'Expected 1 Message element');
            exercised.add('msg');

            // 5. Table Data and Records by Object Structure (require where clauses).
            testClient.log('extracting table (LANGUAGE)');
            const tableTarget = findListed(await maximoClient.getDBCObjectList('table'), 'table', 'LANGUAGE');
            const tableRes = await runExtract(
                maximoClient,
                tmpDir,
                'table',
                [tableTarget],
                'table.dbc',
                "maxlangcode = 'EN'"
            );
            assertEquals(tableRes.parsed.script.statements[0].insert[0].$.table, 'LANGUAGE', 'table insert target');
            assert.ok(tableRes.xml.includes('English'), 'table extract contains filtered record');
            exercised.add('table');

            testClient.log('extracting byos (MXINTOBJECT)');
            const byosTarget = findListed(await maximoClient.getDBCObjectList('byos'), 'byos', 'MXINTOBJECT');
            const byosRes = await runExtract(
                maximoClient,
                tmpDir,
                'byos',
                [byosTarget],
                'byos.dbc',
                "intobjectname = 'MXINTOBJECT'"
            );
            assertNotNull(byosRes.parsed.script.statements[0].insert, 'byos insert present');
            assert.ok(byosRes.xml.includes('MXINTOBJECT'), 'byos extract contains filtered record');
            exercised.add('byos');

            // 6. Standard SQLConverter configuration types present out of the box.
            const standardTargets = [
                ['os', 'MXINTOBJECT'],
                ['script', 'NAVIAM.AUTOSCRIPT.DBC'],
                ['ep', null],
                ['ex', null],
                ['pc', null],
                ['es', null],
                ['ic', null]
            ];
            let firstInvokeChannel = null;
            for (const [group, preferredName] of standardTargets) {
                testClient.log(`extracting ${group}`);
                const target = findListed(await maximoClient.getDBCObjectList(group), group, preferredName);
                if (group === 'ic') {
                    firstInvokeChannel = target.label;
                }
                const res = await runExtract(maximoClient, tmpDir, group, [target], `${group}.dbc`);
                assertNotNull(res.parsed.script, `Expected <script> root for ${group}`);
                assert.ok(res.xml.toUpperCase().includes(target.label.toUpperCase()), `Expected ${target.label} in ${group}.dbc`);
                exercised.add(group);
            }

            // 7. Seeded SQLConverter types that are empty out of the box (ws, int).
            testClient.log('seeding and extracting ws and int');
            await seedWsAndInteraction(testClient, firstInvokeChannel);

            const wsTarget = findListed(await maximoClient.getDBCObjectList('ws'), 'ws', WS_NAME);
            const wsRes = await runExtract(maximoClient, tmpDir, 'ws', [wsTarget], 'ws.dbc');
            assertNotNull(wsRes.parsed.script, 'Expected <script> root for ws');
            assert.ok(wsRes.xml.includes(WS_NAME), 'Expected seeded WS in ws.dbc');
            exercised.add('ws');

            const intTarget = findListed(await maximoClient.getDBCObjectList('int'), 'int', INT_NAME);
            const intRes = await runExtract(maximoClient, tmpDir, 'int', [intTarget], INT_FILE);
            assertNotNull(intRes.parsed.script, 'Expected <script> root for int');
            assert.ok(intRes.xml.includes(INT_NAME), 'Expected seeded Interaction in int.dbc');
            exercised.add('int');

            assertEquals(exercised.size, DBC_TYPES.length, 'Every DBC_TYPES entry must be exercised');
        } finally {
            await maximoClient.disconnect().catch(() => {});
            await cleanupWsAndInteraction(testClient).catch(() => {});
            fs.rmSync(tmpDir, { recursive: true, force: true });
        }

        const remainingWs = await testClient.client.get('script/naviam.autoscript.dbc', { params: { source: 'ws', action: 'list' } });
        assert.ok(
            !remainingWs.data.data.some((item) => item.label === WS_NAME),
            `Seeded web service ${WS_NAME} must be deleted after test`
        );
        const remainingInt = await testClient.client.get('script/naviam.autoscript.dbc', { params: { source: 'int', action: 'list' } });
        assert.ok(
            !remainingInt.data.data.some((item) => item.label === INT_NAME),
            `Seeded interaction ${INT_NAME} must be deleted after test`
        );
    }
};
