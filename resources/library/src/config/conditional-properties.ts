/// <reference path="../../globals.d.ts" />
/// <reference path="../../manage-facade.d.ts" />

import {
    applyOptionalValues,
    applyValues,
    arrayOrEmpty,
    booleanOrDefault,
    extractChildren,
    newStringMap,
    putExtractedValues,
    recordsByKey,
    rejectDuplicates,
    requireKeys,
    setValue,
    StringMap,
    valueOrDefault,
    withMboSet
} from '../core/util';
import { MaximoSignatureOption, MaximoSignatureOptionInput } from './signature-options';

/**
 * Conditional UI (CTRLGROUP, CTRLCONDITION, CTRLCONDPROP) is read and written through a standalone
 * CTRLGROUP set filtered on the application: the set Maximo opens from a signature option fails to
 * add a group (BMXAA4176E) and, on Manage 8.11, to delete one.
 */

/** Returns the conditional properties of every signature option of the application, by option name. */
export function extractConditionalProperties(app: string): StringMap<Record<string, any>[]> {
    const byOption = newStringMap<Record<string, any>[]>();
    withCtrlGroups(app, 'optionname, groupseq', function (ctrlGroupSet: any): void {
        for (let ctrlGroup = ctrlGroupSet.moveFirst(); ctrlGroup; ctrlGroup = ctrlGroupSet.moveNext()) {
            const optionName = ctrlGroup.getString('OPTIONNAME');
            const groups = byOption.get(optionName) || [];
            groups.push(extractGroup(ctrlGroup));
            byOption.set(optionName, groups);
        }
    });
    return byOption;
}

function extractGroup(ctrlGroup: psdi.mbo.MboRemote): Record<string, any> {
    const group: Record<string, any> = { groupName: ctrlGroup.getString('GROUPNAME') };
    putExtractedValues(group, ctrlGroup, [['groupSeq', 'GROUPSEQ', 'int']]);
    const conditions = extractChildren(ctrlGroup, 'CTRLCONDITION', null, 'conditionseq', function (ctrlCondition: psdi.mbo.MboRemote): Record<string, any> {
        const condition: Record<string, any> = { conditionNum: ctrlCondition.getString('CONDITIONNUM') };
        putExtractedValues(condition, ctrlCondition, [['conditionSeq', 'CONDITIONSEQ', 'int']]);
        if (!ctrlCondition.getBoolean('REEVALUATE')) {
            condition.reevaluate = false;
        }
        const properties = extractChildren(ctrlCondition, 'CTRLCONDPROP', null, 'conditionresult desc, property', function (ctrlCondProp: psdi.mbo.MboRemote): Record<string, any> {
            const property: Record<string, any> = {
                conditionResult: ctrlCondProp.getBoolean('CONDITIONRESULT'),
                property: ctrlCondProp.getString('PROPERTY')
            };
            putExtractedValues(property, ctrlCondProp, [['propertyValue', 'PROPERTYVALUE']]);
            return property;
        });
        if (properties.length > 0) {
            condition.properties = properties;
        }
        return condition;
    });
    if (conditions.length > 0) {
        group.conditions = conditions;
    }
    return group;
}

/**
 * Deletes the conditional properties of the application's signature options that `keep` rejects, which cascades to their
 * conditions and properties. One group at a time, as on Manage 8.11 deleteAll() and a cascading SIGOPTION delete throw an NPE.
 */
export function deleteConditionalProperties(app: string, keep: (optionName: string) => boolean): void {
    withCtrlGroups(app, 'optionname, groupseq', function (ctrlGroupSet: any): void {
        let deleted = false;
        for (let ctrlGroup = ctrlGroupSet.moveFirst(); ctrlGroup; ctrlGroup = ctrlGroupSet.moveNext()) {
            if (!keep(ctrlGroup.getString('OPTIONNAME'))) {
                ctrlGroup.delete();
                deleted = true;
            }
        }
        if (deleted) {
            ctrlGroupSet.save();
        }
    });
}

/**
 * Reconciles the conditional properties of the declared signature options in place by key, adding
 * and deleting rows. The signature options must be saved first.
 */
