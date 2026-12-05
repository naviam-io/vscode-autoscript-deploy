/* eslint-disable no-undef */
/*
 * #175415: a configuration deploy must survive a step that keeps the stream silent for longer than
 * the connection timeout, as deleting an integration object does while it reloads the whole object
 * structure cache. The deploy goes through the extension's own MaximoClient, with a connection
 * timeout short enough to stand in for the 30 second default against a slow server, and a
 * configuration timeout well above it.
 */
import path from 'path';
import MaximoClient from '../../../src/core/maximo/maximo-client.js';
import MaximoConfig from '../../../src/core/maximo/maximo-config.js';
import { assertEquals, REPO_ROOT } from '../harness.js';

const CONNECT_TIMEOUT = 1000;
const SERVER_SETTLE = 60000;
const NAME = 'NVTEST_175415';

const integrationObject = {
    intObjectName: NAME,
    description: 'Configuration stream timeout test',
    useWith: '!INTEGRATION!',
    useOSSecurity: true,
    authApp: NAME,
    maxIntObjDetail: [{ objectName: 'PERSON', objectOrder: 1 }],
    signatureOptions: [{ optionName: 'NVTEST175415', description: 'Stream timeout test option' }]
};

/** Deploys through MaximoClient.postConfig and returns the longest time the stream was silent. */
async function deploy(maximo, client, payload) {
    let last = Date.now();
    let longest = 0;
    const progress = {
        report: (event) => {
            const now = Date.now();
            longest = Math.max(longest, now - last);
            last = now;
            client.log('  progress: ' + event.message);
        }
    };
    await maximo.postConfig(JSON.stringify(payload), null, progress);
    return Math.max(longest, Date.now() - last);
}

export default {
    name: 'config-stream-timeout',
    run: async (client) => {
        const environment = client.environment;
        const maximo = new MaximoClient(
            new MaximoConfig({
                host: environment.host,
                port: environment.port,
                useSSL: environment.useSSL,
                context: environment.context,
                apiKey: environment.apiKey,
                connectTimeout: CONNECT_TIMEOUT,
                responseTimeout: CONNECT_TIMEOUT,
                configurationTimeout: 5 * 60000,
                resourcesDir: path.join(REPO_ROOT, 'resources')
            })
        );

        let failure = null;
        try {
            client.log('create');
            await deploy(maximo, client, { integrationObjects: [integrationObject] });

            client.log('delete');
            const silence = await deploy(maximo, client, { integrationObjects: [{ intObjectName: NAME, _delete: true }] });
            client.log('longest silence on delete: ' + silence + 'ms');
            if (silence <= CONNECT_TIMEOUT) {
                throw new Error(
                    'The delete was never silent for longer than the ' + CONNECT_TIMEOUT + 'ms connection timeout (' + silence + 'ms), so it proves nothing.'
                );
            }
        } catch (error) {
            failure = error;
            // The server finishes a deploy the client abandoned, so a delete now could be undone by it.
            client.log('waiting ' + SERVER_SETTLE / 1000 + 's for the abandoned deploy to finish on the server');
            await new Promise((resolve) => setTimeout(resolve, SERVER_SETTLE));
        }

        await client.deployConfig({ integrationObjects: [{ intObjectName: NAME, _delete: true }] });
        const remaining = await client.extract('integrationobjects', NAME);
        if (failure) {
            throw failure;
        }
        assertEquals(remaining, null, 'Extract of ' + NAME + ' after delete');
    }
};
