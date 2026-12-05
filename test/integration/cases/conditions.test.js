/* eslint-disable no-undef */
/*
 * Conditions: the round trip of an expression and a class condition with each noCaching state, then the lossless
 * redeploy of an extract, a type switch and the clearing of omitted fields.
 */
import { assertEquals } from '../harness.js';
import { roundTrip } from '../round-trip.js';

const NAME = 'NVTEST_CEDIT';
const DELETE = { conditions: [{ conditionNum: NAME, _delete: true }] };

export default {
    name: 'conditions',
    run: async (client) => {
        await roundTrip(client, {
            fixture: 'conditions',
            payloadKey: 'conditions',
            objectType: 'conditions',
            identityProperty: 'conditionNum',
            compareFixture: true,
            synonymDomains: { type: 'CONDTYPE' },
            verify: (extracted, describe) => {
                assertEquals(extracted.className, undefined, describe + ' className of an expression condition');
            }
        });

        const synonyms = await client.synonymMap('CONDTYPE');
        await client.deployConfig(DELETE);
        try {
            await client.deployConfig({
                conditions: [{ conditionNum: NAME, description: 'Edit test', expression: "status = 'APPR'", noCaching: true }]
            });
            const extracted = await client.extract('conditions', NAME);
            assertEquals(extracted.type, synonyms.EXPRESSION, 'An omitted type is created as an expression');

            await client.deployConfig({ conditions: [extracted] });
            assertEquals(JSON.stringify(await client.extract('conditions', NAME)), JSON.stringify(extracted), 'Redeploying an extract changes nothing');

            await client.deployConfig({
                conditions: [{ conditionNum: NAME, type: '!CLASS!', className: 'psdi.app.system.IsThereSelectedMboCondition' }]
            });
            const switched = await client.extract('conditions', NAME);
            assertEquals(switched.type, synonyms.CLASS, 'The type switches to class');
            assertEquals(switched.className, 'psdi.app.system.IsThereSelectedMboCondition', 'The class name is set');
            assertEquals(switched.expression, undefined, 'The expression of the former type is cleared');
            assertEquals(switched.description, undefined, 'A field the payload omits is cleared');
            assertEquals(switched.noCaching, undefined, 'An omitted noCaching is cleared to empty');
        } finally {
            await client.deployConfig(DELETE);
        }
        assertEquals(await client.extract('conditions', NAME), null, 'Extract of condition "' + NAME + '" after delete');
    }
};