export function applyConditionalProperties(app: string, options: MaximoApplicationSignatureOption[]): void {
    if (options.some((option) => option.conditionalProperties.length > 0)) {
        loadConditionalProperties();
    }
    const MboConstants = Java.type('psdi.mbo.MboConstants');
    // GROUPSEQ and CONDITIONSEQ are read only after insert.
    const sequenceAccess = MboConstants.NOACCESSCHECK | MboConstants.NOVALIDATION;
    withCtrlGroups(app, 'optionname, groupseq', function (ctrlGroupSet: any): void {
        const existing = recordsByKey(ctrlGroupSet, (ctrlGroup) => ctrlGroup.getString('OPTIONNAME') + '\u0000' + ctrlGroup.getString('GROUPNAME'));

        options.forEach(function (option): void {
            option.conditionalProperties.forEach(function (group: MaximoConditionalPropertyGroup): void {
                const key = option.optionName + '\u0000' + group.groupName;
                let ctrlGroup = existing.get(key);
                existing.delete(key);
                if (!ctrlGroup) {
                    ctrlGroup = ctrlGroupSet.add() as psdi.mbo.MboRemote;
                    applyValues(ctrlGroup, [
                        ['APP', app, MboConstants.NOACCESSCHECK],
                        ['OPTIONNAME', option.optionName, MboConstants.NOACCESSCHECK],
                        ['GROUPNAME', group.groupName]
                    ]);
                }
                applyOptionalValues(ctrlGroup, [['GROUPSEQ', group.groupSeq, sequenceAccess]]);
                applyConditions(ctrlGroup, group.conditions, sequenceAccess);
            });
        });

        existing.forEach(function (ctrlGroup: psdi.mbo.MboRemote): void {
            if (options.some((option) => option.optionName === ctrlGroup.getString('OPTIONNAME'))) {
                ctrlGroup.delete();
            }
        });
        ctrlGroupSet.save();
    });
}

function applyConditions(ctrlGroup: psdi.mbo.MboRemote, conditions: MaximoConditionalPropertyCondition[], sequenceAccess: number): void {
    const ctrlConditionSet = ctrlGroup.getMboSet('CTRLCONDITION');
    const existing = recordsByKey(ctrlConditionSet, (ctrlCondition) => ctrlCondition.getString('CONDITIONNUM'));

    conditions.forEach(function (condition: MaximoConditionalPropertyCondition): void {
        let ctrlCondition = existing.get(condition.conditionNum);
        existing.delete(condition.conditionNum);
        if (!ctrlCondition) {
            ctrlCondition = ctrlConditionSet.add();
            setValue(ctrlCondition, 'CONDITIONNUM', condition.conditionNum);
        }
        applyOptionalValues(ctrlCondition, [['CONDITIONSEQ', condition.conditionSeq, sequenceAccess]]);
        setValue(ctrlCondition, 'REEVALUATE', condition.reevaluate);
        applyProperties(ctrlCondition, condition.properties);
    });

    existing.forEach((ctrlCondition) => ctrlCondition.delete());
}

/** CONDITIONRESULT is set before PROPERTY, which Maximo validates as unique together with it. */
function applyProperties(ctrlCondition: psdi.mbo.MboRemote, properties: MaximoConditionalPropertyValue[]): void {
    const ctrlCondPropSet = ctrlCondition.getMboSet('CTRLCONDPROP');
    const existing = recordsByKey(ctrlCondPropSet, (ctrlCondProp) => propertyKey(ctrlCondProp.getBoolean('CONDITIONRESULT'), ctrlCondProp.getString('PROPERTY')));

    properties.forEach(function (property: MaximoConditionalPropertyValue): void {
        const key = propertyKey(property.conditionResult, property.property);
        let ctrlCondProp = existing.get(key);
        existing.delete(key);
        if (!ctrlCondProp) {
            ctrlCondProp = ctrlCondPropSet.add();
            applyValues(ctrlCondProp, [
                ['CONDITIONRESULT', property.conditionResult],
                ['PROPERTY', property.property]
            ]);
        }
        setValue(ctrlCondProp, 'PROPERTYVALUE', property.propertyValue);
    });

    existing.forEach((ctrlCondProp) => ctrlCondProp.delete());
}

function propertyKey(conditionResult: boolean, property: string): string {
    return (conditionResult ? '1' : '0') + '\u0000' + property;
}

function withCtrlGroups(app: string, orderBy: string, fn: (ctrlGroupSet: any) => void): void {
    const SqlFormat = Java.type('psdi.mbo.SqlFormat');
    withMboSet('CTRLGROUP', function (ctrlGroupSet: any): void {
        const sqlf = new SqlFormat('app = :1');
        sqlf.setObject(1, 'CTRLGROUP', 'APP', app);
        ctrlGroupSet.setWhere(sqlf.format());
        ctrlGroupSet.setOrderBy(orderBy);
        fn(ctrlGroupSet);
    });
}

/**
 * CTRLCONDPROP.PROPERTY is validated against the conditional properties of the control registry, which Maximo
 * only loads with the UI runtime. See docs/modules/maximo-scripts.md.
 */
