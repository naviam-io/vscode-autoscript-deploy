/// <reference path="../../globals.d.ts" />
/// <reference path="../../manage-facade.d.ts" />

import { close, currentUserInfo, listRecords, recordsByKey, requireKeys, setValue, SummaryItem, toExternalSynonymValue, updateProgress, valueOrDefault, withMboById } from '../core/util';
import { applyRetainedValues, hasRetainDeclarations, retainIdentityOf } from '../core/retained-values';
import { deleteSnapshot, readSnapshot, snapshotKey, writeSnapshot } from '../core/snapshot-store';
import { captureExistingState } from '../core/capture';

var MXServer = Java.type('psdi.server.MXServer');
var SqlFormat = Java.type('psdi.mbo.SqlFormat');
var MboConstants = Java.type('psdi.mbo.MboConstants');

/** The Maximo object a cron task snapshot is keyed by. */
export const SNAPSHOT_OBJECT = 'CRONTASKDEF';

export function list(): SummaryItem[] {
    return listRecords('CRONTASKDEF', ['CRONTASKNAME', 'DESCRIPTION'], 'CRONTASKNAME');
}

export function extract(id: string | number): Record<string, any> | null {
    return withMboById('CRONTASKDEF', id, function (cronTaskDef: psdi.mbo.MboRemote): Record<string, any> {
        const cronTask: Record<string, any> = {
            cronTaskName: cronTaskDef.getString('CRONTASKNAME'),
            description: cronTaskDef.getString('DESCRIPTION'),
            className: cronTaskDef.getString('CLASSNAME'),
            accessLevel: cronTaskDef.getString('ACCESSLEVEL')
        };

        const cronTaskInstanceSet = cronTaskDef.getMboSet('CRONTASKINSTANCE');
        let cronTaskInstance = cronTaskInstanceSet.moveFirst();
        if (cronTaskInstance != null) {
            cronTask.cronTaskInstance = [];
        }
        while (cronTaskInstance != null) {
            const instance: Record<string, any> = {
                instanceName: cronTaskInstance.getString('INSTANCENAME'),
                description: cronTaskInstance.getString('DESCRIPTION'),
                schedule: cronTaskInstance.getString('SCHEDULE'),
                active: cronTaskInstance.getBoolean('ACTIVE'),
                keepHistory: cronTaskInstance.getBoolean('KEEPHISTORY'),
                runAsUserId: cronTaskInstance.getString('RUNASUSERID'),
                maxHistory: cronTaskInstance.getInt('MAXHISTORY')
            };

            const cronTaskParamsSet = cronTaskInstance.getMboSet('PARAMETER');
            let cronTaskParam = cronTaskParamsSet.moveFirst();
            if (cronTaskParam != null) {
                instance.cronTaskParam = [];
            }
            while (cronTaskParam != null) {
                instance.cronTaskParam.push({
                    parameter: cronTaskParam.getString('PARAMETER'),
                    value: cronTaskParam.getString('VALUE')
                });
                cronTaskParam = cronTaskParamsSet.moveNext();
            }

            cronTask.cronTaskInstance.push(instance);
            cronTaskInstance = cronTaskInstanceSet.moveNext();
        }

        return cronTask;
    });
}


export function process(cronTask: MaximoCronTask): void {
    const maximo: psdi.server.MXServer = MXServer.getMXServer();
    const key = snapshotKey(SNAPSHOT_OBJECT, retainIdentityOf(cronTask));
    let mboSet: psdi.mbo.MboSetRemote | null = null;
    try {
        mboSet = maximo.getMboSet('CRONTASKDEF', currentUserInfo());

        if (cronTask._delete) {
            updateProgress('Deleting cron task ' + cronTask.cronTaskName);
            deleteCronTask(mboSet, cronTask);
            deleteSnapshot(key);
            updateProgress('Deleted cron task ' + cronTask.cronTaskName);
        } else {
            updateProgress('Adding/Updating cron task ' + cronTask.cronTaskName);
            addOrUpdateCronTask(mboSet, cronTask, key);
            deleteSnapshot(key);
            updateProgress('Added/Updated cron task ' + cronTask.cronTaskName);
        }
    } finally {
        close(mboSet);
    }
}

