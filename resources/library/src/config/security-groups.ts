/// <reference path="../../globals.d.ts" />
/// <reference path="../../manage-facade.d.ts" />

import {
    applyValues,
    arrayOrEmpty,
    booleanOrDefault,
    close,
    currentUserInfo,
    extractChildren,
    listRecords,
    putExtractedValues,
    recordsByKey,
    rejectDuplicates,
    requireKeys,
    setValue,
    SummaryItem,
    toExternalSynonymValue,
    toInternalSynonymValue,
    updateProgress,
    valueOrDefault,
    withMboById,
    withMboSet
} from '../core/util';
import { findMissingSigoptions } from '../core/presentation-writer';
import { applyRetainedValues, hasRetainDeclarations, retainIdentityOf } from '../core/retained-values';
import { deleteSnapshot, readSnapshot, snapshotKey, writeSnapshot } from '../core/snapshot-store';
import { captureExistingState } from '../core/capture';

var MXServer = Java.type('psdi.server.MXServer');
var SqlFormat = Java.type('psdi.mbo.SqlFormat');
var MboConstants = Java.type('psdi.mbo.MboConstants');

/** The Maximo object a security group snapshot is keyed by. */
export const SNAPSHOT_OBJECT = 'MAXGROUP';

const HEADER_FIELDS: Array<[string, string, ('boolean' | 'int')?]> = [
    ['description', 'DESCRIPTION'],
    ['defaultApp', 'DFLTAPP'],
    ['workCenter', 'WORKCENTER'],
    ['independent', 'INDEPENDENT', 'boolean'],
    ['authAllSites', 'AUTHALLSITES', 'boolean'],
    ['authAllGls', 'AUTHALLGLS', 'boolean'],
    ['authAllStorerooms', 'AUTHALLSTOREROOMS', 'boolean'],
    ['authLaborAll', 'AUTHLABORALL', 'boolean'],
    ['authLaborCrew', 'AUTHLABORCREW', 'boolean'],
    ['authLaborSelf', 'AUTHLABORSELF', 'boolean'],
    ['authLaborSuper', 'AUTHLABORSUPER', 'boolean'],
    ['authPersonGroup', 'AUTHPERSONGROUP', 'boolean'],
    ['authAllRepFacs', 'AUTHALLREPFACS', 'boolean'],
    ['nullRepFac', 'NULLREPFAC', 'boolean'],
    ['sideNav', 'SIDENAV', 'boolean'],
    ['passwordDuration', 'PASSWORDDURATION', 'int'],
    ['passwordWarning', 'PASSWORDWARNING', 'int'],
    ['maxSchedReport', 'MAXSCHEDREPORT', 'int'],
    ['adhocCreateLimit', 'ADHOCCREATELIMIT', 'int'],
    ['reportStopLimit', 'REPORTSTOPLIMIT', 'int']
];

export function list(): SummaryItem[] {
    return listRecords('MAXGROUP', ['GROUPNAME', 'DESCRIPTION'], 'GROUPNAME');
}

export function extract(id: string | number): Record<string, any> | null {
    return withMboById('MAXGROUP', id, function (mbo: psdi.mbo.MboRemote): Record<string, any> {
        const group: Record<string, any> = { groupName: mbo.getString('GROUPNAME') };
        putExtractedValues(group, mbo, HEADER_FIELDS);
        const template = mbo.isNull('SCTEMPLATEID') ? null : mbo.getMboSet('SCTEMPLATE').moveFirst();
        if (template) {
            group.startCenterTemplate = template.getString('CONTENTUID');
        }
        const applicationAuthorizations = extractChildren(mbo, 'APPLICATIONAUTH', null, 'app, optionname', function (auth: psdi.mbo.MboRemote) {
            const row: Record<string, any> = { app: auth.getString('APP'), optionName: auth.getString('OPTIONNAME') };
            putExtractedValues(row, auth, [['conditionNum', 'CONDITIONNUM']]);
            return row;
        });
        if (applicationAuthorizations.length > 0) {
            group.applicationAuthorizations = applicationAuthorizations;
        }
        const dataRestrictions = extractChildren(
            mbo,
            'SECURITYRESTRICT',
            null,
            'app, objectname, attributename, type, restriction',
            function (restriction: psdi.mbo.MboRemote) {
                const row: Record<string, any> = {};
                putExtractedValues(row, restriction, [
                    ['app', 'APP'],
                    ['objectName', 'OBJECTNAME'],
                    ['attributeName', 'ATTRIBUTENAME'],
                    ['type', 'TYPE'],
                    ['restriction', 'RESTRICTION'],
                    ['conditionNum', 'CONDITIONNUM'],
                    ['reevaluate', 'REEVALUATE', 'boolean']
                ]);
                return row;
            }
        );
        if (dataRestrictions.length > 0) {
            group.dataRestrictions = dataRestrictions;
        }
        return group;
    });
}

