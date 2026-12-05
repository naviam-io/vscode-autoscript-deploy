/* eslint-disable no-undef */
/*
 * Variables: the round trip of variables of each type, a null value type and a variable without values, then the
 * lossless redeploy of an extract, a value delete and the pruning of values.
 */
import { assertEquals } from '../harness.js';
import { loadFixture, roundTrip } from '../round-trip.js';

const NAME = 'NVTEST_VAR_EDIT';
const DELETE = { variables: [{ varName: NAME, _delete: true }] };

/** Returns an organization and one of its sites, as the sandboxes do not share any. */
async function findSite(client) {
    const response = await client.runDeployScript(
        [
            'var scriptConfig = { autoscript: "NVTEST.VAR.CHECK", description: "Variable test", active: true };',
            "var maximo = Java.type('psdi.server.MXServer').getMXServer();",
            "var set = maximo.getMboSet('SITE', maximo.getSystemUserInfo());",
            "set.setOrderBy('siteid');",
            "var result = set.moveFirst().getString('ORGID') + '|' + set.getString('SITEID');",
            'set.close();',
            "throw new Error('NVTEST_RESULT[' + result + ']');"
        ].join('\n')
    );
    const match = /NVTEST_RESULT\[([^|]*)\|([^\]]*)\]/.exec((response && response.message) || '');
    if (!match) {
        throw new Error('Variable test script failed: ' + JSON.stringify(response));
    }
    return { org: match[1], site: match[2] };
}

function summary(variable) {
    return JSON.stringify((variable && variable.values) || []);
}

export default {
    name: 'variables',
    run: async (client) => {
        const { org, site } = await findSite(client);
        const fixture = JSON.parse(JSON.stringify(loadFixture('variables')).replace(/\{ORG\}/g, org).replace(/\{SITE\}/g, site));

        await roundTrip(client, {
            fixture,
            payloadKey: 'variables',
            objectType: 'variables',
            identityProperty: 'varName',
            compareFixture: true,
            verify: (extracted, describe) => {
                assertEquals(summary(extracted), summary(fixture.variables[0]), describe + ' values, the inherited varType omitted');
            }
        });

        await client.deployConfig(DELETE);
        try {
            const siteVariable = fixture.variables[2];
            await client.deployConfig({ variables: [{ ...siteVariable, varName: NAME }] });
            const extracted = await client.extract('variables', NAME);
            assertEquals(summary(extracted), summary(siteVariable), 'A null value varType is extracted as null');

            await client.deployConfig({ variables: [extracted] });
            assertEquals(JSON.stringify(await client.extract('variables', NAME)), JSON.stringify(extracted), 'Redeploying an extract changes nothing');

            const system = fixture.variables[0];
            await client.deployConfig({ variables: [{ ...system, varName: NAME }] });
            await client.deployConfig({ variables: [{ ...system, varName: NAME, values: [{ _delete: true }], _retain: ['values'] }] });
            assertEquals(summary(await client.extract('variables', NAME)), '[]', 'A deleted value is removed although values are retained');

            await client.deployConfig({ variables: [{ ...system, varName: NAME }] });
            await client.deployConfig({ variables: [{ varName: NAME, varType: 'SYSTEM' }] });
            const pruned = await client.extract('variables', NAME);
            assertEquals(summary(pruned), '[]', 'Values the payload does not list are deleted');
            assertEquals(pruned.description, undefined, 'A field the payload omits is cleared');
        } finally {
            await client.deployConfig(DELETE);
        }
        assertEquals(await client.extract('variables', NAME), null, 'Extract of variable "' + NAME + '" after delete');
    }
};