function deleteCronTask(mboSet: psdi.mbo.MboSetRemote, cronTask: MaximoCronTask): void {
    const mbo = findCronTask(mboSet, cronTask.cronTaskName);
    if (!mbo) return;
    const cronTaskInstanceSet = mbo.getMboSet('CRONTASKINSTANCE');
    let instance = cronTaskInstanceSet.moveFirst();
    while (instance) {
        setValue(instance, 'ACTIVE', false);
        instance = cronTaskInstanceSet.moveNext();
    }

    cronTaskInstanceSet.deleteAll();
    setValue(mbo, 'ACCESSLEVEL', toExternalSynonymValue('CRONACCESS', '!FULL!', mbo), MboConstants.NOACCESSCHECK);
    mboSet.save();

    setCronTaskWhere(mboSet, cronTask.cronTaskName);
    mboSet.deleteAll();
    mboSet.save();
}

function addOrUpdateCronTask(mboSet: psdi.mbo.MboSetRemote, cronTask: MaximoCronTask, key: string): void {
    const existing = findCronTask(mboSet, cronTask.cronTaskName);

    if (hasRetainDeclarations(cronTask)) {
        let snapshot = readSnapshot(key);
        if (!snapshot && existing) {
            snapshot = captureExistingState('crontasks', existing.getUniqueIDValue());
            if (!snapshot) {
                throw Error('Cron task ' + cronTask.cronTaskName + ' has an existing record whose state could not be captured, so its retained values cannot be preserved.');
            }
            writeSnapshot(key, snapshot);
        }

        cronTask = applyRetainedValues(cronTask, snapshot ? new MaximoCronTask(snapshot) : null);
    }

    if (existing) {
        removeExistingCronTaskForReplace(mboSet, existing, cronTask.cronTaskName);
    }

    const mbo = mboSet.add();
    applyCronTaskValues(mbo, cronTask);
    mboSet.save();
}

function findCronTask(mboSet: psdi.mbo.MboSetRemote, cronTaskName: string): psdi.mbo.MboRemote | null {
    setCronTaskWhere(mboSet, cronTaskName);
    return mboSet.moveFirst();
}

function setCronTaskWhere(mboSet: psdi.mbo.MboSetRemote, cronTaskName: string): void {
    const sqlf = new SqlFormat('crontaskname = :1');
    sqlf.setObject(1, 'CRONTASKDEF', 'CRONTASKNAME', cronTaskName);
    mboSet.setWhere(sqlf.format());
    mboSet.reset();
}

function removeExistingCronTaskForReplace(mboSet: psdi.mbo.MboSetRemote, mbo: psdi.mbo.MboRemote, cronTaskName: string): void {
    const cronTaskInstanceSet = mbo.getMboSet('CRONTASKINSTANCE');
    let instance = cronTaskInstanceSet.moveFirst();
    while (instance) {
        if (!instance.isFlagSet(MboConstants.READONLY)) {
            setValue(instance, 'ACTIVE', false);
            instance.delete();
        }
        instance = cronTaskInstanceSet.moveNext();
    }

    setValue(mbo, 'ACCESSLEVEL', toExternalSynonymValue('CRONACCESS', '!FULL!', mbo), MboConstants.NOACCESSCHECK);
    mboSet.save();
    setCronTaskWhere(mboSet, cronTaskName);
    mboSet.deleteAll();
    mboSet.save();
    mboSet.reset();
}

function applyCronTaskValues(mbo: psdi.mbo.MboRemote, cronTask: MaximoCronTask): void {
    if (mbo.toBeAdded()) {
        setValue(mbo, 'CRONTASKNAME', cronTask.cronTaskName);
        setValue(mbo, 'CLASSNAME', cronTask.className);
        setValue(mbo, 'ACCESSLEVEL', toExternalSynonymValue('CRONACCESS', cronTask.accessLevel, mbo));
    }

    setValue(mbo, 'DESCRIPTION', cronTask.description);
    applyCronTaskInstances(mbo, cronTask);
}

function applyCronTaskInstances(mbo: psdi.mbo.MboRemote, cronTask: MaximoCronTask): void {
    const cronTaskInstanceSet = mbo.getMboSet('CRONTASKINSTANCE');
    if (cronTaskInstanceSet.isFlagSet(MboConstants.READONLY)) {
        return;
    }

    const readOnlyInstanceNames = deleteWritableCronTaskInstances(cronTaskInstanceSet);

    cronTask.cronTaskInstance.forEach(function (instance: MaximoCronTaskInstance): void {
        if (readOnlyInstanceNames.indexOf(instance.instanceName) !== -1) {
            return;
        }

        const instanceMbo = cronTaskInstanceSet.add();
        setValue(instanceMbo, 'INSTANCENAME', instance.instanceName);
        setValue(instanceMbo, 'DESCRIPTION', instance.description);
        setValue(instanceMbo, 'SCHEDULE', instance.schedule);
        setValue(instanceMbo, 'RUNASUSERID', instance.runAsUserId);
        setValue(instanceMbo, 'KEEPHISTORY', instance.keepHistory);
        setValue(instanceMbo, 'ACTIVE', instance.active);
        setValue(instanceMbo, 'MAXHISTORY', instance.maxHistory);
        applyCronTaskParams(instanceMbo, instance);
    });
}