/** Maximo does not check that a granted signature option exists, so every grant is checked before anything is written. */
export function prepare(groups: MaximoSecurityGroup[]): void {
    groups.forEach(function (group: MaximoSecurityGroup): void {
        group.applicationAuthorizations.forEach(function (auth: MaximoSecurityGroupApplicationAuthorization): void {
            if (!group._delete && !auth._delete && findMissingSigoptions(auth.app, [auth.optionName]).length > 0) {
                throw new Error('Security group ' + group.groupName + ' grants signature option ' + auth.optionName + ' of ' + auth.app + ', which does not exist.');
            }
        });
    });
}

export function process(group: MaximoSecurityGroup): void {
    const key = snapshotKey(SNAPSHOT_OBJECT, retainIdentityOf(group));
    let mboSet: psdi.mbo.MboSetRemote | null = null;
    try {
        mboSet = MXServer.getMXServer().getMboSet('MAXGROUP', currentUserInfo());

        if (group._delete) {
            updateProgress('Deleting security group ' + group.groupName);
            deleteSecurityGroup(mboSet, group);
            deleteSnapshot(key);
            updateProgress('Deleted security group ' + group.groupName);
        } else {
            updateProgress('Adding/Updating security group ' + group.groupName);
            addOrUpdateSecurityGroup(mboSet, group, key);
            deleteSnapshot(key);
            updateProgress('Added/Updated security group ' + group.groupName);
        }
    } finally {
        close(mboSet);
    }
}

function deleteSecurityGroup(mboSet: psdi.mbo.MboSetRemote, group: MaximoSecurityGroup): void {
    const mbo = findSecurityGroup(mboSet, group.groupName);
    if (!mbo) return;
    mbo.delete();
    mboSet.save();
}

function addOrUpdateSecurityGroup(mboSet: psdi.mbo.MboSetRemote, group: MaximoSecurityGroup, key: string): void {
    const existing = findSecurityGroup(mboSet, group.groupName);

    if (hasRetainDeclarations(group)) {
        let snapshot = readSnapshot(key);
        if (!snapshot && existing) {
            snapshot = captureExistingState('securitygroups', existing.getUniqueIDValue());
            if (!snapshot) {
                throw Error(
                    'Security group ' + group.groupName + ' has an existing record whose state could not be captured, so its retained values cannot be preserved.'
                );
            }
            writeSnapshot(key, snapshot);
        }

        group = applyRetainedValues(group, snapshot ? new MaximoSecurityGroup(snapshot) : null);
    }

    let mbo = existing;
    if (!mbo) {
        mbo = mboSet.add();
        mbo.setValue('GROUPNAME', group.groupName);
    }
    HEADER_FIELDS.forEach((field) => setValue(mbo, field[1], (group as any)[field[0]]));
    applyStartCenterTemplate(mbo, group.startCenterTemplate);
    applyApplicationAuthorizations(mbo, group);
    applyDataRestrictions(mbo, group);

    mboSet.save();
}

/** The template is referenced by its CONTENTUID, which is the same on every server, unlike SCTEMPLATEID. */
function applyStartCenterTemplate(mbo: psdi.mbo.MboRemote, contentUid: string | null | undefined): void {
    if (contentUid === null || typeof contentUid === 'undefined') {
        setValue(mbo, 'SCTEMPLATEID', contentUid);
        return;
    }
    const templateId = withMboSet('SCTEMPLATE', function (templateSet: psdi.mbo.MboSetRemote): string | null {
        const sqlf = new SqlFormat('contentuid = :1');
        sqlf.setObject(1, 'SCTEMPLATE', 'CONTENTUID', contentUid);
        templateSet.setWhere(sqlf.format());
        const template = templateSet.moveFirst();
        return template ? template.getString('SCTEMPLATEID') : null;
    });
    if (templateId === null) {
        throw new Error('The start center template ' + contentUid + ' of security group ' + mbo.getString('GROUPNAME') + ' does not exist.');
    }
    mbo.setValue('SCTEMPLATEID', templateId);
}

