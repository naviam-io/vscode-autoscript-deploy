import { describe, it } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { ZipArchive } from 'archiver';
import { parseStringPromise } from 'xml2js';

import { writeMetaData, writeResources } from '../../../src/core/extract/extract-reports.js';

async function createZipBase64(entries) {
    return await new Promise((resolve, reject) => {
        const chunks = [];
        const out = new PassThrough();
        out.on('data', (chunk) => chunks.push(chunk));
        out.on('end', () => resolve(Buffer.concat(chunks).toString('base64')));
        out.on('error', reject);

        const archive = new ZipArchive({ zlib: { level: 9 } });
        archive.on('error', reject);
        archive.pipe(out);
        for (const [name, content] of Object.entries(entries)) {
            archive.append(content, { name });
        }
        archive.finalize();
    });
}

describe('extract-reports writeMetaData and writeResources', () => {
    it('writes numeric displayorder and paramcolumns and writes hidden once per parameter', async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'extract-reports-meta-'));
        try {
            fs.mkdirSync(path.join(dir, 'WOTRACK'), { recursive: true });
            await writeMetaData(
                {
                    reportName: 'wo_summary.rptdesign',
                    description: 'WO Summary',
                    reportFolder: 'WOTRACK',
                    appName: 'WOTRACK',
                    directPrintLocation: 'NONE',
                    directPrint: false,
                    browserViewLocation: 'ALL',
                    browserView: true,
                    printWithAttachmentsLocation: 'NONE',
                    printWithAttachments: false,
                    toolbarSequence: 2,
                    noRequestPage: false,
                    detail: true,
                    recordLimit: 50,
                    priority: 1,
                    scheduleOnly: false,
                    toolbarLocation: 'MAIN',
                    useWhereWithParam: true,
                    displayOrder: '5',
                    paramColumns: '3',
                    parameters: [
                        {
                            parameterName: 'siteid',
                            attributeName: 'SITEID',
                            defaultValue: 'BEDFORD',
                            labelOverride: 'Site',
                            lookupName: 'SITE',
                            hidden: true,
                            operator: '=',
                            multiLookup: false,
                            required: true,
                            sequence: 1
                        }
                    ]
                },
                dir
            );

            const xml = fs.readFileSync(path.join(dir, 'WOTRACK', 'reports.xml'), 'utf8');
            const parsed = await parseStringPromise(xml);
            const reportNode = parsed.reports.report[0];
            const reportAttrs = Object.fromEntries(reportNode.attribute.map((a) => [a.$.name, a._]));

            assert.strictEqual(reportAttrs.displayorder, '5');
            assert.strictEqual(reportAttrs.displayOrder, undefined);
            assert.strictEqual(reportAttrs.paramcolumns, '3');
            assert.strictEqual(reportAttrs.ql, '1');
            assert.strictEqual(reportAttrs.dp, '0');
            assert.strictEqual(reportAttrs.pad, '0');

            const firstParamAttrs = reportNode.parameters[0].parameter[0].attribute;
            const hiddenAttrs = firstParamAttrs.filter((a) => a.$.name === 'hidden');
            assert.strictEqual(hiddenAttrs.length, 1);
            assert.strictEqual(hiddenAttrs[0]._, '1');
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    it('awaits every extracted file stream in writeResources before resolving', async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'extract-reports-res-'));
        try {
            const resources = await createZipBase64({
                'wo_summary.properties': 'title=Summary\n'.repeat(500),
                'wo_summary_nl.properties': 'title=Overzicht\n'.repeat(500),
                'sub/logo.txt': 'logo-bytes\n'.repeat(500)
            });

            await writeResources(
                {
                    reportName: 'wo_summary.rptdesign',
                    reportFolder: 'WOTRACK',
                    resources
                },
                dir
            );

            const outDir = path.join(dir, 'WOTRACK', 'wo_summary');
            assert.strictEqual(fs.readFileSync(path.join(outDir, 'wo_summary.properties'), 'utf8'), 'title=Summary\n'.repeat(500));
            assert.strictEqual(fs.readFileSync(path.join(outDir, 'wo_summary_nl.properties'), 'utf8'), 'title=Overzicht\n'.repeat(500));
            assert.strictEqual(fs.readFileSync(path.join(outDir, 'sub', 'logo.txt'), 'utf8'), 'logo-bytes\n'.repeat(500));
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });
});
