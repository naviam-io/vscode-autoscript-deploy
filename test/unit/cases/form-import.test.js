/*
 * Unit tests for inspection form deployment and extraction in NAVIAM.AUTOSCRIPT.LIBRARY.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';
import { loadLibrary } from '../harness.js';

function makeSet(rows = []) {
    let cursor = -1;
    const added = [];
    return {
        where: null,
        saved: false,
        closed: false,
        added,
        setWhere(w) {
            this.where = w;
        },
        setOrderBy() {},
        reset() {
            cursor = -1;
        },
        isEmpty() {
            return rows.length === 0;
        },
        getMbo(i) {
            return rows[i] || null;
        },
        getMboForUniqueId(id) {
            return rows.find((r) => String(r._id) === String(id)) || null;
        },
        moveFirst() {
            cursor = 0;
            return rows[0] || null;
        },
        moveNext() {
            cursor += 1;
            return rows[cursor] || null;
        },
        deleteAll() {
            rows.length = 0;
        },
        add() {
            const row = makeMbo('ADDED', {});
            added.push(row);
            return row;
        },
        save() {
            this.saved = true;
        },
        cleanup() {},
        close() {
            this.closed = true;
        }
    };
}

function makeMbo(mboName, fields = {}, childSets = {}) {
    const writes = {};
    return {
        _id: fields._id ?? 1,
        writes,
        getName: () => mboName,
        getUniqueIDValue: () => fields._id ?? 1,
        isNull: (attr) => fields[attr] === undefined || fields[attr] === null,
        getString: (attr) => (fields[attr] === undefined || fields[attr] === null ? '' : String(fields[attr])),
        getInt: (attr) => Number(fields[attr] || 0),
        getDouble: (attr) => Number(fields[attr] || 0),
        getBoolean: (attr) => Boolean(fields[attr]),
        getBytes: (attr) => fields[attr],
        setValue: (attr, val) => {
            writes[attr] = val;
            fields[attr] = val;
        },
        setValueNull: (attr) => {
            writes[attr] = null;
            fields[attr] = null;
        },
        getMboSet: (rel) => {
            if (!childSets[rel]) {
                childSets[rel] = makeSet([]);
            }
            return childSets[rel];
        }
    };
}

function SqlFormat(where) {
    this.where = where;
    this.bound = [];
    this.setObject = (idx, obj, attr, val) => this.bound.push(val);
    this.format = () => this.where + (this.bound.length ? ' [' + this.bound.join(',') + ']' : '');
}

function javaWith(types) {
    return { type: (name) => types[name] || function () {} };
}

describe('inspection forms in NAVIAM.AUTOSCRIPT.LIBRARY', () => {
    it('queries translated INSPECTFORMSTATUS synonyms and sets AUDIOCACHEFBACK on inspFieldOption during deployForm', () => {
        const synonyms = {
            ACTIVE: "'ACTIVE'",
            INACTIVE: "'INACTIVE'",
            DRAFT: "'DRAFT','CONCEPT'",
            PNDREV: "'PNDREV'"
        };
        const seenWheres = [];
        const optionSets = [];
        const questionSets = [];

        const formSet = makeSet([]);
        const origSetWhere = formSet.setWhere.bind(formSet);
        formSet.setWhere = (w) => {
            seenWheres.push(w);
            origSetWhere(w);
        };
        formSet.add = () => {
            const qSet = makeSet([]);
            qSet.add = () => {
                const fSet = makeSet([]);
                fSet.add = () => {
                    const oSet = makeSet([]);
                    optionSets.push(oSet);
                    return makeMbo('INSPFIELD', { INSPFIELDNUM: 'F1' }, { INSPFIELDOPTION: oSet });
                };
                const qMbo = makeMbo('INSPQUESTION', { INSPQUESTIONNUM: 'Q1' }, { INSPFIELD: fSet });
                questionSets.push(qMbo);
                return qMbo;
            };
            return makeMbo(
                'INSPECTIONFORM',
                { INSPFORMNUM: '1001', REVISION: 1 },
                {
                    INSPQUESTION: qSet,
                    $inspcascadeoption: makeSet([]),
                    INSPFORMSCRIPT: makeSet([])
                }
            );
        };

        const mxServer = {
            getMaximoDD: () => ({
                getTranslator: () => ({
                    toExternalList: (domain, val) => (domain === 'INSPECTFORMSTATUS' ? synonyms[val] : assert.fail(domain))
                }),
                getMboSetInfo: () => ({
                    getMboValueInfo: () => ({}),
                    getAttribute: () => ({})
                })
            }),
            getMboSet: (name) => {
                if (name === 'INSPECTIONFORM') {
                    return formSet;
                }
                return makeSet([]);
            }
        };

        const Base64 = {
            getDecoder: () => ({ decode: (b64) => `decoded:${b64}` }),
            getEncoder: () => ({ encodeToString: (bytes) => `b64:${bytes}` })
        };

        const lib = loadLibrary({
            Java: javaWith({
                'psdi.server.MXServer': { getMXServer: () => mxServer },
                'psdi.mbo.SqlFormat': SqlFormat,
                'java.util.Base64': Base64
            }),
            userInfo: { getInsertSite: () => 'BEDFORD' }
        });

        const outcome = lib.deployForm({
            name: 'Pump Check',
            type: 'CONDITION',
            questions: [
                {
                    inspquestionnum: 'OLDQ1',
                    description: 'Check pressure',
                    fields: [
                        {
                            inspfieldnum: 'OLDF1',
                            fieldtype: 'SO',
                            description: 'Gauge ok?',
                            options: [
                                {
                                    description: 'Yes',
                                    sequence: 1,
                                    audiocachefback: 'YXVkaW8='
                                }
                            ]
                        }
                    ]
                }
            ]
        });

        assert.strictEqual(outcome, 'created');
        assert.ok(
            seenWheres.some((w) => w.includes("'PNDREV', 'DRAFT','CONCEPT'")),
            `expected translated DRAFT/PNDREV statuses in ${JSON.stringify(seenWheres)}`
        );
        assert.strictEqual(questionSets[0].writes.AUDIOCACHEFBACK, undefined, 'AUDIOCACHEFBACK must not be set on INSPQUESTION');
        assert.strictEqual(optionSets[0].added[0].writes.AUDIOCACHEFBACK, 'decoded:YXVkaW8=');
    });

    it('exports all INSPFORMSCRIPT rows, encodes audio caches to strings on the right objects, and preserves null NUMBER1/NUMBER2', () => {
        const ddChecks = [];
        const optionMbo = makeMbo('INSPFIELDOPTION', {
            INSPFIELDNUM: 'F1',
            INSPQUESTIONNUM: 'Q1',
            INSPFORMNUM: '1001',
            DESCRIPTION: 'Fail',
            SEQUENCE: 1,
            INSPECTORFEEDBACK: 'Check valve',
            REQUIREACTION: true,
            COLOR: 'RED',
            ICON: 'warn',
            AUDIOCACHEFBACK: 'bytes-fback'
        });
        const cascadeMbo = makeMbo('INSPCASCADEOPTION', {
            INSPCASCADEOPTIONNUM: 'C1',
            INSPFORMNUM: '1001',
            SRCQUESTION: 'Q1',
            SRCFIELD: 'F1',
            SRCTXTRESPONSE: 'Fail',
            TGTQUESTION: 'Q2',
            TGTFIELD: 'F2',
            VISIBLE: true,
            REQUIRED: false,
            INSPECTORFEEDBACK: '',
            SHOWMESSAGE: false,
            OPERATOR1: null,
            OPERATOR2: null,
            NUMBER1: null,
            NUMBER2: 42.5,
            REQUIREACTION: false
        });
        const fieldMbo = makeMbo(
            'INSPFIELD',
            {
                INSPFIELDNUM: 'F1',
                INSPQUESTIONNUM: 'Q1',
                INSPFORMNUM: '1001',
                FIELDTYPE: 'SO',
                DESCRIPTION: 'Valve',
                SEQUENCE: 1,
                REQUIRED: true,
                AUDIOCACHEFIELD: 'bytes-field',
                AUDIOCACHEOPTION: 'bytes-opt',
                VISIBLE: true
            },
            {
                INSPFIELDOPTION: makeSet([optionMbo]),
                INSPCASCADEOPTIONSRC: makeSet([cascadeMbo])
            }
        );
        const questionMbo = makeMbo(
            'INSPQUESTION',
            {
                INSPQUESTIONNUM: 'Q1',
                INSPFORMNUM: '1001',
                DESCRIPTION: 'Inspect valve',
                SEQUENCE: 1,
                GROUPSEQ: 1.0,
                REQUIRED: true,
                AUDIOCACHEQUESTION: 'bytes-q'
            },
            { INSPFIELD: makeSet([fieldMbo]) }
        );
        const script1 = makeMbo('INSPFORMSCRIPT', { INSPFORMNUM: '1001', AUTOSCRIPT: 'SCRIPT.ONE', SEQUENCE: 1 });
        const script2 = makeMbo('INSPFORMSCRIPT', { INSPFORMNUM: '1001', AUTOSCRIPT: 'SCRIPT.TWO', SEQUENCE: 2 });
        const formMbo = makeMbo(
            'INSPECTIONFORM',
            {
                _id: 77,
                INSPFORMNUM: '1001',
                REVISION: 2,
                NAME: 'Valve Inspection',
                TYPE: 'CONDITION',
                READCONFIRMATION: false,
                AUDIOGUIDED: true,
                AUDIOCACHEFORM: 'bytes-form'
            },
            {
                INSPQUESTION: makeSet([questionMbo]),
                INSPFORMSCRIPT: makeSet([script1, script2])
            }
        );

        const formSet = makeSet([formMbo]);
        const mxServer = {
            getMaximoDD: () => ({
                getMboSetInfo: (obj) => ({
                    getAttribute: (attr) => {
                        ddChecks.push(`${obj}.${attr}`);
                        return {};
                    },
                    getMboValueInfo: (attr) => {
                        ddChecks.push(`${obj}.${attr}`);
                        return {};
                    }
                })
            }),
            getMboSet: () => formSet
        };
        const Base64 = {
            getEncoder: () => ({
                encodeToString: (bytes) => `b64:${bytes}`,
                encode: () => assert.fail('Base64.Encoder.encode returns byte[], must use encodeToString')
            })
        };

        const lib = loadLibrary({
            Java: javaWith({
                'psdi.server.MXServer': { getMXServer: () => mxServer },
                'psdi.util.Version': { getProductVersion: () => '9.0.0' },
                'java.util.Base64': Base64
            }),
            userInfo: {}
        });

        const extracted = lib.extractForm(77);
        assert.strictEqual(extracted.inspformnum, '1001');
        assert.strictEqual(extracted.audiocacheform, 'b64:bytes-form');
        assert.ok(ddChecks.includes('INSPECTIONFORM.AUDIOCACHEFORM'), `expected INSPECTIONFORM.AUDIOCACHEFORM check in ${ddChecks}`);
        assert.ok(!ddChecks.includes('INSPQUESTION.AUDIOCACHEFORM'));

        assert.strictEqual(extracted.questions[0].audiocachequestion, 'b64:bytes-q');
        assert.strictEqual(extracted.questions[0].audiocachefield, undefined);
        assert.strictEqual(extracted.questions[0].audiocacheoption, undefined);
        assert.strictEqual(extracted.questions[0].audiocachefback, undefined);

        assert.strictEqual(extracted.questions[0].fields[0].audiocachefield, 'b64:bytes-field');
        assert.strictEqual(extracted.questions[0].fields[0].audiocacheoption, 'b64:bytes-opt');
        assert.strictEqual(extracted.questions[0].fields[0].options[0].audiocachefback, 'b64:bytes-fback');

        assert.strictEqual(extracted.cascadeoptions[0].number1, null);
        assert.strictEqual(extracted.cascadeoptions[0].number2, 42.5);

        assert.deepStrictEqual(extracted.scripts, [
            { inspformnum: '1001', autoscript: 'SCRIPT.ONE', sequence: 1 },
            { inspformnum: '1001', autoscript: 'SCRIPT.TWO', sequence: 2 }
        ]);
        assert.strictEqual(formSet.closed, true);
    });
});

