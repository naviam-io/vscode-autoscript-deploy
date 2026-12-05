/// <reference path="../../globals.d.ts" />
/// <reference path="../../manage-facade.d.ts" />

import { applyValues, close, currentUserInfo, listRecords, requireKeys, SummaryItem, updateProgress, valueOrDefault, withMboById } from '../core/util';
import { applyRetainedValues, hasRetainDeclarations, retainIdentityOf } from '../core/retained-values';
import { deleteSnapshot, readSnapshot, snapshotKey, writeSnapshot } from '../core/snapshot-store';
import { captureExistingState } from '../core/capture';

var MXServer = Java.type('psdi.server.MXServer');
var SqlFormat = Java.type('psdi.mbo.SqlFormat');
var MboConstants = Java.type('psdi.mbo.MboConstants');

/** The Maximo object a service authorization snapshot is keyed by. */
export const SNAPSHOT_OBJECT = 'MAXSERVSECURITY';

export function list(): SummaryItem[] {
    return listRecords('MAXSERVSECURITY', ['SERVICENAME', 'METHODNAME', 'APP', 'OPTIONNAME'], 'SERVICENAME, METHODNAME', function (values: string[]) {
        return { label: values[0] + ': ' + values[1], description: values[2] + ': ' + values[3] };
    });
}

export function extract(id: string | number): Record<string, any> | null {
    return withMboById('MAXSERVSECURITY', id, function (mbo: psdi.mbo.MboRemote): Record<string, any> {
        return {
            serviceName: mbo.getString('SERVICENAME'),
            methodName: mbo.getString('METHODNAME'),
            app: mbo.getString('APP'),
            optionName: mbo.getString('OPTIONNAME')
        };
    });
}

export function process(authorization: MaximoServiceAuthorization): void {
    const maximo: psdi.server.MXServer = MXServer.getMXServer();
    const key = snapshotKey(SNAPSHOT_OBJECT, retainIdentityOf(authorization));
    const name = authorization.serviceName + ':' + authorization.methodName;
    let mboSet: psdi.mbo.MboSetRemote | null = null;
    try {
        mboSet = maximo.getMboSet('MAXSERVSECURITY', currentUserInfo());

        if (authorization._delete) {
            updateProgress('Deleting service authorization ' + name);
            deleteServiceAuthorization(mboSet, authorization);
            deleteSnapshot(key);
            updateProgress('Deleted service authorization ' + name);
        } else {
            updateProgress('Adding/Updating service authorization ' + name);
            addOrUpdateServiceAuthorization(mboSet, authorization, key);
            deleteSnapshot(key);
            updateProgress('Added/Updated service authorization ' + name);
        }
    } finally {
        close(mboSet);
    }
}

function deleteServiceAuthorization(mboSet: psdi.mbo.MboSetRemote, authorization: MaximoServiceAuthorization): void {
    const mbo = findServiceAuthorization(mboSet, authorization);
    if (!mbo) return;
    mbo.delete();
    mboSet.save();
}

function addOrUpdateServiceAuthorization(mboSet: psdi.mbo.MboSetRemote, authorization: MaximoServiceAuthorization, key: string): void {
    const existing = findServiceAuthorization(mboSet, authorization);

    if (hasRetainDeclarations(authorization)) {
        let snapshot = readSnapshot(key);
        if (!snapshot && existing) {
            snapshot = captureExistingState('serviceauthorizations', existing.getUniqueIDValue());
            if (!snapshot) {
                throw Error(
                    'Service authorization ' +
                        retainIdentityOf(authorization) +
                        ' has an existing record whose state could not be captured, so its retained values cannot be preserved.'
                );
            }
            writeSnapshot(key, snapshot);
        }

        authorization = applyRetainedValues(authorization, snapshot ? new MaximoServiceAuthorization(snapshot) : null);
    }

    const mbo = existing || mboSet.add();
    applyServiceAuthorizationValues(mbo, authorization);
    mboSet.save();
}

function findServiceAuthorization(mboSet: psdi.mbo.MboSetRemote, authorization: MaximoServiceAuthorization): psdi.mbo.MboRemote | null {
    const sqlf = new SqlFormat('servicename = :1 and methodname = :2');
    sqlf.setObject(1, 'MAXSERVSECURITY', 'SERVICENAME', authorization.serviceName);
    sqlf.setObject(2, 'MAXSERVSECURITY', 'METHODNAME', authorization.methodName);
    mboSet.setWhere(sqlf.format());
    mboSet.reset();
    return mboSet.moveFirst();
}

/** Maximo makes every attribute read only once saved, so an update lifts that; setting APP clears OPTIONNAME, so APP goes first. */
function applyServiceAuthorizationValues(mbo: psdi.mbo.MboRemote, authorization: MaximoServiceAuthorization): void {
    if (mbo.toBeAdded()) {
        applyValues(mbo, [
            ['SERVICENAME', authorization.serviceName],
            ['METHODNAME', authorization.methodName]
        ]);
    } else {
        mbo.setFieldFlag('APP', MboConstants.READONLY, false);
        mbo.setFieldFlag('OPTIONNAME', MboConstants.READONLY, false);
    }

    applyValues(mbo, [
        ['APP', authorization.app],
        ['OPTIONNAME', authorization.optionName]
    ]);
}

export interface MaximoServiceAuthorizationInput {
    _delete?: boolean;
    serviceName: string;
    methodName: string;
    app?: string | null;
    optionName?: string | null;
    _retain?: any;
}

export class MaximoServiceAuthorization {
    static _keys = ['serviceName', 'methodName'];

    _delete = false;
    serviceName: string;
    methodName: string;
    app: string | null;
    optionName: string | null;
    _retain: any = [];

    constructor(input: MaximoServiceAuthorizationInput) {
        requireKeys(MaximoServiceAuthorization, input, 'service authorization');
        this._delete = valueOrDefault(input._delete, this._delete);
        this.serviceName = input.serviceName;
        this.methodName = input.methodName;
        this.app = valueOrDefault(input.app, null);
        this.optionName = valueOrDefault(input.optionName, null);
        this._retain = valueOrDefault(input._retain, this._retain);
    }
}
