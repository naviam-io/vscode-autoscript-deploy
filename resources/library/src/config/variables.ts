/// <reference path="../../globals.d.ts" />
/// <reference path="../../manage-facade.d.ts" />

import { applyValues, arrayOrEmpty, close, currentUserInfo, listRecords, requireKeys, setValue, SummaryItem, updateProgress, valueOrDefault, withMboById } from '../core/util';
import { applyRetainedValues, hasRetainDeclarations, retainIdentityOf } from '../core/retained-values';
import { deleteSnapshot, readSnapshot, snapshotKey, writeSnapshot } from '../core/snapshot-store';
import { captureExistingState } from '../core/capture';

var MXServer = Java.type('psdi.server.MXServer');
var SqlFormat = Java.type('psdi.mbo.SqlFormat');
export type MaximoVariableType = 'SYSTEM' | 'ORG' | 'SITE';

/** The Maximo object a variable snapshot is keyed by. */
export const SNAPSHOT_OBJECT = 'MAXVARTYPE';

export function list(): SummaryItem[] {
    return listRecords('MAXVARTYPE', ['VARNAME', 'DESCRIPTION'], 'VARNAME');
}

/** A value's varType is written only when it differs from the variable's, including when it is null. */
export function extract(id: string | number): Record<string, any> | null {
    return withMboById('MAXVARTYPE', id, function (mbo: psdi.mbo.MboRemote): Record<string, any> {
        const variable: Record<string, any> = { varName: mbo.getString('VARNAME'), varType: mbo.getString('VARTYPE') };
        if (!mbo.isNull('DEFAULTVALUE')) {
            variable.defaultValue = mbo.getString('DEFAULTVALUE');
        }
        if (!mbo.isNull('DESCRIPTION')) {
            variable.description = mbo.getString('DESCRIPTION');
        }

        const values: Array<Record<string, any>> = [];
        const valueSet = mbo.getMboSet('MAXVARS');
        valueSet.setOrderBy('orgid, siteid');
        let valueMbo = valueSet.moveFirst();
        while (valueMbo) {
            const value: Record<string, any> = {};
            if (!valueMbo.isNull('ORGID')) {
                value.orgId = valueMbo.getString('ORGID');
            }
            if (!valueMbo.isNull('SITEID')) {
                value.siteId = valueMbo.getString('SITEID');
            }
            const varType = valueMbo.isNull('VARTYPE') ? null : valueMbo.getString('VARTYPE');
            if (varType !== variable.varType) {
                value.varType = varType;
            }
            if (!valueMbo.isNull('VARVALUE')) {
                value.varValue = valueMbo.getString('VARVALUE');
            }
            values.push(value);
            valueMbo = valueSet.moveNext();
        }
        if (values.length > 0) {
            variable.values = values;
        }

        return variable;
    });
}

export function process(variable: MaximoVariable): void {
    const maximo: psdi.server.MXServer = MXServer.getMXServer();
    const key = snapshotKey(SNAPSHOT_OBJECT, retainIdentityOf(variable));
    let mboSet: psdi.mbo.MboSetRemote | null = null;
    try {
        mboSet = maximo.getMboSet('MAXVARTYPE', currentUserInfo());

        if (variable._delete) {
            updateProgress('Deleting variable ' + variable.varName);
            deleteVariable(mboSet, variable);
            deleteSnapshot(key);
            updateProgress('Deleted variable ' + variable.varName);
        } else {
            updateProgress('Adding/Updating variable ' + variable.varName);
            addOrUpdateVariable(mboSet, variable, key);
            deleteSnapshot(key);
            updateProgress('Added/Updated variable ' + variable.varName);
        }
    } finally {
        close(mboSet);
    }
}

function deleteVariable(mboSet: psdi.mbo.MboSetRemote, variable: MaximoVariable): void {
    const mbo = findVariable(mboSet, variable);
    if (!mbo) return;
    mbo.getMboSet('MAXVARS').deleteAll();
    mbo.delete();
    mboSet.save();
}

