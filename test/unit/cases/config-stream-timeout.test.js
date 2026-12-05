/*
 * #175415: MaximoClient.postConfig must not abort a configuration stream that is silent for longer
 * than the connection timeout, as long as the configuration timeout has not passed. A local server
 * stands in for Maximo, so the real HTTP stack, and its socket timeouts, are exercised.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';
import http from 'node:http';
import path from 'node:path';
import MaximoConfig from '../../../src/core/maximo/maximo-config.js';
import MaximoClient from '../../../src/core/maximo/maximo-client.js';

const CONNECT_TIMEOUT = 200;

/** Serves the config endpoint as an SSE stream that pauses for `silence` ms between two progress events. */
function sseServer(silence) {
    const server = http.createServer((request, response) => {
        let body = '';
        request.setEncoding('utf8');
        request.on('data', (chunk) => {
            body += chunk;
        });
        request.on('end', () => {
            // Liberty consumes form-urlencoded bodies as servlet parameters, leaving requestBody empty in Maximo.
            const effectiveBody = /^application\/json\b/i.test(request.headers['content-type'] || '') ? body : '';
            if (!effectiveBody.trim() || request.headers.accept !== 'text/event-stream' || request.headers.common !== undefined) {
                response.writeHead(200, { 'Content-Type': 'application/json' });
                response.end(JSON.stringify({ status: 'error', message: 'A configuration deployment requires a JSON request body.' }));
                return;
            }
            response.writeHead(200, { 'Content-Type': 'text/event-stream' });
            response.write('event: progress\ndata: Updating integration object\n\n');
            setTimeout(() => {
                response.write('event: progress\ndata: Updated integration object\n\n');
                response.end();
            }, silence);
        });
    });
    return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

function client(server, configurationTimeout) {
    return new MaximoClient(
        new MaximoConfig({
            host: '127.0.0.1',
            port: server.address().port,
            useSSL: false,
            apiKey: 'test-key',
            connectTimeout: CONNECT_TIMEOUT,
            responseTimeout: CONNECT_TIMEOUT,
            configurationTimeout: configurationTimeout,
            resourcesDir: path.resolve(import.meta.dirname, '..', '..', '..', 'resources')
        })
    );
}

describe('core MaximoClient configuration stream timeout', () => {
    it('keeps a stream that is silent for longer than the connection timeout', async () => {
        const server = await sseServer(CONNECT_TIMEOUT * 3);
        try {
            const messages = [];
            await client(server, 60000).postConfig('{}', null, { report: (event) => messages.push(event.message) });
            assert.deepStrictEqual(messages, ['Updating integration object', 'Updated integration object']);
        } finally {
            server.closeAllConnections();
            server.close();
        }
    });

    it('treats a configuration timeout of 0 as no limit', async () => {
        const server = await sseServer(CONNECT_TIMEOUT * 3);
        try {
            const messages = [];
            await client(server, 0).postConfig('{}', null, { report: (event) => messages.push(event.message) });
            assert.strictEqual(messages.length, 2);
        } finally {
            server.closeAllConnections();
            server.close();
        }
    });

    it('aborts a stream that is silent for longer than the configuration timeout', async () => {
        const server = await sseServer(CONNECT_TIMEOUT * 3);
        try {
            await assert.rejects(client(server, CONNECT_TIMEOUT).postConfig('{}', null, null), /Error applying configuration/);
        } finally {
            server.closeAllConnections();
            server.close();
        }
    });
});
