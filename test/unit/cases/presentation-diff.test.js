/*
 * Unit tests for the presentation diff: every generated change list is checked by the library's
 * validation and replayed through its delta engine, which must turn the baseline into the current
 * screen definition.
 *
 *   npm run package:library && npm run test:unit
 */
import fs from 'fs';
import path from 'path';
import { describe, it } from 'node:test';
import assert from 'node:assert';

import { REPO_ROOT, loadScriptFunctions } from '../harness.js';
import { MODEL_FUNCTIONS } from './presentations-model.test.js';
import { createTree } from '../support/presentation-tree.js';
import { diffPresentation, parsePresentation } from '../../../src/core/extract/presentation-diff.js';

const { MaximoPresentation, applyPresentationChanges, indexPresentation } = loadScriptFunctions(
    'resources/naviam.autoscript.library.js',
    MODEL_FUNCTIONS.concat([
        'applyPresentationChanges',
        'visitPresentationElements',
        'visitPresentationDefinitions',
        'indexPresentation',
        'indexPresentationElements',
        'detachPresentationElement',
        'findPresentationElement',
        'resolvePresentationReference',
        'resolvePresentationAnchor',
        'placePresentationElement',
        'isPresentationDescendant',
        'buildPresentationElement',
        'addPresentationElement',
        'modifyPresentationElement',
        'movePresentationElement',
        'removePresentationElement'
    ]),
    {}
);

const fixture = (name) => parsePresentation(fs.readFileSync(path.join(REPO_ROOT, 'test', 'unit', 'fixtures', 'presentations', name + '.xml'), 'utf8'));
const STARTCNTR = await fixture('STARTCNTR');
const TOOLBOX = await fixture('TOOLBOX');
const shape = (node) => ({ name: node.name, attributes: node.attributes, children: node.children.map(shape) });

function clone(node, parent = null) {
    const copy = { name: node.name, attributes: { ...node.attributes }, children: [], parent };
    copy.children = node.children.map((child) => clone(child, copy));
    return copy;
}

function apply(root, changes) {
    const copy = clone(root);
    if (changes.length > 0) {
        new MaximoPresentation({ app: 'STARTCNTR', changes: JSON.parse(JSON.stringify(changes)) });
        applyPresentationChanges(indexPresentation(createTree(copy)), 'STARTCNTR', JSON.parse(JSON.stringify(changes)));
    }
    return copy;
}

/** Diffs baseline against current both ways and checks each result replays exactly. */
function assertReplays(baseline, current) {
    const forward = diffPresentation(baseline, current);
    assert.deepStrictEqual(shape(apply(baseline, forward)), shape(current));
    assert.deepStrictEqual(shape(apply(current, diffPresentation(current, baseline))), shape(baseline));
    return forward;
}

const ref = (name, id) => ({ name, id });
const col = (n) => ref('tablecol', 'displaysettings_col' + n);

const EDITS = {
    'attribute set and unset, on the root too': [
        { modify: ref('presentation', 'startcntr'), set: { version: '9.0.0.0' }, unset: ['trackrecent'] },
        { modify: ref('hyperlink', 'stdsslink'), set: { label: 'Standard', newattr: 'x' }, unset: ['hidewhen'] }
    ],
    'reversed list': [2, 3, 4].map((n) => ({ move: col(n), before: col(1) })).reverse(),
    'whole subtree added and removed': [
        { add: { name: 'section', id: 'nv_sec', children: [{ name: 'textbox', id: 'nv_txt', dataattribute: 'x' }] }, after: ref('startcenter', 'scportlets') },
        { remove: ref('dialog', 'rsdisplay') }
    ],
    'kept controls moved into a new node': [
        { add: { name: 'section', id: 'nv_sec', label: 'NV', children: [{ name: 'statictext', id: 'nv_txt' }] }, into: ref('clientarea', 'clientarea') },
        { move: ref('section', 'switchss_section'), into: ref('section', 'nv_sec') },
        { move: ref('startcenter', 'scportlets'), after: ref('statictext', 'nv_txt') }
    ],
    'controls moved out of a removed container': [
        { move: ref('hyperlink', 'mobsslink'), before: ref('startcenter', 'scportlets') },
        { move: ref('hyperlink', 'stdsslink'), into: ref('dialog', 'rsdisplay') },
        { remove: ref('section', 'switchss_section') }
    ],
    'an id that changes element': [
        { remove: ref('combobox', 'rsdisplay_section_row1_col2_1') },
        { add: { name: 'textbox', id: 'rsdisplay_section_row1_col2_1', dataattribute: 'charttype' }, after: ref('checkbox', 'rsdisplay_section_row1_col1_1') }
    ],
    'a container that changes element, with its children': [
        { move: ref('textbox', 'rsdisplay_section_row1_col3_1'), before: ref('section', 'rsdisplay_section') },
        { remove: ref('section', 'rsdisplay_section') },
        {
            add: { name: 'sectioncol', id: 'rsdisplay_section', children: [{ name: 'checkbox', id: 'rsdisplay_section_row1_col1_1', dataattribute: 'showchart' }] },
            after: ref('textbox', 'rsdisplay_section_row1_col3_1')
        }
    ],
    'a parent and child swapped': [
        { move: ref('checkbox', 'displaysettings_col2_chb'), after: col(1) },
        { move: col(2), into: ref('checkbox', 'displaysettings_col2_chb') }
    ],
    'controls moved between dialogs': [
        { move: ref('buttongroup', 'rsdisplay_btn_1'), into: ref('dialog', 'modifytemplate') },
        { remove: ref('buttongroup', 'modifytemplate_btn_1') },
        { move: ref('section', 'rsdisplay_section'), into: ref('dialog', 'displaysettings') }
    ]
};

describe('diffPresentation', () => {
    it('returns no changes for identical screen definitions', () => {
        assert.deepStrictEqual(diffPresentation(STARTCNTR, clone(STARTCNTR)), []);
    });

    it('moves a dragged control once, not every control it passed', () => {
        const drag = [{ move: col(4), before: col(1) }];
        assert.deepStrictEqual(assertReplays(STARTCNTR, apply(STARTCNTR, drag)), drag);
    });

    for (const [name, edit] of Object.entries(EDITS)) {
        it(`replays ${name}, both ways`, () => {
            assertReplays(STARTCNTR, apply(STARTCNTR, edit));
        });
    }

    it('rejects a baseline of another screen definition', () => {
        assert.throws(
            () => diffPresentation(STARTCNTR, TOOLBOX),
            { message: 'The baseline is the presentation startcntr, not the systemlib toolbox.' }
        );
    });

    it('rejects an id that is not unique', () => {
        assert.throws(() => diffPresentation(TOOLBOX, TOOLBOX), { message: /^The id \w+ is not unique in the baseline\.$/ });
    });

    it('rejects an element without an id', async () => {
        const current = await parsePresentation('<presentation id="startcntr"><page/></presentation>');
        assert.throws(() => diffPresentation(clone(current), current), { message: 'A page element in the baseline has no id.' });
    });
});

describe('parsePresentation', () => {
    it('drops the deprecated metadata element', async () => {
        const root = await parsePresentation('<presentation id="x"><metadata><ctrlgroup id="g"/></metadata><page id="p"/></presentation>');
        assert.deepStrictEqual(
            root.children.map((child) => child.attributes.id),
            ['p']
        );
    });
});
