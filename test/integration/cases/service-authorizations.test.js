/* eslint-disable no-undef */
/*
 * Service authorizations: the round trip, then an update of the read only application and signature option of an
 * existing authorization.
 */
import { assertEquals } from '../harness.js';
import { roundTrip } from '../round-trip.js';

const LABEL = 'ASSET: createWorkorder';
const DELETE = { serviceAuthorizations: [{ serviceName: 'ASSET', methodName: 'createWorkorder', _delete: true }] };

export default {
    name: 'service-authorizations',
    run: async (client) => {
        await roundTrip(client, {
            fixture: 'service-authorizations',
            payloadKey: 'serviceAuthorizations',
            objectType: 'serviceAuthorizations',
            identityProperty: ['serviceName', 'methodName'],
            extractLabel: (item) => item.serviceName + ': ' + item.methodName,
            compareFixture: true
        });

        await client.deployConfig(DELETE);
        try {
            await client.deployConfig({
                serviceAuthorizations: [{ serviceName: 'ASSET', methodName: 'createWorkorder', app: 'SR', optionName: 'SAVE' }]
            });
            await client.deployConfig({
                serviceAuthorizations: [{ serviceName: 'ASSET', methodName: 'createWorkorder', app: 'ASSETCAT', optionName: 'READ' }]
            });
            const updated = await client.extract('serviceAuthorizations', LABEL);
            assertEquals(updated.app, 'ASSETCAT', 'The application of an existing authorization is updated');
            assertEquals(updated.optionName, 'READ', 'The signature option of an existing authorization is updated');
        } finally {
            await client.deployConfig(DELETE);
        }
        assertEquals(await client.extract('serviceAuthorizations', LABEL), null, 'Extract of service authorization "' + LABEL + '" after delete');
    }
};
