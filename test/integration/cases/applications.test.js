/* eslint-disable no-undef */
/*
 * Creates an application with signature options, a flag, conditional properties and document folders,
 * updates it so the undeclared rows are pruned, redeploys with _retain, deploys a first screen to it and
 * then one with the deprecated <metadata>, and deletes it while one of its options is granted to a
 * security group and has conditional properties.
 */
import { assertEquals } from '../harness.js';
import { loadFixture } from '../round-trip.js';

const APP = 'NVTESTAPP';
const GROUP = 'MAXADMIN';
const SCREEN =
    '<presentation id="nvtestapp" mboname="TLOAMSOFTWARE" resultstableid="results_showlist" apphelp="" version="7.1.0.0"><page id="mainrec"><clientarea id="clientarea"/></page></presentation>';
const METADATA =
    '<metadata><ctrlgroup groupname="MAXADMIN" optionname="NVRET" app="NVTESTAPP" groupseq="1"><ctrlcondition conditionnum="NVTESTAPPC3" conditionseq="1" reevaluate="1"><ctrlcondprop property="disabled" propertyvalue="true" conditionresult="1"/></ctrlcondition></ctrlgroup></metadata>';

function optionNames(application) {
    return application.signatureOptions.map((option) => option.optionName).join();
}

function option(application, name) {
    return application.signatureOptions.find((entry) => entry.optionName === name) || null;
}

function conditional(application, name) {
    return JSON.stringify(option(application, name).conditionalProperties);
}

function folders(application) {
    return application.documentFolders.map((folder) => folder.docType).join();
}

/** Runs a script inside Maximo and returns what it reported, or deletes the leftovers when cleanup is set. */
async function inMaximo(client, body) {
    const source = [
        'var MXServer = Java.type("psdi.server.MXServer");',
        'var user = MXServer.getMXServer().getSystemUserInfo();',
        'function count(object, where) { var set = MXServer.getMXServer().getMboSet(object, user); try { set.setWhere(where); return set.count(); } finally { set.close(); } }',
        'function remove(object, where) { var set = MXServer.getMXServer().getMboSet(object, user); try { set.setWhere(where); for (var m = set.moveFirst(); m; m = set.moveNext()) { m.delete(2); } set.save(2); } finally { set.close(); } }',
        'var result = (function () {',
        body,
        '})();',
        'throw new Error("RESULT[" + JSON.stringify(result) + "]");',
        'var scriptConfig = { autoscript: "TEST.APPLICATIONS.STATE", description: "Applications test: state", active: true };'
    ].join('\n');

    const response = await client.runDeployScript(source, false);
    const match = /RESULT\[(.*)\]/.exec((response && response.message) || '');
    if (!match) {
        throw new Error('The script in Maximo failed: ' + JSON.stringify(response));
    }
    return JSON.parse(match[1]);
}

const WHERE = "app = '" + APP + "'";
const GROUPS = 'ctrlgroupid in (select ctrlgroupid from ctrlgroup where ' + WHERE + ')';
/** The rows the test creates, in the order they are deleted. */
const TABLES = [
    ['CTRLCONDPROP', 'ctrlconditionid in (select ctrlconditionid from ctrlcondition where ' + GROUPS + ')'],
    ['CTRLCONDITION', GROUPS],
    ['CTRLGROUP', WHERE],
    ['APPLICATIONAUTH', WHERE],
    ['SIGOPTFLAG', WHERE],
    ['SIGOPTION', WHERE],
    ['APPDOCTYPE', WHERE],
    ['MAXLABELS', WHERE],
    ['MAXPRESENTATION', WHERE],
    ['MAXAPPS', WHERE],
    ['CONDITION', "conditionnum like 'NVTESTAPPC%'"]
];
const APP_TABLES = TABLES.slice(0, -1);

function counts(tables) {
    return 'return ' + JSON.stringify(tables) + '.map(function (t) { return t[0] + "=" + count(t[0], t[1]); }).join();';
}