/**
 * Grants the payload does not list are kept. APP is set without validation, since Maximo validates it against
 * applications only and grants also go to object structures.
 */
function applyApplicationAuthorizations(mbo: psdi.mbo.MboRemote, group: MaximoSecurityGroup): void {
    if (group.applicationAuthorizations.length === 0) {
        return;
    }
    const authSet = mbo.getMboSet('APPLICATIONAUTH');
    const rows = recordsByKey(authSet, (row) => row.getString('APP') + ':' + row.getString('OPTIONNAME'));
    group.applicationAuthorizations.forEach(function (auth: MaximoSecurityGroupApplicationAuthorization): void {
        let row = rows.get(auth.app + ':' + auth.optionName);
        if (auth._delete) {
            if (row) row.delete();
            return;
        }
        if (!row) {
            row = authSet.add();
            applyValues(row, [
                ['APP', auth.app, MboConstants.NOVALIDATION],
                ['OPTIONNAME', auth.optionName]
            ]);
        }
        setValue(row, 'CONDITIONNUM', auth.conditionNum);
    });
}

/** Restrictions the payload does not list are kept. TYPE and RESTRICTION are synonym domains, so rows are matched by their internal values. */
function applyDataRestrictions(mbo: psdi.mbo.MboRemote, group: MaximoSecurityGroup): void {
    if (group.dataRestrictions.length === 0) {
        return;
    }
    const keyOf = (values: any[], row?: psdi.mbo.MboRemote): string =>
        [values[0], values[1], values[2], toInternalSynonymValue('RESTRICTTYPE', values[3], row), toInternalSynonymValue('RESTRICTLEVEL', values[4], row)].join(':');
    const restrictSet = mbo.getMboSet('SECURITYRESTRICT');
    const rows = recordsByKey(restrictSet, (row) => keyOf(['APP', 'OBJECTNAME', 'ATTRIBUTENAME', 'TYPE', 'RESTRICTION'].map((attribute) => row.getString(attribute)), row));
    group.dataRestrictions.forEach(function (restriction: MaximoSecurityGroupDataRestriction): void {
        let row = rows.get(keyOf([restriction.app || '', restriction.objectName, restriction.attributeName || '', restriction.type, restriction.restriction]));
        if (restriction._delete) {
            if (row) row.delete();
            return;
        }
        if (!row) {
            row = restrictSet.add();
            applyValues(row, [
                ['TYPE', toExternalSynonymValue('RESTRICTTYPE', restriction.type, row)],
                ['OBJECTNAME', restriction.objectName],
                ['ATTRIBUTENAME', restriction.attributeName],
                ['RESTRICTION', toExternalSynonymValue('RESTRICTLEVEL', restriction.restriction, row)],
                ['APP', restriction.app]
            ]);
        }
        applyValues(row, [
            ['CONDITIONNUM', restriction.conditionNum],
            ['REEVALUATE', restriction.reevaluate]
        ]);
    });
}

function findSecurityGroup(mboSet: psdi.mbo.MboSetRemote, groupName: string): psdi.mbo.MboRemote | null {
    const sqlf = new SqlFormat('groupname = :1');
    sqlf.setObject(1, 'MAXGROUP', 'GROUPNAME', groupName);
    mboSet.setWhere(sqlf.format());
    mboSet.reset();
    return mboSet.moveFirst();
}

export interface MaximoSecurityGroupInput {
    _delete?: boolean;
    groupName: string;
    startCenterTemplate?: string | null;
    applicationAuthorizations?: any[];
    dataRestrictions?: any[];
    _retain?: any;
    [field: string]: any;
}

export class MaximoSecurityGroup {
    static _keys = ['groupName'];

