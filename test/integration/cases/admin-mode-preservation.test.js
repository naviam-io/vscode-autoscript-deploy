/* eslint-disable no-undef */
/*
 * Runs performDatabaseConfiguration with a real MaximoClient: a structural change applied while
 * Admin Mode is already on leaves it on, even with noAdminMode, and one applied while it is off
 * respects noAdminMode, then turns Admin Mode on and back off.
 */
import assert from 'node:assert';
import path from 'path';
import { assertEquals, REPO_ROOT } from '../harness.js';
import { createRecordingUi } from '../../unit/support/recording-ui.js';
import MaximoConfig from '../../../src/core/maximo/maximo-config.js';
import MaximoClient from '../../../src/core/maximo/maximo-client.js';
import { performDatabaseConfiguration } from '../../../src/core/deploy/database-configuration.js';
import { Decision } from '../../../src/core/ui.js';

const OBJECT_NAME = 'NVTEST_ADMMODE';

const CREATE = {
    objects: [
        {
            object: OBJECT_NAME,
            description: 'Admin Mode preservation integration test object',
            service: 'ASSET',
            entity: OBJECT_NAME,
            level: '!SYSTEM!',
            mainObject: true,
            persistent: true,
            uniqueColumn: 'NVTEST_ADMMODEID',
            triggerRoot: OBJECT_NAME,
            addRowstamp: true,
            attributes: [
                {
                    attribute: 'NVTEST_ADMMODEID',
                    description: 'Unique identifier',
                    title: 'Identifier',
                    type: 'BIGINT',
                    required: true,
                    persistent: true,
                    primaryColumn: 1
                }
            ]
        }
    ]
};

const DELETE = { objects: [{ object: OBJECT_NAME, _delete: true }] };

async function configure(environment, config, answers) {
    const maximoClient = new MaximoClient(
        new MaximoConfig({
            ...environment,
            responseTimeout: 300000,
            resourcesDir: path.join(REPO_ROOT, 'resources')
        })
    );
    await maximoClient.connect();
    try {
        const { ui, calls } = createRecordingUi({ answers });
        const applied = await performDatabaseConfiguration(maximoClient, ui, config);
        return { applied, prompted: calls.some((call) => call.decision === Decision.ADMIN_MODE) };
    } finally {
        await maximoClient.disconnect();
    }
}

async function removeObject(client) {
    await client.ensureAdminModeOff();
    if (await client.extractObjectCfg(OBJECT_NAME)) {
        await client.deployConfig(DELETE);
        await client.applyDatabaseConfiguration();
    }
}

export default {
    name: 'admin-mode-preservation',
    run: async (client) => {
        const yes = { [Decision.ADMIN_MODE]: 'Yes', [Decision.DISABLE_ESIG]: 'Yes' };
        await removeObject(client);

        try {
            client.log('Admin Mode already on');
            await client.setAdminMode(true);
            await client.deployConfig(CREATE);
            let result = await configure(client.environment, { noAdminMode: true }, yes);
            assert.deepStrictEqual(result, { applied: true, prompted: false }, 'Applies without asking for Admin Mode');
            assertEquals(await client.isAdminModeOn(), true, 'Admin Mode is left on');
            assertEquals((await client.extractObjectCfg(OBJECT_NAME)).changed, 'N', 'The object is configured');

            client.log('Admin Mode off');
            await client.setAdminMode(false);
            await client.deployConfig(DELETE);
            result = await configure(client.environment, { noAdminMode: true }, yes);
            assert.deepStrictEqual(result, { applied: false, prompted: false }, 'noAdminMode skips the configuration');
            assertEquals(await client.isAdminModeOn(), false, 'Admin Mode stays off when skipped');

            result = await configure(client.environment, {}, yes);
            assert.deepStrictEqual(result, { applied: true, prompted: true }, 'Applies after confirming Admin Mode');
            assertEquals(await client.isAdminModeOn(), false, 'Admin Mode is turned back off');
            assertEquals(await client.extractObjectCfg(OBJECT_NAME), null, 'The object is deleted');
        } finally {
            await removeObject(client);
        }
    }
};