function deleteWritableCronTaskInstances(mboSet: psdi.mbo.MboSetRemote): string[] {
    const readOnlyInstanceNames: string[] = [];
    let instanceMbo = mboSet.moveFirst();

    while (instanceMbo) {
        if (instanceMbo.isFlagSet(MboConstants.READONLY)) {
            readOnlyInstanceNames.push(instanceMbo.getString('INSTANCENAME'));
        } else {
            setValue(instanceMbo, 'ACTIVE', false);
            instanceMbo.delete();
        }
        instanceMbo = mboSet.moveNext();
    }

    return readOnlyInstanceNames;
}

function applyCronTaskParams(mbo: psdi.mbo.MboRemote, instance: MaximoCronTaskInstance): void {
    const params = recordsByKey(mbo.getMboSet('PARAMETER'), (param) => param.getString('PARAMETER'));

    instance.cronTaskParam.forEach(function (param: MaximoCronTaskParam): void {
        const paramMbo = params.get(param.parameter);
        if (paramMbo) {
            setValue(paramMbo, 'VALUE', param.value);
        }
    });
}

export interface MaximoCronTaskParamInput {
    parameter: string;
    value?: string | null;
    _retain?: any;
}

export class MaximoCronTaskParam {
    static _keys = ['parameter'];

    parameter: string;
    value: string | null = '';
    _retain: any = [];

    constructor(input: MaximoCronTaskParamInput) {
        this.parameter = input.parameter;
        this.value = valueOrDefault(input.value, this.value);
        this._retain = (typeof input._retain === 'undefined' || input._retain === null) ? this._retain : input._retain;
    }
}

export interface MaximoCronTaskInstanceInput {
    instanceName: string;
    description?: string | null;
    schedule?: string | null;
    active?: boolean | null;
    keepHistory?: boolean | null;
    runAsUserId?: string | null;
    maxHistory?: number | null;
    cronTaskParam?: MaximoCronTaskParamInput[] | null;
    _retain?: any;
}

export class MaximoCronTaskInstance {
    static _keys = ['instanceName'];

    instanceName: string;
    description: string | null = '';
    schedule: string | null = '1h,*,0,*,*,*,*,*,*,*';
    active: boolean | null = false;
    keepHistory: boolean | null = true;
    runAsUserId: string | null = 'MAXADMIN';
    maxHistory: number | null = 1000;
    cronTaskParam: MaximoCronTaskParam[] = [];
    _retain: any = [];

    constructor(input: MaximoCronTaskInstanceInput) {
        this.instanceName = input.instanceName;
        this.description = valueOrDefault(input.description, this.description);
        this.schedule = valueOrDefault(input.schedule, this.schedule);
        this.active = valueOrDefault(input.active, this.active);
        this.keepHistory = valueOrDefault(input.keepHistory, this.keepHistory);
        this.runAsUserId = valueOrDefault(input.runAsUserId, this.runAsUserId);
        this.maxHistory = valueOrDefault(input.maxHistory, this.maxHistory);
        this.cronTaskParam = (input.cronTaskParam || []).map((param) => new MaximoCronTaskParam(param));
        this._retain = (typeof input._retain === 'undefined' || input._retain === null) ? this._retain : input._retain;
    }
}

export interface MaximoCronTaskInput {
    _delete?: boolean;
    cronTaskName: string;
    description?: string | null;
    className: string;
    accessLevel?: string | null;
    cronTaskInstance?: MaximoCronTaskInstanceInput[] | null;
    _retain?: any;
}

export class MaximoCronTask {
    static _keys = ['cronTaskName'];

    _delete = false;
    cronTaskName: string;
    description: string | null = '';
    className: string;
    accessLevel: string | null = '!FULL!';
    cronTaskInstance: MaximoCronTaskInstance[] = [];
    _retain: any = [];

    constructor(input: MaximoCronTaskInput) {
        requireKeys(MaximoCronTask, input, 'cron task');
        this.cronTaskName = input.cronTaskName;
        this.className = input.className;

        this._delete = valueOrDefault(input._delete, this._delete);
        this.description = valueOrDefault(input.description, this.description);
        this.accessLevel = input.accessLevel || this.accessLevel;
        this.cronTaskInstance = (input.cronTaskInstance || []).map((instance) => new MaximoCronTaskInstance(instance));
        this._retain = (typeof input._retain === 'undefined' || input._retain === null) ? this._retain : input._retain;
    }
}
