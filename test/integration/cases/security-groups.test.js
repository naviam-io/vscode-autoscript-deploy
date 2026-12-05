/* eslint-disable no-undef */
/*
 * Security groups: the round trip, then an incremental update of the header and the child rows, a grant of a
 * signature option that does not exist, and the delete.
 */
import { assertEquals } from '../harness.js';
import { loadFixture, roundTrip } from '../round-trip.js';

const GROUP = 'NAVIAM_TEST_SG';
const FIXTURE = loadFixture('security-groups');
const DELETE = { securityGroups: [{ groupName: GROUP, _delete: true }] };
const SYNONYM_DOMAINS = { 'dataRestrictions.type': 'RESTRICTTYPE', 'dataRestrictions.restriction': 'RESTRICTLEVEL' };

/** Start center template ids differ between servers, so the test uses whichever template the server has. */
async function anyStartCenterTemplate(client) {
    const response = await client.runDeployScript(
        [
            'var scriptConfig = { autoscript: "NAVIAM.TEST.SG", description: "Security group test template", active: true };',
            "var set = Java.type('psdi.server.MXServer').getMXServer().getMboSet('SCTEMPLATE', Java.type('psdi.server.MXServer').getMXServer().getSystemUserInfo());",
            "try { throw new Error('NVTEST_SCT[' + set.moveFirst().getString('CONTENTUID') + ']'); } finally { set.close(); }"
        ].join('\n')
    );
    const match = /NVTEST_SCT\[([^\]]+)\]/.exec((response && response.message) || '');
    if (!match) {
        throw new Error('No start center template found: ' + JSON.stringify(response));
    }
    return match[1];
}

async function expectError(client, payload, pattern, describe) {
    try {
        await client.deployConfig(payload);
    } catch (error) {
        if (!pattern.test(error.message)) {
            throw new Error(describe + ': unexpected error ' + error.message);
        }
        return;
    }
    throw new Error(describe + ': the deploy did not fail');
}

export default {
    name: 'security-groups',
    run: async (client) => {
        FIXTURE.securityGroups[0].startCenterTemplate = await anyStartCenterTemplate(client);
        await roundTrip(client, {
            fixture: FIXTURE,
            payloadKey: 'securityGroups',
            objectType: 'securityGroups',
            identityProperty: 'groupName',
            compareFixture: true,
            synonymDomains: SYNONYM_DOMAINS
        });

        const synonyms = await client.synonymMap('RESTRICTLEVEL');
        try {
            await client.deployConfig(FIXTURE);
            await client.deployConfig({
                securityGroups: [
                    {
                        groupName: GROUP,
                        description: 'Updated',
                        startCenterTemplate: null,
                        applicationAuthorizations: [
                            { app: 'SECURGROUP', optionName: 'READ', _delete: true },
                            { app: 'SECURGROUP', optionName: 'INSERT' }
                        ],
                        dataRestrictions: [
                            { app: 'SECURGROUP', objectName: 'MAXGROUP', attributeName: 'DESCRIPTION', type: '!ATTR!', restriction: '!READONLY!', reevaluate: false }
                        ]
                    }
                ]
            });
            const updated = await client.extract('securityGroups', GROUP);
            const grants = updated.applicationAuthorizations.map((row) => row.app + ':' + row.optionName);
            assertEquals(updated.description, 'Updated', 'The description is updated');
            assertEquals(updated.startCenterTemplate, undefined, 'The start center template is cleared');
            assertEquals(updated.passwordDuration, 90, 'A header field the payload omits is kept');
            assertEquals(grants.includes('SECURGROUP:INSERT'), true, 'A grant is added');
            assertEquals(grants.includes('SECURGROUP:READ'), false, 'A grant is removed');
            assertEquals(grants.includes('MXAPIASSET:READ') && grants.includes('SECURGROUP:SAVE'), true, 'A grant the payload omits is kept');
            const restriction = updated.dataRestrictions.find((row) => row.objectName === 'MAXGROUP');
            assertEquals(restriction.restriction, synonyms.READONLY, 'The restriction is matched by its internal value');
            assertEquals(restriction.reevaluate, false, 'The restriction is updated in place');
            assertEquals(updated.dataRestrictions.length, 2, 'A restriction the payload omits is kept');

            await client.deployConfig({
                securityGroups: [
                    {
                        groupName: GROUP,
                        dataRestrictions: [
                            { app: 'SECURGROUP', objectName: 'MAXGROUP', attributeName: 'DESCRIPTION', type: '!ATTR!', restriction: '!READONLY!', _delete: true },
                            { objectName: 'ASSET', attributeName: 'DESCRIPTION', type: '!ATTR!', restriction: '!HIDDEN!', _delete: true }
                        ]
                    }
                ]
            });
            const withoutRestrictions = await client.extract('securityGroups', GROUP);
            assertEquals('dataRestrictions' in withoutRestrictions, false, 'Empty dataRestrictions is omitted');

            await expectError(
                client,
                { securityGroups: [{ groupName: GROUP, applicationAuthorizations: [{ app: 'SECURGROUP', optionName: 'NAVIAM_MISSING' }] }] },
                /NAVIAM_MISSING of SECURGROUP, which does not exist/,
                'A grant of a missing signature option'
            );
        } finally {
            await client.deployConfig(DELETE);
        }
        assertEquals(await client.extract('securityGroups', GROUP), null, 'Extract of security group "' + GROUP + '" after delete');
    }
};
