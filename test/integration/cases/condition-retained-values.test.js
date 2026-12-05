/* eslint-disable no-undef */
/*
 * Proves that _retain preserves the customer's description and expression across a redeployment, and that a
 * retained field is created with the shipped value.
 */
import { assertEquals } from '../harness.js';

const NAME = 'NVTEST_CRET';
const DELETE = { conditions: [{ conditionNum: NAME, _delete: true }] };

function product(release) {
    return {
        conditions: [
            {
                conditionNum: NAME,
                description: 'Retained values test, release ' + release,
                expression: 'release = ' + release,
                noCaching: release % 2 === 0,
                _retain: ['description', 'expression']
            }
        ]
    };
}

async function extract(client) {
    return client.extract('conditions', NAME);
}

export default {
    name: 'condition-retained-values',
    run: async (client) => {
        await client.deployConfig(DELETE);
        assertEquals(await extract(client), null, 'Condition left over from an earlier run');

        try {
            await client.deployConfig(product(1));
            const created = await extract(client);
            assertEquals(created.description, 'Retained values test, release 1', 'A retained description is created as shipped');
            assertEquals(created.expression, 'release = 1', 'A retained expression is created as shipped');

            await client.deployConfig({ conditions: [{ conditionNum: NAME, description: 'Customer description', expression: 'customer = 1' }] });
            await client.deployConfig(product(2));
            const upgraded = await extract(client);
            assertEquals(upgraded.description, 'Customer description', 'Redeploy keeps the customer description');
            assertEquals(upgraded.expression, 'customer = 1', 'Redeploy keeps the customer expression');
            assertEquals(upgraded.noCaching, true, 'A field that is not retained follows the product');
        } finally {
            await client.deployConfig(DELETE);
        }

        assertEquals(await extract(client), null, 'Extract of condition "' + NAME + '" after delete');
    }
};
