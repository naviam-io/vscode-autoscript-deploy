/*
 * Unit tests for how the core MaximoClient finds the server-side scripts it installs.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';
import { Readable } from 'node:stream';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import https from 'node:https';
import MaximoConfig from '../../../src/core/maximo/maximo-config.js';
import MaximoClient from '../../../src/core/maximo/maximo-client.js';
import { LoginFailedError, MaximoError, isLoginRejection } from '../../../src/core/maximo/errors.js';
import { OUTDATED_SERVER_MESSAGE } from '../../../src/core/deploy/create-only.js';

const pkg = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '..', '..', '..', 'package.json'), 'utf8'));

async function load() {
    return { MaximoConfig, MaximoClient };
}

describe('core MaximoClient resources', () => {
    it('refuses a configuration without a resources directory', async () => {
        const { MaximoConfig, MaximoClient } = await load();
        assert.throws(() => new MaximoClient(new MaximoConfig({ host: 'maximo.example.com' })), /resourcesDir is required/);
    });

    it('reads the scripts it installs from the injected directory', async () => {
        const { MaximoConfig, MaximoClient } = await load();
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'core-resources-'));
        fs.writeFileSync(path.join(dir, 'naviam.autoscript.legacy.js'), '// legacy');

        const client = new MaximoClient(new MaximoConfig({ host: 'maximo.example.com', resourcesDir: dir }));

        assert.strictEqual(client._readResource('naviam.autoscript.legacy.js'), '// legacy');
    });
});

describe('core MaximoClient TLS options', () => {
    it('keeps them on its own agent, so one client cannot change another\'s certificate checks', () => {
        const before = { ...https.globalAgent.options };
        const untrusted = new MaximoClient(new MaximoConfig({ host: 'maximo.example.com', allowUntrustedCerts: true, ca: 'custom-ca', resourcesDir: os.tmpdir() }));
        const trusted = new MaximoClient(new MaximoConfig({ host: 'maximo.example.com', resourcesDir: os.tmpdir() }));

        assert.strictEqual(untrusted.client.defaults.httpsAgent.options.rejectUnauthorized, false);
        assert.strictEqual(untrusted.client.defaults.httpsAgent.options.ca, 'custom-ca');
        assert.strictEqual(trusted.client.defaults.httpsAgent.options.rejectUnauthorized, true);
        assert.deepStrictEqual({ ...https.globalAgent.options }, before);
    });

    it('closes its idle connections on disconnect and leaves those in use', async () => {
        const client = new MaximoClient(new MaximoConfig({ host: 'maximo.example.com', resourcesDir: os.tmpdir() }));
        const socket = () => ({ destroyed: false, destroy() { this.destroyed = true; } });
        const idle = socket();
        const inUse = socket();
        client.httpsAgent.freeSockets['maximo.example.com:443:'] = [idle];
        client.httpsAgent.sockets['maximo.example.com:443:'] = [inUse];

        await client.disconnect();

        assert.strictEqual(idle.destroyed, true);
        assert.strictEqual(inUse.destroyed, false);
        delete client.httpsAgent.freeSockets['maximo.example.com:443:'];
        delete client.httpsAgent.sockets['maximo.example.com:443:'];
    });
});

describe('isLoginRejection', () => {
    it('recognises Maximo refusing the credentials', () => {
        assert.strictEqual(isLoginRejection(new LoginFailedError('Login failed')), true);
        assert.strictEqual(isLoginRejection(new MaximoError('Invalid user', 'BMXAA0021E', 401)), true);
        assert.strictEqual(isLoginRejection({ response: { status: 401 } }), true);
    });

    it('does not treat a connection or server failure as rejected credentials', () => {
        assert.strictEqual(isLoginRejection(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })), false);
        assert.strictEqual(isLoginRejection(new Error('self-signed certificate')), false);
        assert.strictEqual(isLoginRejection({ response: { status: 500 } }), false);
        assert.strictEqual(isLoginRejection(undefined), false);
    });
});

function connectedClient(overrides) {
    const client = new MaximoClient(new MaximoConfig({ host: 'maximo.example.com', resourcesDir: os.tmpdir() }));
    return Object.assign(client, { _isConnected: true }, overrides);
}

describe('core MaximoClient installOrUpgrade', () => {
    it('fails when the log streaming security cannot be initialized', async () => {
        const installed = [];
        const client = connectedClient({
            _readResource: () => '',
            _installOrUpdateScript: async (script) => installed.push(script),
            _initLogStreamSecurity: async () => false
        });

        await assert.rejects(client.installOrUpgrade({ report() {} }), /log streaming security/);
        assert.deepStrictEqual(installed, [
            'naviam.autoscript.library',
            'naviam.autoscript.legacy',
            'naviam.autoscript.logging'
        ]);
    });

    it('reads the server status of the log streaming security initialization', async () => {
        const answer = (status) => connectedClient({ client: { request: async () => ({ data: { status } }) } });

        assert.strictEqual(await answer('success')._initLogStreamSecurity(), true);
        assert.strictEqual(await answer('error')._initLogStreamSecurity(), false);
    });

    it('installs library, legacy, logging, dbc, and debug, and deletes all retired standalone scripts while preserving deploy history', async () => {
        const installed = [];
        const deleted = [];
        const client = connectedClient({
            _readResource: () => '',
            _installOrUpdateScript: async (script) => installed.push(script),
            _initLogStreamSecurity: async () => true,
            sharptreeInstalled: async () => false,
            deleteScriptIfExists: async (script) => deleted.push(script)
        });

        await client.installOrUpgrade({ report() {} });
        assert.deepStrictEqual(installed, [
            'naviam.autoscript.library',
            'naviam.autoscript.legacy',
            'naviam.autoscript.logging',
            'naviam.autoscript.dbc',
            'naviam.autoscript.debug'
        ]);
        for (const retired of [
            'NAVIAM.AUTOSCRIPT.ADMIN',
            'NAVIAM.AUTOSCRIPT.FORM',
            'NAVIAM.AUTOSCRIPT.REPORT',
            'NAVIAM.AUTOSCRIPT.SCREENS',
            'NAVIAM.AUTOSCRIPT.OBJECTS',
            'NAVIAM.AUTOSCRIPT.DEPLOY',
            'NAVIAM.AUTOSCRIPT.STORE',
            'NAVIAM.AUTOSCRIPT.EXTRACT'
        ]) {
            assert.ok(deleted.includes(retired), `expected ${retired} in deleted`);
        }
        assert.ok(!deleted.includes('NAVIAM.AUTOSCRIPT.DEPLOY.HISTORY'));
    });
});

describe('core MaximoClient deleteScriptIfExists', () => {
    function withLoopbackClient(handler) {
        const received = [];
        const server = http.createServer((req, res) => {
            let body = '';
            req.setEncoding('utf8');
            req.on('data', (chunk) => {
                body += chunk;
            });
            req.on('end', () => {
                received.push({ method: req.method, url: req.url, headers: req.headers, body });
                handler(req, res, received.length);
            });
        });
        return new Promise((resolve) => {
            server.listen(0, '127.0.0.1', () => {
                const client = new MaximoClient(
                    new MaximoConfig({
                        host: '127.0.0.1',
                        port: server.address().port,
                        useSSL: false,
                        apiKey: 'test-key',
                        resourcesDir: os.tmpdir()
                    })
                );
                client._isConnected = true;
                resolve({ client, received, close: () => new Promise((done) => server.close(done)) });
            });
        });
    }

    it('deletes the script found by name with PATCH wire headers', async () => {
        const { client, received, close } = await withLoopbackClient((req, res, count) => {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
                JSON.stringify(
                    count === 1 ? { member: [{ href: 'http://maximo.example.com/api/os/mxscript/_TlZURVNU' }] } : {}
                )
            );
        });
        try {
            assert.strictEqual(await client.deleteScriptIfExists('NVTEST.CLI'), true);
            assert.match(received[0].url, /oslc\.where=autoscript=%22NVTEST\.CLI%22|oslc\.where=autoscript="NVTEST\.CLI"/);
            assert.strictEqual(received[0].headers.common, undefined);
            assert.match(received[1].url, /\/os\/mxscript\/_TlZURVNU\b/);
            assert.strictEqual(received[1].headers['x-method-override'], 'PATCH');
            assert.strictEqual(received[1].headers.patchtype, 'MERGE');
            assert.match(received[1].headers['content-type'], /^application\/json\b/);
            assert.strictEqual(received[1].headers.common, undefined);
            assert.deepStrictEqual(JSON.parse(received[1].body), { _action: 'Delete' });
        } finally {
            await close();
        }
    });

    it('returns false when there is no such script', async () => {
        const { client, close } = await withLoopbackClient((req, res) => {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ member: [] }));
        });
        try {
            assert.strictEqual(await client.deleteScriptIfExists('NVTEST.NONE'), false);
        } finally {
            await close();
        }
    });

    it('sends JSON, CSRF, PATCH, and checkpoint wire headers across _requestJson, _installOrUpdateScript, and startLogging', async () => {
        const { client, received, close } = await withLoopbackClient((req, res) => {
            if (req.url.startsWith('/maximo/api/script/naviam.autoscript.library/admin/mode')) {
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ status: 'success' }));
                return;
            }
            if (req.url.includes('/os/MXAPIDOMAIN')) {
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ member: [{ synonymdomain: [{ maxvalue: 'Production', value: 'Active', defaults: true }] }] }));
                return;
            }
            if (req.url.includes('/os/mxscript?')) {
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ member: [{ href: `http://127.0.0.1:${client.config.port}/maximo/api/os/mxscript/_1` }] }));
                return;
            }
            if (req.url.includes('/os/mxscript/_1')) {
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({}));
                return;
            }
            if (req.url.includes('script/naviam.autoscript.logging')) {
                res.writeHead(200, { 'Content-Type': 'text/event-stream' });
                if (req.headers['log-lkp'] === '42') {
                    client.stopLogging();
                }
                res.end('id: 42\ndata: hello\n\n');
            }
        });
        try {
            client._csrfToken = 'csrf-123';
            await client.setAdminMode(true);
            assert.match(received[0].headers['content-type'], /^application\/json\b/);
            assert.strictEqual(received[0].headers.common, undefined);
            assert.deepStrictEqual(JSON.parse(received[0].body), { enabled: true });

            await client._installOrUpdateScript('naviam.autoscript.library', 'Desc', '// src', { report() {} }, 10);
            const patchReq = received.find((r) => r.url.includes('/os/mxscript/_1'));
            assert.strictEqual(patchReq.headers['x-method-override'], 'PATCH');
            assert.strictEqual(patchReq.headers.csrftoken, 'csrf-123');
            assert.match(patchReq.headers['content-type'], /^application\/json\b/);
            assert.strictEqual(patchReq.headers.common, undefined);

            const lines = [];
            await client.startLogging((text) => lines.push(text), 1);
            const logReqs = received.filter((r) => r.url.includes('script/naviam.autoscript.logging'));
            assert.strictEqual(logReqs.length, 2);
            assert.strictEqual(logReqs[0].headers.accept, 'text/event-stream');
            assert.strictEqual(logReqs[0].headers.common, undefined);
            assert.strictEqual(logReqs[1].headers['log-lkp'], '42');
        } finally {
            await close();
        }
    });
});

describe('core MaximoClient login authentication', () => {
    function client(options) {
        return new MaximoClient(new MaximoConfig({ host: 'maximo.example.com', resourcesDir: os.tmpdir(), ...options }));
    }

    it('sends the API key and no maxauth or basic credentials when an API key is configured', () => {
        const request = { headers: {} };

        client({ apiKey: 'x' })._addAuthHeaders(request);

        assert.strictEqual(request.headers.apikey, 'x');
        assert.strictEqual(request.headers.maxauth, undefined);
        assert.strictEqual(request.auth, undefined);
    });

    it('sends maxauth and basic credentials for a user name and password', () => {
        const request = { headers: {} };

        client({ username: 'user', password: 'secret' })._addAuthHeaders(request);

        assert.strictEqual(request.headers.maxauth, Buffer.from('user:secret').toString('base64'));
        assert.deepStrictEqual(request.auth, { username: 'user', password: 'secret' });
    });
});

const progress = { report() {} };

describe('core MaximoClient create-only requests', () => {
    for (const [method, call] of [
        ['postScreen', (client, options) => client.postScreen('<presentation id="X"/>', progress, 'x.xml', options)],
        ['postReport', (client, options) => client.postReport({ reportName: 'x.rptdesign' }, progress, 'x.rptdesign', options)],
        ['postForm', (client, options) => client.postForm({ name: 'X' }, progress, options)],
        ['postScript', (client, options) => client.postScript('main();', progress, 'x.js', undefined, undefined, options)]
    ]) {
        it(`${method} sends createOnly and returns the outcome`, async () => {
            const requests = [];
            const client = connectedClient({
                client: {
                    request: async (options) => {
                        requests.push(options);
                        return { data: { status: 'success', outcome: 'skipped' } };
                    }
                }
            });

            const result = await call(client, { createOnly: true });

            assert.deepStrictEqual(requests[0].params, { createOnly: 'true' });
            assert.strictEqual(result.outcome, 'skipped');
        });

        it(`${method} sends no flag for an ordinary deploy`, async () => {
            const requests = [];
            const client = connectedClient({
                client: {
                    request: async (options) => {
                        requests.push(options);
                        return { data: { status: 'success' } };
                    }
                }
            });

            await call(client, undefined);

            assert.strictEqual(requests[0].params, undefined);
        });

        it(`${method} refuses a create-only answer without an outcome`, async () => {
            const client = connectedClient({ client: { request: async () => ({ data: { status: 'success' } }) } });

            await assert.rejects(call(client, { createOnly: true }), { message: OUTDATED_SERVER_MESSAGE });
        });
    }

    it('aligns requiredScriptVersion and currentScriptVersion to root package.json', () => {
        const client = connectedClient({});
        assert.deepStrictEqual([client.requiredScriptVersion, client.currentScriptVersion], [pkg.version, pkg.version]);
    });
});

describe('core MaximoClient version-column upgrade check', () => {
    function clientReturning(responses) {
        let index = 0;
        const urls = [];
        const client = connectedClient({
            client: {
                request: async (options) => {
                    urls.push(options.url);
                    const next = responses[index++];
                    if (next instanceof Error) {
                        throw next;
                    }
                    return next;
                }
            }
        });
        return { client, urls };
    }

    it('checks NAVIAM.AUTOSCRIPT.LIBRARY via OSLC version column', async () => {
        const missing = clientReturning([{ data: { member: [] } }]);
        assert.strictEqual(await missing.client.installed(), false);

        const missingUpgrade = clientReturning([{ data: { member: [] } }]);
        assert.strictEqual(await missingUpgrade.client.upgradeRequired(), true);
        assert.match(missingUpgrade.urls[0], /os\/mxscript\?oslc\.select=autoscript,active,version&oslc\.where=autoscript="NAVIAM\.AUTOSCRIPT\.LIBRARY"/);

        const noVersion = clientReturning([{ data: { member: [{ autoscript: 'NAVIAM.AUTOSCRIPT.LIBRARY', active: true }] } }]);
        assert.strictEqual(await noVersion.client.upgradeRequired(), true);

        const older = clientReturning([{ data: { member: [{ autoscript: 'NAVIAM.AUTOSCRIPT.LIBRARY', active: true, version: '1.0.0' }] } }]);
        assert.strictEqual(await older.client.upgradeRequired(), true);

        const equal = clientReturning([{ data: { member: [{ autoscript: 'NAVIAM.AUTOSCRIPT.LIBRARY', active: true, version: pkg.version }] } }]);
        assert.strictEqual(await equal.client.upgradeRequired(), false);

        const newer = clientReturning([{ data: { member: [{ autoscript: 'NAVIAM.AUTOSCRIPT.LIBRARY', active: true, version: '99.0.0' }] } }]);
        assert.strictEqual(await newer.client.upgradeRequired(), false);
    });

    it('falls back to mxapiautoscript when mxscript returns BMXAA9301E', async () => {
        const notFound = Object.assign(new Error('No OS'), { reasonCode: 'BMXAA9301E' });
        const { client, urls } = clientReturning([
            notFound,
            { data: { member: [{ autoscript: 'NAVIAM.AUTOSCRIPT.LIBRARY', active: true, version: pkg.version }] } }
        ]);

        assert.strictEqual(await client.upgradeRequired(), false);
        assert.match(urls[0], /^os\/mxscript\?/);
        assert.match(urls[1], /^os\/mxapiautoscript\?/);
    });
});

describe('core MaximoClient library admin, config, and snapshot endpoints', () => {
    it('routes adminStatus, setAdminMode, setAdminModeEsigEnabled, applyDBConfig, and dbConfigMessages to the library', async () => {
        const requests = [];
        const client = connectedClient({
            client: {
                request: async (options) => {
                    requests.push(options);
                    if (options.url === 'script/naviam.autoscript.library/admin') {
                        return {
                            data: {
                                status: 'success',
                                adminModeOn: false,
                                configuring: false,
                                configDBRequired: true,
                                configDBRequiresAdminMode: false,
                                configDBLevel: 1,
                                esig: { ADMINMODE: false, CONFIGURE: false }
                            }
                        };
                    }
                    if (options.url === 'script/naviam.autoscript.library/admin/dbconfig/messages') {
                        return { data: { status: 'success', messages: 'line 1' } };
                    }
                    return { data: { status: 'success' } };
                }
            }
        });

        const status = await client.adminStatus();
        assert.strictEqual(status.configDBRequired, true);
        assert.strictEqual(status.configDBLevel, 1);

        await client.setAdminMode(true);
        await client.setAdminModeEsigEnabled({ ADMINMODE: 0 });
        await client.applyDBConfig();
        assert.strictEqual(await client.dbConfigMessages(), 'line 1');

        assert.deepStrictEqual(
            requests.map((r) => [r.method, r.url]),
            [
                ['GET', 'script/naviam.autoscript.library/admin'],
                ['POST', 'script/naviam.autoscript.library/admin/mode'],
                ['POST', 'script/naviam.autoscript.library/admin/esig'],
                ['POST', 'script/naviam.autoscript.library/admin/dbconfig/apply'],
                ['GET', 'script/naviam.autoscript.library/admin/dbconfig/messages']
            ]
        );
        assert.deepStrictEqual(JSON.parse(requests[1].data), { enabled: true });
    });

    it('routes retained snapshot calls to script/naviam.autoscript.library/config/snapshots/*', async () => {
        const requests = [];
        const client = connectedClient({
            client: {
                request: async (options) => {
                    requests.push(options);
                    if (options.url.endsWith('/list')) {
                        return { data: { status: 'success', snapshots: [{ key: 's1' }] } };
                    }
                    return { data: { status: 'success', discarded: 1 } };
                }
            }
        });

        assert.deepStrictEqual(await client.listRetainedSnapshots('{}'), [{ key: 's1' }]);
        assert.strictEqual(await client.discardRetainedSnapshots(['s1']), 1);
        assert.deepStrictEqual(
            requests.map((r) => r.url),
            [
                'script/naviam.autoscript.library/config/snapshots/list',
                'script/naviam.autoscript.library/config/snapshots/discard'
            ]
        );
    });

    it('postConfig parses SSE progress and multi-line errors, non-SSE JSON error streams, and transport errors', async () => {
        const makeStream = (chunks, trailingError = null) => {
            let index = 0;
            return new Readable({
                read() {
                    if (index < chunks.length) {
                        this.push(Buffer.from(chunks[index++], 'utf8'));
                    } else if (trailingError) {
                        this.destroy(trailingError);
                    } else {
                        this.push(null);
                    }
                }
            });
        };

        const reported = [];
        const sseClient = connectedClient({
            client: {
                request: async (options) => {
                    assert.strictEqual(options.url, 'script/naviam.autoscript.library/config');
                    return {
                        headers: { 'content-type': 'text/event-stream' },
                        data: makeStream(['id: 1\nevent: progress\ndata: Importing domain\n\n'])
                    };
                }
            }
        });
        await sseClient.postConfig('{}', null, { report: (msg) => reported.push(msg.message) });
        assert.deepStrictEqual(reported, ['Importing domain']);

        const multiLineSseClient = connectedClient({
            client: {
                request: async () => ({
                    headers: { 'content-type': 'text/event-stream' },
                    data: makeStream([
                        'id: 1\nevent: progress\ndata: Starting import\n\n',
                        'id: 2\nevent: error\ndata: Line one\ndata: Line two\n\n'
                    ])
                })
            }
        });
        await assert.rejects(multiLineSseClient.postConfig('{}', null, null), /Line one\nLine two/);

        const jsonStreamErrorClient = connectedClient({
            client: {
                request: async () => ({
                    headers: { 'content-type': 'application/json' },
                    data: makeStream(['{"status":"error","message":"Bad JSON payload"}'])
                })
            }
        });
        await assert.rejects(jsonStreamErrorClient.postConfig('', null, null), /Bad JSON payload/);

        const transportErrorClient = connectedClient({
            client: {
                request: async () => ({
                    headers: { 'content-type': 'text/event-stream' },
                    data: makeStream(['id: 1\nevent: progress\ndata: Starting import\n\n'], new Error('socket hang up'))
                })
            }
        });
        await assert.rejects(
            transportErrorClient.postConfig('{}', null, null),
            (err) => err instanceof Error && /socket hang up/.test(err.message)
        );
    });

    it('routes getFormNames, getForm, and postForm to script/naviam.autoscript.library/forms*', async () => {
        const requests = [];
        const client = connectedClient({
            client: {
                request: async (options) => {
                    requests.push(options);
                    if (options.method === 'GET' && options.url === 'script/naviam.autoscript.library/forms') {
                        return { data: { status: 'success', inspectionForms: [{ id: 42, name: 'Safety' }] } };
                    }
                    if (options.method === 'GET' && options.url === 'script/naviam.autoscript.library/forms/42') {
                        return { data: { status: 'success', form: { name: 'Safety' } } };
                    }
                    return { data: { status: 'success', outcome: 'created' } };
                }
            }
        });

        assert.deepStrictEqual(await client.getFormNames(), [{ id: 42, name: 'Safety' }]);
        assert.deepStrictEqual(await client.getForm(42), { name: 'Safety' });
        const deployed = await client.postForm({ name: 'Safety' }, { report() {} }, { createOnly: true });
        assert.strictEqual(deployed.outcome, 'created');
        assert.deepStrictEqual(
            requests.map((r) => [r.method, r.url, r.params]),
            [
                ['GET', 'script/naviam.autoscript.library/forms', undefined],
                ['GET', 'script/naviam.autoscript.library/forms/42', undefined],
                ['POST', 'script/naviam.autoscript.library/forms', { createOnly: 'true' }]
            ]
        );
    });

    it('routes getReportNames, getReport, and postReport to script/naviam.autoscript.library/reports*', async () => {
        const requests = [];
        const client = connectedClient({
            client: {
                request: async (options) => {
                    requests.push(options);
                    if (options.method === 'GET' && options.url === 'script/naviam.autoscript.library/reports') {
                        return { data: { status: 'success', reports: [{ reportId: 9, reportName: 'woprint.rptdesign' }] } };
                    }
                    if (options.method === 'GET' && options.url === 'script/naviam.autoscript.library/reports/9') {
                        return { data: { status: 'success', report: { reportName: 'woprint.rptdesign' } } };
                    }
                    return { data: { status: 'success', outcome: 'created' } };
                }
            }
        });

        assert.deepStrictEqual(await client.getReportNames(), [{ reportId: 9, reportName: 'woprint.rptdesign' }]);
        assert.deepStrictEqual(await client.getReport(9), { reportName: 'woprint.rptdesign' });
        const deployed = await client.postReport('{}', { report() {} }, 'woprint.rptdesign', { createOnly: true });
        assert.strictEqual(deployed.outcome, 'created');
        assert.deepStrictEqual(
            requests.map((r) => [r.method, r.url, r.params]),
            [
                ['GET', 'script/naviam.autoscript.library/reports', undefined],
                ['GET', 'script/naviam.autoscript.library/reports/9', undefined],
                ['POST', 'script/naviam.autoscript.library/reports', { createOnly: 'true' }]
            ]
        );
    });

    it('routes getAllScreenNames, getScreen, and postScreen to script/naviam.autoscript.library/screens* and retires NAVIAM.AUTOSCRIPT.SCREENS', async () => {
        assert.ok(MaximoClient.RETIRED_SCRIPTS.includes('NAVIAM.AUTOSCRIPT.SCREENS'));
        const requests = [];
        const client = connectedClient({
            client: {
                request: async (options) => {
                    requests.push(options);
                    if (options.method === 'GET' && options.url === 'script/naviam.autoscript.library/screens') {
                        return { data: { status: 'success', screenNames: [{ label: 'WOTRACK', description: 'Work Order Tracking' }] } };
                    }
                    if (options.method === 'GET' && options.url === 'script/naviam.autoscript.library/screens/WOTRACK%2BCUST') {
                        return { data: { status: 'success', presentation: '<presentation id="WOTRACK+CUST"/>' } };
                    }
                    return { data: { status: 'success', outcome: 'created' } };
                }
            }
        });

        assert.deepStrictEqual(await client.getAllScreenNames(), [{ label: 'WOTRACK', description: 'Work Order Tracking' }]);
        assert.deepStrictEqual(await client.getScreen('WOTRACK+CUST'), {
            status: 'success',
            presentation: '<presentation id="WOTRACK+CUST"/>'
        });
        const deployed = await client.postScreen('<presentation id="WOTRACK+CUST"/>', { report() {} }, 'wotrack.xml', { createOnly: true });
        assert.strictEqual(deployed.outcome, 'created');
        assert.deepStrictEqual(
            requests.map((r) => [r.method, r.url, r.params]),
            [
                ['GET', 'script/naviam.autoscript.library/screens', undefined],
                ['GET', 'script/naviam.autoscript.library/screens/WOTRACK%2BCUST', undefined],
                ['POST', 'script/naviam.autoscript.library/screens', { createOnly: 'true' }]
            ]
        );
    });

    it('routes getObjectList and getObjectDetail to script/naviam.autoscript.library/config/:type[/:id] and retires NAVIAM.AUTOSCRIPT.OBJECTS', async () => {
        assert.ok(MaximoClient.RETIRED_SCRIPTS.includes('NAVIAM.AUTOSCRIPT.OBJECTS'));
        const requests = [];
        const client = connectedClient({
            client: {
                request: async (options) => {
                    requests.push(options);
                    if (options.method === 'GET' && options.url === 'script/naviam.autoscript.library/config/crontasks') {
                        return { data: { status: 'success', data: [{ id: 42, label: 'TESTCRON', description: 'Test Cron' }] } };
                    }
                    if (options.method === 'GET' && options.url === 'script/naviam.autoscript.library/config/crontasks/42') {
                        return { data: { status: 'success', data: { name: 'TESTCRON' } } };
                    }
                    throw new Error('Unexpected request: ' + options.url);
                }
            }
        });

        assert.deepStrictEqual(await client.getObjectList('cronTasks'), [{ id: 42, label: 'TESTCRON', description: 'Test Cron' }]);
        assert.deepStrictEqual(await client.getObjectDetail('cronTasks', 42), { name: 'TESTCRON' });
        assert.deepStrictEqual(
            requests.map((r) => [r.method, r.url, r.params]),
            [
                ['GET', 'script/naviam.autoscript.library/config/crontasks', undefined],
                ['GET', 'script/naviam.autoscript.library/config/crontasks/42', undefined]
            ]
        );
    });

    it('routes getScript to script/naviam.autoscript.library/scripts/:name', async () => {
        assert.ok(MaximoClient.RETIRED_SCRIPTS.includes('NAVIAM.AUTOSCRIPT.EXTRACT'));
        const requests = [];
        const client = new MaximoClient(new MaximoConfig({ host: 'maximo.example.com', resourcesDir: os.tmpdir() }));
        client._isConnected = true;
        client.client = {
            request: async (options) => {
                requests.push(options);
                return { data: { status: 'success', script: 'main();', scriptLanguage: 'javascript' } };
            }
        };

        assert.deepStrictEqual(await client.getScript('MY SCRIPT'), {
            status: 'success',
            script: 'main();',
            scriptLanguage: 'javascript'
        });
        assert.deepStrictEqual(
            requests.map((r) => [r.method, r.url]),
            [['GET', 'script/naviam.autoscript.library/scripts/MY%20SCRIPT']]
        );
    });

    it('routes getScriptSource, postDeployScript, and postScript to script/naviam.autoscript.library/scripts* and polls/cancels against script/naviam.autoscript.legacy', async () => {
        assert.ok(MaximoClient.RETIRED_SCRIPTS.includes('NAVIAM.AUTOSCRIPT.DEPLOY'));
        assert.ok(MaximoClient.RETIRED_SCRIPTS.includes('NAVIAM.AUTOSCRIPT.STORE'));
        assert.strictEqual(new MaximoConfig({ host: 'maximo.example.com', resourcesDir: os.tmpdir() }).compatibilityMode, false);

        const requests = [];
        let cancelHandler;
        const client = new MaximoClient(
            new MaximoConfig({ host: 'maximo.example.com', compatibilityMode: true, resourcesDir: os.tmpdir() })
        );
        client._isConnected = true;
        client.client = {
            request: async (options) => {
                requests.push(options);
                if (options.url === 'script/naviam.autoscript.library/scripts/source') {
                    return { data: { status: 'success', source: 'print(1)' } };
                }
                if (options.url === 'script/naviam.autoscript.library/scripts/run') {
                    return { data: { status: 'success', executed: true } };
                }
                if (options.url === 'script/naviam.autoscript.library/scripts') {
                    return { data: { status: 'success', scriptName: 'TEST', outcome: 'created', deployid: 99 } };
                }
                if (options.url === 'script/naviam.autoscript.legacy' && options.method === 'GET') {
                    if (cancelHandler) {
                        await cancelHandler();
                        cancelHandler = null;
                    }
                    return { data: { status: 'success', deploying: false } };
                }
                if (options.url === 'script/naviam.autoscript.legacy' && options.method === 'PUT') {
                    return { data: { status: 'success', deploying: false } };
                }
                throw new Error('Unexpected request: ' + options.method + ' ' + options.url);
            }
        };

        const src = await client.getScriptSource('print(1)', { report() {} }, 'sample.py');
        assert.strictEqual(src.source, 'print(1)');

        const runRes = await client.postDeployScript('print(1)', 'oneoff.py');
        assert.strictEqual(runRes.executed, true);

        const cancelToken = {
            onCancellationRequested: (fn) => {
                cancelHandler = fn;
            }
        };
        const deployRes = await client.postScript('main();', { report() {} }, 'sample.js', undefined, cancelToken, { createOnly: true });
        assert.strictEqual(deployRes.status, 'success');

        assert.deepStrictEqual(
            requests.map((r) => [r.method, r.url, r.params]),
            [
                ['POST', 'script/naviam.autoscript.library/scripts/source', { language: 'python' }],
                ['POST', 'script/naviam.autoscript.library/scripts/run', { language: 'python', compatibilityMode: 'true' }],
                ['POST', 'script/naviam.autoscript.library/scripts', { createOnly: 'true', compatibilityMode: 'true' }],
                ['GET', 'script/naviam.autoscript.legacy', { deployId: 99 }],
                ['PUT', 'script/naviam.autoscript.legacy', { deployId: 99, cancel: 'true' }]
            ]
        );
    });

    it('postDeployScript leaves compatibilityMode off by default unless configured or passed explicitly', async () => {
        const requests = [];
        const client = connectedClient({
            client: {
                request: async (options) => {
                    requests.push(options);
                    return { data: { status: 'success', scriptName: 'ONEOFF', executed: true } };
                }
            }
        });

        await client.postDeployScript('main();', 'oneoff.js');
        await client.postDeployScript('main();', 'oneoff.js', { compatibilityMode: true });

        assert.deepStrictEqual(
            requests.map((r) => r.params),
            [undefined, { compatibilityMode: 'true' }]
        );
    });

    it('reads requiredScriptVersion from MDT package.json rather than process.cwd()/package.json', () => {
        const tmpWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), 'mdt-libver-'));
        const resDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdt-res-'));
        fs.writeFileSync(path.join(tmpWorkspace, 'package.json'), JSON.stringify({ name: 'user-workspace', version: '99.88.77' }));

        const previousCwd = process.cwd();
        try {
            process.chdir(tmpWorkspace);
            const client = new MaximoClient(
                new MaximoConfig({
                    host: 'localhost',
                    port: 9080,
                    apiKey: 'test-key',
                    resourcesDir: resDir
                })
            );
            assert.strictEqual(client.requiredScriptVersion, pkg.version);
        } finally {
            process.chdir(previousCwd);
            fs.rmSync(tmpWorkspace, { recursive: true, force: true });
            fs.rmSync(resDir, { recursive: true, force: true });
        }
    });
});