export function loadConditionalProperties(): void {
    if (!Java.type('psdi.app.appsetup.CtrlCondPropCacheFactory').getInstance().getPropertyList().isEmpty()) {
        return;
    }
    try {
        Java.type('java.lang.Thread')
            .currentThread()
            .getContextClassLoader()
            .loadClass('psdi.webclient.system.runtime.WebClientRuntime')
            .getMethod('getWebClientRuntime')
            .invoke(null);
    } catch (error) {
        throw new Error('Unable to load the conditional properties of the control registry: ' + (error.getCause ? error.getCause() || error : error));
    }
}

export interface MaximoConditionalPropertyValueInput {
    conditionResult?: boolean | null;
    property: string;
    propertyValue?: string | null;
    _retain?: any;
}

export class MaximoConditionalPropertyValue {
    static _keys = ['conditionResult', 'property'];

    conditionResult = true;
    property: string;
    propertyValue: string | null = null;
    _retain: any = [];

    constructor(input: MaximoConditionalPropertyValueInput) {
        requireKeys({ _keys: ['property'] }, input, 'conditional property');
        this.conditionResult = booleanOrDefault(input.conditionResult, this.conditionResult);
        this.property = input.property;
        this.propertyValue = valueOrDefault(input.propertyValue, this.propertyValue);
        this._retain = valueOrDefault(input._retain, this._retain);
    }
}

export interface MaximoConditionalPropertyConditionInput {
    conditionNum: string;
    conditionSeq?: number | null;
    reevaluate?: boolean | null;
    properties?: MaximoConditionalPropertyValueInput[] | null;
    _retain?: any;
}

export class MaximoConditionalPropertyCondition {
    static _keys = ['conditionNum'];

    conditionNum: string;
    conditionSeq: number | null = null;
    reevaluate = true;
    properties: MaximoConditionalPropertyValue[] = [];
    _retain: any = [];

    constructor(input: MaximoConditionalPropertyConditionInput) {
        requireKeys(MaximoConditionalPropertyCondition, input, 'conditional property condition');
        this.conditionNum = input.conditionNum;
        this.conditionSeq = valueOrDefault(input.conditionSeq, this.conditionSeq);
        this.reevaluate = booleanOrDefault(input.reevaluate, this.reevaluate);
        this.properties = arrayOrEmpty(input.properties).map((property) => new MaximoConditionalPropertyValue(property));
        this._retain = valueOrDefault(input._retain, this._retain);

        rejectDuplicates('Condition ' + this.conditionNum, 'conditional property', this.properties, MaximoConditionalPropertyValue._keys);
    }
}

export interface MaximoConditionalPropertyGroupInput {
    groupName: string;
    groupSeq?: number | null;
    conditions?: MaximoConditionalPropertyConditionInput[] | null;
    _retain?: any;
}

export class MaximoConditionalPropertyGroup {
    static _keys = ['groupName'];

    groupName: string;
    groupSeq: number | null = null;
    conditions: MaximoConditionalPropertyCondition[] = [];
    _retain: any = [];

    constructor(input: MaximoConditionalPropertyGroupInput) {
        requireKeys(MaximoConditionalPropertyGroup, input, 'conditional property group');
        this.groupName = input.groupName;
        this.groupSeq = valueOrDefault(input.groupSeq, this.groupSeq);
        this.conditions = arrayOrEmpty(input.conditions).map((condition) => new MaximoConditionalPropertyCondition(condition));
        this._retain = valueOrDefault(input._retain, this._retain);

        rejectDuplicates('Conditional property group ' + this.groupName, 'condition', this.conditions, MaximoConditionalPropertyCondition._keys);
    }
}

export interface MaximoApplicationSignatureOptionInput extends MaximoSignatureOptionInput {
    conditionalProperties?: MaximoConditionalPropertyGroupInput[] | null;
}

/** Copies the fields of MaximoSignatureOption rather than extending it: Babel's inheritance helper is not extractable by the unit test harness. */
export interface MaximoApplicationSignatureOption extends MaximoSignatureOption {}

export class MaximoApplicationSignatureOption {
    static _keys = MaximoSignatureOption._keys;

    declare conditionalProperties: MaximoConditionalPropertyGroup[];

    constructor(input: MaximoApplicationSignatureOptionInput) {
        const option = new MaximoSignatureOption(input);
        Object.keys(option).forEach((name) => {
            this[name] = option[name];
        });
        this.conditionalProperties = arrayOrEmpty(input.conditionalProperties).map((group) => new MaximoConditionalPropertyGroup(group));

        rejectDuplicates('Signature option ' + this.optionName, 'conditional property group', this.conditionalProperties, MaximoConditionalPropertyGroup._keys);
    }
}
