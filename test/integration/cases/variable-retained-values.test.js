/* eslint-disable no-undef */
/*
 * Proves that _retain preserves the customer's description and variable values across a redeployment, that a
 * retained field is created with the shipped value, and that a value the payload omits survives only when "values"
 * is retained.
 */
import { assertEquals } from '../harness.js';

const NAME = 'NVTEST_VAR_RETAIN';
const DELETE = { variables: [{ varName: NAME, _delete: true }] };

function product(release, retainValues, omitValues) {
    return {
        variables: [
            {
                varName: NAME,
                varType: 'SYSTEM',
                defaultValue: 'release ' + release,
                description: 'Retained values test, release ' + release,
                values: omitValues ? [] : [{ varValue: 'release ' + release, _retain: ['varValue'] }],
                _retain: retainValues ? ['description', 'values'] : ['description']
            }
        ]
    };
}

function customer(varValue) {
    return {
        variables: [{ varName: NAME, varType: 'SYSTEM', description: 'Customer description', values: [{ varValue }] }]
    };
}

async function extract(client) {
    return client.extract('variables', NAME);
}

export default {
    name: 'variable-retained-values',
    run: async (client) => {
        await client.deployConfig(DELETE);
        assertEquals(await extract(client), null, 'Variable left over from an earlier run');

        try {
            await client.deployConfig(product(1));
            const created = await extract(client);
            assertEquals(created.description, 'Retained values test, release 1', 'A retained description is created as shipped');
            assertEquals(created.values[0].varValue, 'release 1', 'A retained value is created as shipped');

            await client.deployConfig(customer('customer value'));
            await client.deployConfig(product(2));
            const upgraded = await extract(client);
            assertEquals(upgraded.description, 'Customer description', 'Redeploy keeps the customer description');
            assertEquals(upgraded.defaultValue, 'release 2', 'A field that is not retained follows the product');
            assertEquals(upgraded.values[0].varValue, 'customer value', 'Redeploy keeps the customer value');

            await client.deployConfig(product(3, true, true));
            assertEquals((await extract(client)).values[0].varValue, 'customer value', 'A value the payload omits survives when values are retained');

            await client.deployConfig(product(4, false, true));
            assertEquals((await extract(client)).values, undefined, 'A value the payload omits is pruned when values are not retained');
        } finally {
            await client.deployConfig(DELETE);
        }

        assertEquals(await extract(client), null, 'Extract of variable "' + NAME + '" after delete');
    }
};