    _delete = false;
    groupName: string;
    startCenterTemplate?: string | null;
    description?: string | null;
    defaultApp?: string | null;
    workCenter?: string | null;
    independent?: boolean | null;
    authAllSites?: boolean | null;
    authAllGls?: boolean | null;
    authAllStorerooms?: boolean | null;
    authLaborAll?: boolean | null;
    authLaborCrew?: boolean | null;
    authLaborSelf?: boolean | null;
    authLaborSuper?: boolean | null;
    authPersonGroup?: boolean | null;
    authAllRepFacs?: boolean | null;
    nullRepFac?: boolean | null;
    sideNav?: boolean | null;
    passwordDuration?: number | null;
    passwordWarning?: number | null;
    maxSchedReport?: number | null;
    adhocCreateLimit?: number | null;
    reportStopLimit?: number | null;
    applicationAuthorizations: MaximoSecurityGroupApplicationAuthorization[];
    dataRestrictions: MaximoSecurityGroupDataRestriction[];
    _retain: any = [];

    constructor(input: MaximoSecurityGroupInput) {
        requireKeys(MaximoSecurityGroup, input, 'security group');
        this.groupName = input.groupName;
        this._delete = booleanOrDefault(input._delete, this._delete);
        this.startCenterTemplate = input.startCenterTemplate;
        this.description = input.description;
        this.defaultApp = input.defaultApp;
        this.workCenter = input.workCenter;
        this.independent = input.independent;
        this.authAllSites = input.authAllSites;
        this.authAllGls = input.authAllGls;
        this.authAllStorerooms = input.authAllStorerooms;
        this.authLaborAll = input.authLaborAll;
        this.authLaborCrew = input.authLaborCrew;
        this.authLaborSelf = input.authLaborSelf;
        this.authLaborSuper = input.authLaborSuper;
        this.authPersonGroup = input.authPersonGroup;
        this.authAllRepFacs = input.authAllRepFacs;
        this.nullRepFac = input.nullRepFac;
        this.sideNav = input.sideNav;
        this.passwordDuration = input.passwordDuration;
        this.passwordWarning = input.passwordWarning;
        this.maxSchedReport = input.maxSchedReport;
        this.adhocCreateLimit = input.adhocCreateLimit;
        this.reportStopLimit = input.reportStopLimit;
        this.applicationAuthorizations = arrayOrEmpty(input.applicationAuthorizations).map(
            (row) => new MaximoSecurityGroupApplicationAuthorization(row)
        );
        this.dataRestrictions = arrayOrEmpty(input.dataRestrictions).map((row) => new MaximoSecurityGroupDataRestriction(row));
        this._retain = valueOrDefault(input._retain, this._retain);

        const owner = 'Security group ' + this.groupName;
        rejectDuplicates(owner, 'application authorization', this.applicationAuthorizations, MaximoSecurityGroupApplicationAuthorization._keys);
        rejectDuplicates(owner, 'data restriction', this.dataRestrictions, MaximoSecurityGroupDataRestriction._keys);
    }
}

export class MaximoSecurityGroupApplicationAuthorization {
    static _keys = ['app', 'optionName'];

    _delete = false;
    app: string;
    optionName: string;
    conditionNum: string | null;
    _retain: any = [];

    constructor(input: any) {
        requireKeys(MaximoSecurityGroupApplicationAuthorization, input, 'application authorization');
        this._delete = booleanOrDefault(input._delete, this._delete);
        this.app = input.app;
        this.optionName = input.optionName;
        this.conditionNum = valueOrDefault(input.conditionNum, null);
        this._retain = valueOrDefault(input._retain, this._retain);
    }
}

export class MaximoSecurityGroupDataRestriction {
    static _keys = ['app', 'objectName', 'attributeName', 'type', 'restriction'];

    _delete = false;
    app: string | null;
    objectName: string;
    attributeName: string | null;
    type: string;
    restriction: string;
    conditionNum: string | null;
    reevaluate: boolean;
    _retain: any = [];

    constructor(input: any) {
        requireKeys({ _keys: ['objectName', 'type', 'restriction'] }, input, 'data restriction');
        this._delete = booleanOrDefault(input._delete, this._delete);
        this.app = valueOrDefault(input.app, null);
        this.objectName = input.objectName;
        this.attributeName = valueOrDefault(input.attributeName, null);
        this.type = input.type;
        this.restriction = input.restriction;
        this.conditionNum = valueOrDefault(input.conditionNum, null);
        this.reevaluate = booleanOrDefault(input.reevaluate, true);
        this._retain = valueOrDefault(input._retain, this._retain);
    }
}
