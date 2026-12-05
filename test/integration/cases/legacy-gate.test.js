/* eslint-disable no-undef */
/*
 * Verifies that deprecated scriptConfig features are refused by default before any AUTOSCRIPT
 * record is written or modified on Maximo, and require compatibilityMode to run.
 */
import { assertEquals, assertNotNull } from '../harness.js';

const NEW_SCRIPT = 'NVTEST.LEGACYGATE';
const EXISTING_SCRIPT = 'NVTEST.LEGACYGATE.EXISTING';

function scriptSource(name, description, extraConfig) {
    const config = Object.assign({ autoscript: name, description: description }, extraConfig);
    return 'var scriptConfig = ' + JSON.stringify(config, null, 4) + ';\n\nfunction main() {}\n';
}

async function deleteScript(client, name) {
    const record = await client.findScript(name);
    if (!record) {
        return;
    }

    await client.client.request({
        url: record.href,
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-method-override': 'DELETE' },
        validateStatus: () => true
    });
}

function assertContains(actual, expected, message) {
    if (String(actual).indexOf(expected) === -1) {
        throw new Error(message + ' - expected to find "' + expected + '" in "' + actual + '"');
    }
}

export default {
    name: 'legacy-gate',
    run: async (client) => {
        try {
            await deleteScript(client, NEW_SCRIPT);
            await deleteScript(client, EXISTING_SCRIPT);

            const rejected = await client.deployScriptSource(
                scriptSource(NEW_SCRIPT, 'Should never be created', {
                    onDeploy: 'afterDeploy',
                    messages: [{ msgGroup: 'nvtestgate', msgKey: 'gateKey', value: 'blocked' }],
                    maxvars: [{ varName: 'NVTESTGATEVAR', varType: 'SYSTEM' }],
                    properties: [{ propName: 'TEST_legacy_gate_prop', propValue: 'blocked' }]
                }),
                false
            );

            assertEquals(rejected.status, 'error', 'Deprecated scriptConfig features were accepted without compatibilityMode: ' + JSON.stringify(rejected));
            assertEquals(rejected.reason, 'legacy_feature', 'Unexpected error reason: ' + JSON.stringify(rejected));
            assertContains(rejected.message, 'compatibilityMode', 'Rejection message does not name compatibilityMode');
            assertContains(rejected.message, 'onDeploy', 'Rejection message does not name onDeploy');
            assertContains(rejected.message, 'messages', 'Rejection message does not name messages');
            assertContains(rejected.message, 'maxvars', 'Rejection message does not name maxvars');
            assertContains(rejected.message, 'properties', 'Rejection message does not name properties');
            assertEquals(await client.findScript(NEW_SCRIPT), null, 'Rejected script was created on Maximo despite failing the legacy gate');

            const created = await client.deployScriptSource(scriptSource(EXISTING_SCRIPT, 'Original description', {}), false);
            assertEquals(created.status, 'success', 'Creating clean baseline script reported ' + JSON.stringify(created));

            const updateRejected = await client.deployScriptSource(
                scriptSource(EXISTING_SCRIPT, 'Overwritten description', { onDeployScript: 'NVTEST.HELPER' }),
                false
            );
            assertEquals(updateRejected.status, 'error', 'Deprecated onDeployScript update was accepted without compatibilityMode');
            assertEquals(updateRejected.reason, 'legacy_feature', 'Unexpected update error reason: ' + JSON.stringify(updateRejected));
            assertContains(updateRejected.message, 'onDeployScript', 'Rejection message does not name onDeployScript');

            const preserved = await client.findScript(EXISTING_SCRIPT);
            assertNotNull(preserved, 'Existing script disappeared when legacy update was rejected');
            assertEquals(preserved.description, 'Original description', 'Existing script was modified before the legacy gate ran');

            const oneShotRejected = await client.runDeployScript(
                scriptSource(NEW_SCRIPT, 'One-shot rejected by default', {
                    messages: [{ msgGroup: 'nvtestgate', msgKey: 'runGateKey', value: 'blocked' }]
                }),
                false
            );
            assertEquals(oneShotRejected.status, 'error', 'runDeployScript accepted deprecated scriptConfig without compatibilityMode');
            assertEquals(oneShotRejected.reason, 'legacy_feature', 'Unexpected runDeployScript error reason: ' + JSON.stringify(oneShotRejected));
            assertContains(oneShotRejected.message, 'compatibilityMode', 'runDeployScript rejection does not name compatibilityMode');
            assertEquals(await client.findScript(NEW_SCRIPT), null, 'Temporary deploy script remained after legacy_feature rejection');

            try {
                const oneShotAllowed = await client.runDeployScript(
                    scriptSource(NEW_SCRIPT, 'One-shot allowed with compatibilityMode', {
                        messages: [{ msgGroup: 'nvtestgate', msgKey: 'runGateKey', value: 'allowed' }]
                    }),
                    false,
                    { compatibilityMode: 'true' }
                );
                assertEquals(oneShotAllowed.status, 'success', 'runDeployScript with compatibilityMode failed: ' + JSON.stringify(oneShotAllowed));
                assertEquals(await client.findScript(NEW_SCRIPT), null, 'Temporary deploy script remained after compatibilityMode run');
            } finally {
                await client.deployConfig({ messages: [{ msgGroup: 'nvtestgate', msgKey: 'runGateKey', _delete: true }] });
            }
        } finally {
            await deleteScript(client, NEW_SCRIPT);
            await deleteScript(client, EXISTING_SCRIPT);
        }

        assertEquals(await client.findScript(NEW_SCRIPT), null, NEW_SCRIPT + ' was not cleaned up');
        assertEquals(await client.findScript(EXISTING_SCRIPT), null, EXISTING_SCRIPT + ' was not cleaned up');
    }
};
