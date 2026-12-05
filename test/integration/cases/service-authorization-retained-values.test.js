/* eslint-disable no-undef */
/*
 * Proves that _retain preserves the customer's application and signature option across a redeployment, and that
 * they are created with the shipped values.
 */
import { assertEquals } from '../harness.js';

const LABEL = 'ASSET: createServiceRequest';
const KEY = { serviceName: 'ASSET', methodName: 'createServiceRequest' };
const DELETE = { serviceAuthorizations: [Object.assign({ _delete: true }, KEY)] };

function deploy(client, app, optionName, retain) {
    const authorization = Object.assign({ app, optionName }, KEY, retain ? { _retain: ['app', 'optionName'] } : {});
    return client.deployConfig({ serviceAuthorizations: [authorization] });
}

export default {
    name: 'service-authorization-retained-values',
    run: async (client) => {
        await client.deployConfig(DELETE);
        assertEquals(await client.extract('serviceAuthorizations', LABEL), null, 'Service authorization left over from an earlier run');

        try {
            await deploy(client, 'SR', 'SAVE', true);
            const created = await client.extract('serviceAuthorizations', LABEL);
            assertEquals(created.app + '.' + created.optionName, 'SR.SAVE', 'A retained option is created as shipped');

            await deploy(client, 'ASSETCAT', 'READ', false);
            await deploy(client, 'SR', 'INSERT', true);
            const upgraded = await client.extract('serviceAuthorizations', LABEL);
            assertEquals(upgraded.app + '.' + upgraded.optionName, 'ASSETCAT.READ', 'Redeploy keeps the customer option');
        } finally {
            await client.deployConfig(DELETE);
        }

        assertEquals(await client.extract('serviceAuthorizations', LABEL), null, 'Extract of service authorization "' + LABEL + '" after delete');
    }
};
