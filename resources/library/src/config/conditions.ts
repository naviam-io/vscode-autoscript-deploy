/// <reference path="../../globals.d.ts" />
/// <reference path="../../manage-facade.d.ts" />

import {
    applyValues,
    close,
    currentUserInfo,
    listRecords,
    requireKeys,
    setValue,
    SummaryItem,
    toExternalSynonymValue,
    toInternalSynonymValue,
    updateProgress,
    valueOrDefault,
    withMboById
} from '../core/util';
import { applyRetainedValues, hasRetainDeclarations, retainIdentityOf } from '../core/retained-values';
import { deleteSnapshot, readSnapshot, snapshotKey, writeSnapshot } from '../core/snapshot-store';
import { captureExistingState } from '../core/capture';

var MXServer = Java.type('psdi.server.MXServer');
var SqlFormat = Java.type('psdi.mbo.SqlFormat');

/** The Maximo object a condition snapshot is keyed by. */
export const SNAPSHOT_OBJECT = 'CONDITION';

export function list(): SummaryItem[] {
    return listRecords('CONDITION', ['CONDITIONNUM', 'DESCRIPTION'], 'CONDITIONNUM');
}

export function extract(id: string | number): Record<string, any> | null {
    return withMboById('CONDITION', id, function (mbo: psdi.mbo.MboRemote): Record<string, any> {
        const condition: Record<string, any> = { conditionNum: mbo.getString('CONDITIONNUM'), type: mbo.getString('TYPE') };
        if (!mbo.isNull('DESCRIPTION')) {
            condition.description = mbo.getString('DESCRIPTION');
        }

        const field = activeField(toInternalSynonymValue('CONDTYPE', condition.type, mbo));
        if (!mbo.isNull(field)) {
            condition[field === 'CLASSNAME' ? 'className' : 'expression'] = mbo.getString(field);
        }
        if (!mbo.isNull('NOCACHING')) {
            condition.noCaching = mbo.getInt('NOCACHING') === 1;
        }

        return condition;
    });
}

export function process(condition: MaximoCondition): void {
    const maximo: psdi.server.MXServer = MXServer.getMXServer();
    const key = snapshotKey(SNAPSHOT_OBJECT, retainIdentityOf(condition));
    let mboSet: psdi.mbo.MboSetRemote | null = null;
    try {
        mboSet = maximo.getMboSet('CONDITION', currentUserInfo());

        if (condition._delete) {
            updateProgress('Deleting condition ' + condition.conditionNum);
            deleteCondition(mboSet, condition);
            deleteSnapshot(key);
            updateProgress('Deleted condition ' + condition.conditionNum);
        } else {
            updateProgress('Adding/Updating condition ' + condition.conditionNum);
            addOrUpdateCondition(mboSet, condition, key);
            deleteSnapshot(key);
            updateProgress('Added/Updated condition ' + condition.conditionNum);
        }
    } finally {
        close(mboSet);
    }
}

function deleteCondition(mboSet: psdi.mbo.MboSetRemote, condition: MaximoCondition): void {
    const mbo = findCondition(mboSet, condition);
    if (!mbo) return;
    mbo.delete();
    mboSet.save();
}

/** An existing condition is always updated in place, because Maximo refuses to delete one that is referenced. */
function addOrUpdateCondition(mboSet: psdi.mbo.MboSetRemote, condition: MaximoCondition, key: string): void {
    const existing = findCondition(mboSet, condition);

    if (hasRetainDeclarations(condition)) {
        let snapshot = readSnapshot(key);
        if (!snapshot && existing) {
            snapshot = captureExistingState('conditions', existing.getUniqueIDValue());
            if (!snapshot) {
                throw Error(
                    'Condition ' +
                        condition.conditionNum +
                        ' has an existing record whose state could not be captured, so its retained values cannot be preserved.'
                );
            }
            writeSnapshot(key, snapshot);
        }

        condition = applyRetainedValues(condition, snapshot ? new MaximoCondition(snapshot) : null);
    }

    const mbo = existing || mboSet.add();
    applyConditionValues(mbo, condition);
    mboSet.save();
}

function findCondition(mboSet: psdi.mbo.MboSetRemote, condition: MaximoCondition): psdi.mbo.MboRemote | null {
    const sqlf = new SqlFormat('conditionnum = :1');
    sqlf.setObject(1, 'CONDITION', 'CONDITIONNUM', condition.conditionNum);
    mboSet.setWhere(sqlf.format());
    mboSet.reset();
    return mboSet.moveFirst();
}

/** Setting TYPE clears the field the other type uses and makes CLASSNAME editable, so it is set first. */
function applyConditionValues(mbo: psdi.mbo.MboRemote, condition: MaximoCondition): void {
    if (mbo.toBeAdded()) {
        setValue(mbo, 'CONDITIONNUM', condition.conditionNum);
    }

    applyValues(mbo, [
        ['TYPE', toExternalSynonymValue('CONDTYPE', condition.type, mbo)],
        ['DESCRIPTION', condition.description],
        ['NOCACHING', condition.noCaching === null ? null : condition.noCaching ? '1' : '0']
    ]);

    const field = activeField(toInternalSynonymValue('CONDTYPE', condition.type, mbo));
    setValue(mbo, field, field === 'CLASSNAME' ? condition.className : condition.expression);
}

function activeField(internalType: string): string {
    return internalType === 'CLASS' ? 'CLASSNAME' : 'EXPRESSION';
}

export interface MaximoConditionInput {
    _delete?: boolean;
    conditionNum: string;
    type?: string | null;
    className?: string | null;
    description?: string | null;
    expression?: string | null;
    noCaching?: boolean | null;
    _retain?: any;
}

/** A null noCaching leaves NOCACHING empty, as Maximo creates a condition, which caches like false. */
export class MaximoCondition {
    static _keys = ['conditionNum'];

    _delete = false;
    conditionNum: string;
    type: string;
    className: string | null;
    description: string | null;
    expression: string | null;
    noCaching: boolean | null;
    _retain: any = [];

    constructor(input: MaximoConditionInput) {
        requireKeys(MaximoCondition, input, 'condition');
        this._delete = valueOrDefault(input._delete, this._delete);
        this.conditionNum = input.conditionNum;
        this.type = valueOrDefault(input.type, '!EXPRESSION!');
        this.className = valueOrDefault(input.className, null);
        this.description = valueOrDefault(input.description, null);
        this.expression = valueOrDefault(input.expression, null);
        this.noCaching = typeof input.noCaching === 'boolean' ? input.noCaching : null;
        this._retain = valueOrDefault(input._retain, this._retain);
    }
}
