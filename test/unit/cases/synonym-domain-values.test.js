/*
 * Unit tests for deploying the values of a synonym domain against a mock SYNONYMDOMAIN relationship
 * set whose reset() discards unsaved rows, as Maximo's does.
 *
 *   npm run test:unit
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';

import { loadScriptFunctions } from '../harness.js';

const { applySynonymDomain } = loadScriptFunctions(
    'resources/naviam.autoscript.library.js',
    [
        'applySynonymDomain',
        'synonymKey',
        'synonymKeyOf',
        'deleteSynonym',
        'isCannotDeleteMaxValueError',
        'setDefaults',
        'replaceSynonymValueConditions',
        'clearOtherSynonymDefaults',
        'recordsByKey',
        'newStringMap'
    ],
    {
        setValue: (mbo, attribute, value) => {
            if (value !== undefined) mbo.fields[attribute] = value;
        },
        applyValueConditions: () => {}
    }
);

function synonym(fields, added) {
    const mbo = {
        fields: Object.assign({ ORGID: '', SITEID: '' }, fields),
        added: !!added,
        deleted: false,
        getString: (attribute) => (mbo.fields[attribute] === null || mbo.fields[attribute] === undefined ? '' : String(mbo.fields[attribute])),
        getBoolean: (attribute) => !!mbo.fields[attribute],
        getMboValue: () => ({ isReadOnly: () => false }),
        getMboSet: () => ({ deleteAll: () => {} }),
        toBeAdded: () => mbo.added,
        toBeDeleted: () => mbo.deleted,
        delete: () => {
            mbo.deleted = true;
        }
    };
    return mbo;
}

function synonymSet(rows) {
    let position = -1;
    const set = {
        rows,
        moveFirst: () => set.moveTo((position = 0)),
        moveNext: () => set.moveTo(++position),
        moveTo: (index) => set.rows[index] || null,
        add: () => {
            const mbo = synonym({}, true);
            set.rows.push(mbo);
            return mbo;
        },
        reset: () => {
            set.rows = set.rows.filter((mbo) => !mbo.added);
        },
        setUserWhere: () => {}
    };
    return set;
}

function deploy(rows, values) {
    const set = synonymSet(rows);
    applySynonymDomain({ getMboSet: () => set }, { domainId: 'INSPFIELDTYPE', synonymDomain: values });
    return set.rows.filter((mbo) => !mbo.deleted).map((mbo) => mbo.fields);
}

describe('synonym domain deploy', () => {
    const ibm = () => synonym({ VALUE: 'TR', MAXVALUE: 'TR', DEFAULTS: true, DESCRIPTION: 'Text' });

    it('adds every new value of the same internal value, keeping the default row', () => {
        const kept = deploy(
            [ibm()],
            [
                { value: 'TR', maxValue: 'TR', defaults: true },
                { value: 'NVVALEXPR', maxValue: 'TR', defaults: false, description: 'Expression' },
                { value: 'NVVALLIST', maxValue: 'TR', defaults: false, description: 'List' }
            ]
        );
        assert.deepEqual(
            kept.map((fields) => fields.VALUE),
            ['TR', 'NVVALEXPR', 'NVVALLIST']
        );
    });

    it('updates a declared value in place and deletes an undeclared non-default value', () => {
        const existing = synonym({ VALUE: 'NVVALEXPR', MAXVALUE: 'TR', DEFAULTS: false, DESCRIPTION: 'Old' });
        const undeclared = synonym({ VALUE: 'OTHER', MAXVALUE: 'TR', DEFAULTS: false });
        const kept = deploy([ibm(), existing, undeclared], [{ value: 'NVVALEXPR', maxValue: 'TR', defaults: false, description: 'New' }]);

        assert.deepEqual(
            kept.map((fields) => fields.VALUE),
            ['TR', 'NVVALEXPR']
        );
        assert.equal(existing.fields.DESCRIPTION, 'New');
        assert.equal(existing.deleted, false);
        assert.equal(undeclared.deleted, true);
    });

    it('makes a declared default the only default of its internal value', () => {
        const kept = deploy([ibm()], [{ value: 'NVVALEXPR', maxValue: 'TR', defaults: true }]);
        assert.deepEqual(
            kept.map((fields) => [fields.VALUE, fields.DEFAULTS]),
            [
                ['TR', false],
                ['NVVALEXPR', true]
            ]
        );
    });
});