function none(tables) {
    return tables.map(([object]) => object + '=0').join();
}

async function cleanup(client) {
    await inMaximo(client, JSON.stringify(TABLES) + '.forEach(function (t) { remove(t[0], t[1]); }); return true;');
}

export default {
    name: 'applications',
    run: async (client) => {
        const fixture = loadFixture('applications');
        await cleanup(client);

        try {
            const listedApps = await client.getObjectList('applications');
            for (const item of listedApps.slice(0, 5)) {
                const detail = await client.getObjectDetail('applications', item.id);
                assertEquals(detail && detail.app, item.label, 'Listed application must be extractable: ' + item.label);
            }

            await client.deployConfig(fixture.conditions);

            client.log('  step: create');
            await client.deployConfig(fixture.create);
            let app = await client.extract('applications', APP);
            assertEquals(app && app.description, 'NV Test application', 'Description after create');
            assertEquals(app.appType, 'RUN', 'appType defaults to RUN');
            assertEquals(app.mainTbName, 'TLOAMSOFTWARE', 'Main table after create');
            assertEquals(optionNames(app), 'NVGONE,NVOPT,READ', 'Signature options after create');
            assertEquals(option(app, 'NVOPT').flagName, 'WFACTION', 'Flag after create');
            assertEquals(folders(app), 'Attachments,Images', 'Document folders after create');
            assertEquals(
                conditional(app, 'NVOPT'),
                JSON.stringify([
                    {
                        groupName: GROUP,
                        groupSeq: 1,
                        conditions: [
                            {
                                conditionNum: 'NVTESTAPPC1',
                                conditionSeq: 1,
                                properties: [
                                    { conditionResult: true, property: 'inputmode', propertyValue: 'readonly' },
                                    { conditionResult: false, property: 'display', propertyValue: 'false' }
                                ]
                            },
                            {
                                conditionNum: 'NVTESTAPPC2',
                                conditionSeq: 2,
                                reevaluate: false,
                                properties: [{ conditionResult: true, property: 'label', propertyValue: 'One' }]
                            },
                            { conditionNum: 'NVTESTAPPC3', conditionSeq: 3 }
                        ]
                    }
                ]),
                'Conditional properties after create'
            );
            assertEquals(option(app, 'NVGONE').conditionalProperties.length, 1, 'Conditional properties of a second option after create');

            client.log('  step: update');
            await client.deployConfig(fixture.update);
            app = await client.extract('applications', APP);
            assertEquals(app.description, 'NV Test application updated', 'Description after update');
            assertEquals(app.orderBy, undefined, 'Omitted orderBy is cleared');
            assertEquals(optionNames(app), 'NVNEW,NVOPT,READ', 'Undeclared options pruned, READ kept');
            assertEquals(option(app, 'NVOPT').description, 'NV Test option updated', 'Option updated in place');
            assertEquals(option(app, 'NVOPT').visible, false, 'Option visibility updated');
            assertEquals(option(app, 'NVOPT').flagName, undefined, 'Undeclared flag removed');
            assertEquals(option(app, 'NVNEW').flagName + ':' + option(app, 'NVNEW').flagValue, 'LAUNCHENTRY:SWKBT_EDIT_GUID', 'Flag with a value after update');
            assertEquals(folders(app), 'Attachments', 'Undeclared folder pruned');
            const updated = JSON.stringify([
                {
                    groupName: GROUP,
                    groupSeq: 1,
                    conditions: [
                        { conditionNum: 'NVTESTAPPC2', conditionSeq: 1, properties: [{ conditionResult: true, property: 'label', propertyValue: 'Two' }] },
                        {
                            conditionNum: 'NVTESTAPPC1',
                            conditionSeq: 2,
                            properties: [{ conditionResult: true, property: 'inputmode', propertyValue: 'required' }]
                        }
                    ]
                }
            ]);
            assertEquals(conditional(app, 'NVOPT'), updated, 'Conditions reordered, updated and pruned');
            assertEquals(option(app, 'NVNEW').conditionalProperties, undefined, 'No conditional properties on an option without them');
            assertEquals(await inMaximo(client, counts([TABLES[2]])), 'CTRLGROUP=1', 'The groups of the pruned option are deleted');

            client.log('  step: retain');
            await client.deployConfig(fixture.retain);
            app = await client.extract('applications', APP);
            assertEquals(app.description, 'NV Test application retained', 'Description after retain');
            assertEquals(optionNames(app), 'NVNEW,NVOPT,NVRET,READ', 'Existing options retained, new one added');
            assertEquals(folders(app), 'Attachments', 'Existing folders retained');
            assertEquals(conditional(app, 'NVOPT'), updated, 'Conditional properties retained');

            client.log('  step: object structure application');
            let rejected = null;
            try {
                await client.deployConfig(fixture.objectStructure);
            } catch (caught) {
                rejected = caught.message;
            }
            assertEquals(/integrationObjects/.test(rejected || ''), true, 'An OS application is rejected: ' + rejected);

            client.log('  step: first screen');
            const deployed = await client.deployScreen(SCREEN);
            assertEquals(deployed && deployed.status, 'success', 'The first screen of a new application deploys: ' + JSON.stringify(deployed));
            assertEquals(/id="mainrec"/.test(await client.extractScreen(APP)), true, 'The screen is stored');

            client.log('  step: screen with the deprecated metadata');
            const withMetadata = await client.deployScreen(SCREEN.replace('<page', METADATA + '<page'));
            assertEquals(
                withMetadata && withMetadata.warnings && withMetadata.warnings.length,
                1,
                'The metadata is deprecated: ' + JSON.stringify(withMetadata)
            );
            assertEquals(/<metadata/.test(await client.extractScreen(APP)), false, 'The metadata is not extracted');
            app = await client.extract('applications', APP);
            assertEquals(
                conditional(app, 'NVRET'),
                JSON.stringify([
                    {
                        groupName: GROUP,
                        groupSeq: 1,
                        conditions: [
                            {
                                conditionNum: 'NVTESTAPPC3',
                                conditionSeq: 1,
                                properties: [{ conditionResult: true, property: 'disabled', propertyValue: 'true' }]
                            }
                        ]
                    }
                ]),
                'The metadata is still applied'
            );
            assertEquals(conditional(app, 'NVOPT'), undefined, 'The metadata replaces all the conditional properties of the application');

            client.log('  step: prune all document folders');
            await client.deployConfig({
                applications: [
                    {
                        app: APP,
                        description: app.description,
                        mainTbName: 'TLOAMSOFTWARE',
                        signatureOptions: app.signatureOptions
                    }
                ]
            });
            app = await client.extract('applications', APP);
            assertEquals('documentFolders' in app, false, 'Empty documentFolders is omitted');

            client.log('  step: delete with a granted option');
            await inMaximo(
                client,
                'var set = MXServer.getMXServer().getMboSet("APPLICATIONAUTH", user); try { var auth = set.add(); auth.setValue("GROUPNAME", "' +
                    GROUP +
                    '", 11); auth.setValue("APP", "' +
                    APP +
                    '", 11); auth.setValue("OPTIONNAME", "NVOPT", 11); set.save(); } finally { set.close(); } return true;'
            );
            await client.deployConfig(fixture.delete);
            assertEquals(await client.extract('applications', APP), null, 'Application after delete');
            assertEquals(await inMaximo(client, counts(APP_TABLES)), none(APP_TABLES), 'Rows after delete');
        } finally {
            await cleanup(client);
        }

        assertEquals(await inMaximo(client, counts(TABLES)), none(TABLES), 'Rows after cleanup');
        assertEquals(await client.findScript('TEST.APPLICATIONS.STATE'), null, 'The state script was left installed in Maximo');
    }
};