function addOrUpdateVariable(mboSet: psdi.mbo.MboSetRemote, variable: MaximoVariable, key: string): void {
    const existing = findVariable(mboSet, variable);

    if (hasRetainDeclarations(variable)) {
        let snapshot = readSnapshot(key);
        if (!snapshot && existing) {
            snapshot = captureExistingState('variables', existing.getUniqueIDValue());
            if (!snapshot) {
                throw Error(
                    'Variable ' + variable.varName + ' has an existing record whose state could not be captured, so its retained values cannot be preserved.'
                );
            }
            writeSnapshot(key, snapshot);
        }

        variable = applyRetainedValues(variable, snapshot ? new MaximoVariable(snapshot) : null);
    }

    const mbo = existing || mboSet.add();
    applyVariableValues(mbo, variable);
    mboSet.save();
}

function findVariable(mboSet: psdi.mbo.MboSetRemote, variable: MaximoVariable): psdi.mbo.MboRemote | null {
    const sqlf = new SqlFormat('varname = :1');
    sqlf.setObject(1, 'MAXVARTYPE', 'VARNAME', variable.varName);
    mboSet.setWhere(sqlf.format());
    mboSet.reset();
    return mboSet.moveFirst();
}

/** The values are replaced as a whole, so a value the payload does not list is deleted unless "values" is retained. */
function applyVariableValues(mbo: psdi.mbo.MboRemote, variable: MaximoVariable): void {
    if (mbo.toBeAdded()) {
        setValue(mbo, 'VARNAME', variable.varName);
    }

    applyValues(mbo, [
        ['VARTYPE', variable.varType],
        ['DEFAULTVALUE', variable.defaultValue],
        ['DESCRIPTION', variable.description]
    ]);
    // Maximo validates a value against the saved type, so a new type is saved before its values.
    if (mbo.toBeAdded()) {
        mbo.getThisMboSet().save();
    }

    const valueSet = mbo.getMboSet('MAXVARS');
    valueSet.deleteAll();
    variable.values.forEach(function (value: MaximoVariableValue): void {
        if (value._delete) {
            return;
        }

        applyValues(valueSet.add(), [
            ['VARNAME', variable.varName],
            ['ORGID', value.orgId],
            ['SITEID', value.siteId],
            ['VARTYPE', typeof value.varType === 'undefined' ? variable.varType : value.varType],
            ['VARVALUE', value.varValue]
        ]);
    });
}

function normalizeScope(value: string | null | undefined): string | null {
    return value ? String(value).trim().toUpperCase() || null : null;
}

export interface MaximoVariableValueInput {
    _delete?: boolean;
    orgId?: string | null;
    siteId?: string | null;
    varType?: MaximoVariableType | null;
    varValue?: string | null;
    _retain?: any;
}

export interface MaximoVariableInput {
    _delete?: boolean;
    varName: string;
    varType: MaximoVariableType;
    defaultValue?: string | null;
    description?: string | null;
    values?: MaximoVariableValueInput[] | null;
    _retain?: any;
}

/** An omitted varType inherits the variable's, while an explicit null is deployed as null. */
export class MaximoVariableValue {
    static _keys = ['orgId', 'siteId'];

    _delete = false;
    orgId: string | null;
    siteId: string | null;
    varType: MaximoVariableType | null | undefined;
    varValue: string | null;
    _retain: any = [];

    constructor(input: MaximoVariableValueInput) {
        this._delete = valueOrDefault(input._delete, this._delete);
        this.orgId = normalizeScope(input.orgId);
        this.siteId = normalizeScope(input.siteId);
        this.varType = input.varType;
        this.varValue = valueOrDefault(input.varValue, null);
        this._retain = valueOrDefault(input._retain, this._retain);
    }
}

export class MaximoVariable {
    static _keys = ['varName'];

    _delete = false;
    varName: string;
    varType: MaximoVariableType;
    defaultValue: string | null;
    description: string | null;
    values: MaximoVariableValue[] = [];
    _retain: any = [];

    constructor(input: MaximoVariableInput) {
        requireKeys(MaximoVariable, input, 'variable');
        this._delete = valueOrDefault(input._delete, this._delete);
        this.varName = input.varName;
        this.varType = input.varType;
        this.defaultValue = valueOrDefault(input.defaultValue, null);
        this.description = valueOrDefault(input.description, null);
        this.values = arrayOrEmpty(input.values).map((value) => new MaximoVariableValue(value));
        this._retain = valueOrDefault(input._retain, this._retain);

        if (this._delete) {
            return;
        }
        if (['SYSTEM', 'ORG', 'SITE'].indexOf(this.varType) === -1) {
            throw Error('Variable ' + this.varName + ' requires varType SYSTEM, ORG or SITE.');
        }
    }
}
