/// <reference path="../../globals.d.ts" />
/// <reference path="../../manage-facade.d.ts" />

import {
    applyOptionalValues,
    applyValues,
    applyWritableValues,
    arrayOrEmpty,
    attributeExists,
    booleanOrDefault,
    close,
    currentUserInfo,
    listRecords,
    rejectDuplicates,
    requireKeys,
    setValue,
    SummaryItem,
    toExternalSynonymValue,
    updateProgress,
    updateWarning,
    valueOrDefault,
    withMboById
} from '../core/util';
import { applyRetainedValues, hasRetainDeclarations, retainIdentityOf } from '../core/retained-values';
import { deleteSnapshot, readSnapshot, snapshotKey, writeSnapshot } from '../core/snapshot-store';
import { captureExistingState } from '../core/capture';
import { extractSignatureOptions, MaximoSignatureOption, MaximoSignatureOptionInput, applySignatureOptions } from './signature-options';

var MXServer = Java.type('psdi.server.MXServer');
var SqlFormat = Java.type('psdi.mbo.SqlFormat');
var MboConstants = Java.type('psdi.mbo.MboConstants');

/** The Maximo object an integration object snapshot is keyed by. */
export const SNAPSHOT_OBJECT = 'MAXINTOBJECT';

export function list(): SummaryItem[] {
    return listRecords('MAXINTOBJECT', ['INTOBJECTNAME', 'DESCRIPTION'], 'INTOBJECTNAME');
}

export function extract(id: string | number): Record<string, any> | null {
    return withMboById('MAXINTOBJECT', id, function (maxIntObject: psdi.mbo.MboRemote): Record<string, any> {
        const intObject: Record<string, any> = {
            intObjectName: maxIntObject.getString('INTOBJECTNAME'),
            description: maxIntObject.getString('DESCRIPTION'),
            useWith: maxIntObject.getString('USEWITH')
        };

        if (maxIntObject.getBoolean('QUERYONLY')) {
            intObject.queryOnly = true;
        }
        if (maxIntObject.getBoolean('FLATSUPPORTED')) {
            intObject.flatSupported = true;
        }
        if (maxIntObject.getBoolean('LOADQUERYFROMAPP')) {
            intObject.loadQueryFromApp = true;
        }
        if (maxIntObject.getBoolean('USEOSSECURITY')) {
            intObject.useOSSecurity = true;
        }
        if (maxIntObject.getBoolean('SELFREFERENCING')) {
            intObject.selfReferencing = true;
        }
        if (!maxIntObject.isNull('AUTHAPP')) {
            intObject.authApp = maxIntObject.getString('AUTHAPP');
        }
        if (!maxIntObject.isNull('DEFCLASS')) {
            intObject.defClass = maxIntObject.getString('DEFCLASS');
        }
        if (!maxIntObject.isNull('PROCCLASS')) {
            intObject.procClass = maxIntObject.getString('PROCCLASS');
        }
        if (!maxIntObject.isNull('SEARCHATTRS')) {
            intObject.searchAttrs = maxIntObject.getString('SEARCHATTRS');
        }
        if (!maxIntObject.isNull('RESTRICTWHERE')) {
            intObject.restrictWhere = maxIntObject.getString('RESTRICTWHERE');
        }
        if (!maxIntObject.isNull('MODULE')) {
            intObject.module = maxIntObject.getString('MODULE');
        }
        if (attributeExists('MAXINTOBJECT', 'AUTOPAGINGTHRESHOLD') && maxIntObject.getInt('AUTOPAGINGTHRESHOLD') !== -1) {
            intObject.autoPagingThreshold = maxIntObject.getInt('AUTOPAGINGTHRESHOLD');
        }

        const maxIntObjDetailSet = maxIntObject.getMboSet('MAXINTOBJDETAIL');
        maxIntObjDetailSet.setOrderBy('PROCESSORDER');
        maxIntObjDetailSet.reset();
        let maxIntObjDetail = maxIntObjDetailSet.moveFirst();
        if (maxIntObjDetail != null) {
            intObject.maxIntObjDetail = [];
        }

        while (maxIntObjDetail != null) {
            const intObjDetail: Record<string, any> = {
                objectName: maxIntObjDetail.getString('OBJECTNAME')
            };

            if (!maxIntObjDetail.isNull('ALTKEY')) {
                intObjDetail.altKey = maxIntObjDetail.getString('ALTKEY');
            }
            if (maxIntObjDetail.getBoolean('EXCLUDEBYDEFAULT')) {
                intObjDetail.excludeByDefault = true;
            }
            if (maxIntObjDetail.getBoolean('SKIPKEYUPDATE')) {
                intObjDetail.skipKeyUpdate = true;
            }
            if (!maxIntObjDetail.getBoolean('EXCLUDEPARENTKEY')) {
                intObjDetail.excludeParentKey = false;
            }
            if (!maxIntObjDetail.getBoolean('DELETEONCREATE')) {
                intObjDetail.deleteOnCreate = false;
            }
            if (maxIntObjDetail.getBoolean('PROPAGATEEVENT')) {
                intObjDetail.propagateEvent = true;
            }
            if (maxIntObjDetail.getBoolean('INVOKEEXECUTE')) {
                intObjDetail.invokeExecute = true;
            }
            if (!maxIntObjDetail.isNull('FDRESOURCE')) {
                intObjDetail.fdResource = maxIntObjDetail.getString('FDRESOURCE');
            }
            if (!maxIntObjDetail.isNull('PARENTOBJNAME')) {
                intObjDetail.parentObjName = maxIntObjDetail.getString('PARENTOBJNAME');
            }
            if (!maxIntObjDetail.isNull('RELATION')) {
                intObjDetail.relation = maxIntObjDetail.getString('RELATION');
            }
            if (!maxIntObjDetail.isNull('OBJECTORDER')) {
                intObjDetail.objectOrder = maxIntObjDetail.getInt('OBJECTORDER');
            }

            const maxIntObjColsSet = maxIntObjDetail.getMboSet('MAXINTOBJCOLS');
            let maxIntObjCols = maxIntObjColsSet.moveFirst();
            if (maxIntObjCols != null) {
                intObjDetail.maxIntObjCols = [];
            }
            while (maxIntObjCols != null) {
                intObjDetail.maxIntObjCols.push({
                    name: maxIntObjCols.getString('NAME'),
                    intObjFldType: maxIntObjCols.getString('INTOBJFLDTYPE')
                });
                maxIntObjCols = maxIntObjColsSet.moveNext();
            }

            const maxIntObjAliasSet = maxIntObjDetail.getMboSet('MAXINTOBJALIAS');
            let maxIntObjAlias = maxIntObjAliasSet.moveFirst();
            if (maxIntObjAlias != null) {
                intObjDetail.maxIntObjAlias = [];
            }
            while (maxIntObjAlias != null) {
                intObjDetail.maxIntObjAlias.push({
                    name: maxIntObjAlias.getString('NAME'),
                    aliasName: maxIntObjAlias.getString('ALIASNAME')
                });
                maxIntObjAlias = maxIntObjAliasSet.moveNext();
            }

            const objectAppAuthSet = maxIntObjDetail.getMboSet('$objectappauth', 'OBJECTAPPAUTH', 'objectname = :objectname');
            let objectAppAuth = objectAppAuthSet.moveFirst();
            if (objectAppAuth != null) {
                intObjDetail.objectAppAuth = [];
            }
            while (objectAppAuth != null) {
                intObjDetail.objectAppAuth.push({
                    context: objectAppAuth.getString('CONTEXT'),
                    description: objectAppAuth.getString('DESCRIPTION'),
                    authApp: objectAppAuth.getString('AUTHAPP')
                });
                objectAppAuth = objectAppAuthSet.moveNext();
            }

            intObject.maxIntObjDetail.push(intObjDetail);
            maxIntObjDetail = maxIntObjDetailSet.moveNext();
        }

        const signatureOptions = extractSignatureOptions(maxIntObject);
        if (signatureOptions.length > 0) {
            intObject.signatureOptions = signatureOptions;
        }

        const osOSLCActionSet = maxIntObject.getMboSet('OSOSLCACTION');
        let osOSLCAction = osOSLCActionSet.moveFirst();
        if (osOSLCAction != null) {
            intObject.osOSLCAction = [];
        }
        while (osOSLCAction != null) {
            const action: Record<string, any> = {
                name: osOSLCAction.getString('NAME'),
                description: osOSLCAction.getString('DESCRIPTION'),
                implType: osOSLCAction.getString('IMPLTYPE')
            };
            switch (action.implType) {
                case 'system':
                    action.systemName = osOSLCAction.getString('SYSTEMNAME');
                    break;
                case 'script':
                    action.scriptName = osOSLCAction.getString('SCRIPTNAME');
                    break;
                case 'workflow':
                    action.processName = osOSLCAction.getString('PROCESSNAME');
                    break;
                case 'wsmethod':
                    action.methodName = osOSLCAction.getString('METHODNAME');
                    break;
            }
            if (!osOSLCAction.isNull('OPTIONNAME')) {
                action.optionName = osOSLCAction.getString('OPTIONNAME');
            }
            if (!osOSLCAction.isNull('COLLECTION')) {
                action.collection = osOSLCAction.getBoolean('COLLECTION');
            }
            intObject.osOSLCAction.push(action);
            osOSLCAction = osOSLCActionSet.moveNext();
        }

        const oslcQuerySet = maxIntObject.getMboSet('OSLCQUERY');
        let oslcQuery = oslcQuerySet.moveFirst();
        if (oslcQuery != null) {
            intObject.oslcQuery = [];
        }
        while (oslcQuery != null) {
            const query: Record<string, any> = {
                queryType: oslcQuery.getString('QUERYTYPE')
            };
            switch (query.queryType) {
                case 'appclause':
                    query.app = oslcQuery.getString('APP');
                    query.clauseName = oslcQuery.getString('CLAUSENAME');
                    break;
                case 'method':
                    query.method = oslcQuery.getString('METHOD');
                    query.description = oslcQuery.getString('DESCRIPTION');
                    break;
                case 'osclause':
                    query.clauseName = oslcQuery.getString('CLAUSENAME');
                    query.description = oslcQuery.getString('DESCRIPTION');
                    query.clause = oslcQuery.getString('CLAUSE');
                    query.isPublic = oslcQuery.getBoolean('ISPUBLIC');
                    break;
                case 'script':
                    query.script = oslcQuery.getString('SCRIPTNAME');
                    break;
            }
            intObject.oslcQuery.push(query);
            oslcQuery = oslcQuerySet.moveNext();
        }

        const queryTemplateSet = maxIntObject.getMboSet('QUERYTEMPLATE');
        let queryTemplate = queryTemplateSet.moveFirst();
        if (queryTemplate != null) {
            intObject.queryTemplate = [];
        }
        while (queryTemplate != null) {
            const template: Record<string, any> = {
                templateName: queryTemplate.getString('TEMPLATENAME'),
                description: queryTemplate.getString('DESCRIPTION'),
                owner: queryTemplate.getString('OWNER')
            };
            if (!queryTemplate.isNull('PAGESIZE')) {
                template.pageSize = queryTemplate.getInt('PAGESIZE');
            }
            if (!queryTemplate.isNull('ROLE')) {
                template.role = queryTemplate.getString('ROLE');
            }
            if (!queryTemplate.isNull('SEARCHATTRIBUTES')) {
                template.searchAttributes = queryTemplate.getString('SEARCHATTRIBUTES');
            }
            if (!queryTemplate.isNull('TIMELINEATTRIBUTE')) {
                template.timelineAttributes = queryTemplate.getString('TIMELINEATTRIBUTE');
            }
            if (!queryTemplate.getBoolean('ISPUBLIC')) {
                template.isPublic = false;
            }

            const queryTemplateAttrSet = queryTemplate.getMboSet('QUERYTEMPLATEATTR');
            let queryTemplateAttr = queryTemplateAttrSet.moveFirst();
            if (queryTemplateAttr != null) {
                template.queryTemplateAttr = [];
            }
            while (queryTemplateAttr != null) {
                const attr: Record<string, any> = {
                    selectAttrName: queryTemplateAttr.getString('SELECTATTRNAME')
                };
                if (!queryTemplateAttr.isNull('TITLE')) {
                    attr.title = queryTemplateAttr.getString('TITLE');
                }
                if (!queryTemplateAttr.isNull('SELECTORDER')) {
                    attr.selectOrder = queryTemplateAttr.getInt('SELECTORDER');
                }
                if (!queryTemplateAttr.isNull('ALIAS')) {
                    attr.alias = queryTemplateAttr.getString('ALIAS');
                }
                if (queryTemplateAttr.getBoolean('SORTBYON')) {
                    attr.sortByOn = true;
                }
                if (queryTemplateAttr.getBoolean('ASCENDING')) {
                    attr.ascending = true;
                }
                if (!queryTemplateAttr.isNull('SORTBYORDER')) {
                    attr.sortByOrder = queryTemplateAttr.getInt('SORTBYORDER');
                }
                template.queryTemplateAttr.push(attr);
                queryTemplateAttr = queryTemplateAttrSet.moveNext();
            }

            intObject.queryTemplate.push(template);
            queryTemplate = queryTemplateSet.moveNext();
        }

        return intObject;
    });
}

/** Whether the object structure is a product one, which a deployment never changes or deletes. */
export function isPredefined(intObjectName: string): boolean {
    const maximo: psdi.server.MXServer = MXServer.getMXServer();
    let mboSet: psdi.mbo.MboSetRemote | null = null;
    try {
        mboSet = maximo.getMboSet('MAXINTOBJECT', currentUserInfo());
        const sqlf = new SqlFormat('intobjectname = :1 and userdefined = 0');
        sqlf.setObject(1, 'MAXINTOBJECT', 'INTOBJECTNAME', intObjectName);
        mboSet.setWhere(sqlf.format());
        return !mboSet.isEmpty();
    } finally {
        close(mboSet);
    }
}

export type MaximoIntegrationObjectFieldType = 'EXCLUDE' | 'NONPERSISTENT';
export type MaximoOSLCActionImplementationType = 'script' | 'system' | 'workflow' | 'wsmethod';
export type MaximoOSLCQueryType = 'appclause' | 'method' | 'osclause' | 'script';

interface MaximoGroup {
    groupName: string;
    options: string[];
}

export function process(integrationObject: MaximoIntegrationObject): void {
    const maximo: psdi.server.MXServer = MXServer.getMXServer();
    const key = snapshotKey(SNAPSHOT_OBJECT, retainIdentityOf(integrationObject));
    let mboSet: psdi.mbo.MboSetRemote | null = null;
    try {
        mboSet = maximo.getMboSet('MAXINTOBJECT', currentUserInfo());

        if (integrationObject._delete) {
            updateProgress('Deleting integration object ' + integrationObject.intObjectName);
            deleteIntegrationObject(mboSet, integrationObject);
            deleteSnapshot(key);
            updateProgress('Deleted integration object ' + integrationObject.intObjectName);
        } else {
            updateProgress('Adding/Updating integration object ' + integrationObject.intObjectName);
            addOrUpdateIntegrationObject(mboSet, integrationObject, key);
            deleteSnapshot(key);
            updateProgress('Added/Updated integration object ' + integrationObject.intObjectName);
        }
    } finally {
        close(mboSet);
    }
}

function deleteIntegrationObject(mboSet: psdi.mbo.MboSetRemote, integrationObject: MaximoIntegrationObject): void {
    const mbo = findIntegrationObject(mboSet, integrationObject.intObjectName);
    if (!mbo) return;
    deleteNonCascadingChildren(mbo);
    mbo.delete();
    saveDeletedIntegrationObject(mboSet);
    reloadObjectStructureCache();
}

// WSIOTXN stops the save from refreshing the cache for the deleted name, which fails on MAS 9.2 with
// iface#oslcloaderr.
function saveDeletedIntegrationObject(mboSet: psdi.mbo.MboSetRemote): void {
    const IntegrationContext = Java.type('psdi.iface.mic.IntegrationContext');
    let context = IntegrationContext.getCurrentContext();
    const createdContext = !context;
    if (createdContext) {
        context = IntegrationContext.createCurrentContext();
    }
    const previous = context.getProperty('WSIOTXN');
    try {
        context.setProperty('WSIOTXN', '1');
        mboSet.save();
    } finally {
        if (createdContext) {
            IntegrationContext.destroyCurrentContext();
        } else if (previous === null) {
            context.removeProperty('WSIOTXN');
        } else {
            context.setProperty('WSIOTXN', previous);
        }
    }
}

// Reloads every object structure. A recreate skips it: saving the new object structure refreshes the cache for its name.
function reloadObjectStructureCache(): void {
    Java.type('psdi.server.MXServer').getMXServer().reloadMaximoCache(Java.type('psdi.iface.mos.ObjectStructureCache').getInstance().getName(), true);
}

function addOrUpdateIntegrationObject(mboSet: psdi.mbo.MboSetRemote, integrationObject: MaximoIntegrationObject, key: string): void {
    let existing = findIntegrationObject(mboSet, integrationObject.intObjectName);
    const existingGroups: MaximoGroup[] = [];

    // Captured before the security groups and the object structure itself are deleted.
    if (hasRetainDeclarations(integrationObject)) {
        let snapshot = readSnapshot(key);
        if (!snapshot && existing) {
            snapshot = captureExistingState('integrationobjects', existing.getUniqueIDValue());
            if (!snapshot) {
                throw Error(
                    'Integration object ' +
                        integrationObject.intObjectName +
                        ' has an existing record whose state could not be captured, so its retained values cannot be preserved.'
                );
            }
            writeSnapshot(key, snapshot);
        }

        applyDefaultTemplateOwner(integrationObject, mboSet.getUserInfo().getPersonId());
        integrationObject = applyRetainedValues(integrationObject, snapshot ? new MaximoIntegrationObject(snapshot) : null);
    }

    if (existing) {
        // if the current object has os security then we need to remove the groups from that first then put it back.
        if (existing.getBoolean('USEOSSECURITY')) {
            collectAndDeleteExistingSecurityGroups(integrationObject.intObjectName, existingGroups);
            mboSet.reset();
            existing = mboSet.getMboForUniqueId(existing.getUniqueIDValue());
        }

        updateProgress('Deleting the existing integration object ' + integrationObject.intObjectName);
        deleteNonCascadingChildren(existing);
        existing.delete();
        saveDeletedIntegrationObject(mboSet);
        mboSet.reset();
    }

    updateProgress('Saving integration object ' + integrationObject.intObjectName);
    const mbo = mboSet.add();
    const uniqueId = mbo.getUniqueIDValue();

    try {
        applyIntegrationObjectValues(mbo, integrationObject);
        mboSet.save();
    } catch (error) {
        // The cache still holds the deleted object structure.
        if (existing) {
            reloadObjectStructureCache();
        }
        throw error;
    }

    // MAS 9 validates OSLC actions, queries and query templates against the object structure cache,
    // which only knows saved object structures. Signature options follow the save that creates the
    // standard options of a secured object structure, so a payload that repeats them updates them.
    updateProgress('Applying signature options, OSLC actions, queries and query templates of ' + integrationObject.intObjectName);
    const savedMbo = mboSet.getMboForUniqueId(uniqueId);
    // The recreate removed the options the payload does not declare, except the standard ones Maximo generates.
    applySignatureOptions(savedMbo, integrationObject.signatureOptions, false);
    applyOSLCActions(savedMbo, integrationObject);
    applyOSLCQueries(savedMbo, integrationObject.oslcQuery);
    applyQueryTemplates(savedMbo, integrationObject.queryTemplate);
    mboSet.save();

    if (integrationObject.useOSSecurity && existingGroups.length > 0) {
        updateProgress('Restoring security group authorizations of ' + integrationObject.intObjectName);
        restoreExistingSecurityGroups(mboSet.getMboForUniqueId(uniqueId), integrationObject.intObjectName, existingGroups);
    }
}

/** A query template is keyed by its owner, which Maximo sets on save, so a retained template only matches with it set first. */
function applyDefaultTemplateOwner(integrationObject: MaximoIntegrationObject, owner: string): void {
    integrationObject.queryTemplate.forEach(function (template: MaximoQueryTemplate): void {
        if (template.owner === null) {
            template.owner = owner;
        }
    });
}

function findIntegrationObject(mboSet: psdi.mbo.MboSetRemote, intObjectName: string): psdi.mbo.MboRemote | null {
    const sqlf = new SqlFormat('intobjectname = :1');
    sqlf.setObject(1, 'MAXINTOBJECT', 'INTOBJECTNAME', intObjectName);
    mboSet.setWhere(sqlf.format());
    mboSet.reset();
    return mboSet.moveFirst();
}

function deleteNonCascadingChildren(mbo: psdi.mbo.MboRemote): void {
    // manually delete the olscquery and querytemplate objects because they are not automatically removed.
    mbo.getMboSet('OSLCQUERY').deleteAll();
    mbo.getMboSet('QUERYTEMPLATE').deleteAll();
}

function collectAndDeleteExistingSecurityGroups(intObjectName: string, existingGroups: MaximoGroup[]): void {
    const maximo: psdi.server.MXServer = MXServer.getMXServer();
    let applicationAuthSet: psdi.mbo.MboSetRemote | null = null;

    try {
        applicationAuthSet = maximo.getMboSet('APPLICATIONAUTH', currentUserInfo());
        const sqlf = new SqlFormat('app = :1');
        sqlf.setObject(1, 'APPLICATIONAUTH', 'APP', intObjectName);
        applicationAuthSet.setWhere(sqlf.format());
        applicationAuthSet.setOrderBy('groupname');

        let group: MaximoGroup = { groupName: '', options: [] };
        let applicationAuth = applicationAuthSet.moveFirst();

        while (applicationAuth) {
            if (group.groupName !== applicationAuth.getString('GROUPNAME')) {
                if (group.options.length > 0) {
                    existingGroups.push(group);
                }
                group = {
                    groupName: applicationAuth.getString('GROUPNAME'),
                    options: []
                };
            }

            group.options.push(applicationAuth.getString('OPTIONNAME'));
            applicationAuth.delete();
            applicationAuth = applicationAuthSet.moveNext();
        }

        // push the final group.
        if (group.options.length > 0) {
            existingGroups.push(group);
        }

        applicationAuthSet.save();
    } finally {
        close(applicationAuthSet);
    }
}

function restoreExistingSecurityGroups(mbo: psdi.mbo.MboRemote, intObjectName: string, existingGroups: MaximoGroup[]): void {
    const validOptions = collectSigOptionNames(mbo);
    const maximo: psdi.server.MXServer = MXServer.getMXServer();
    let applicationAuthSet: psdi.mbo.MboSetRemote | null = null;

    try {
        applicationAuthSet = maximo.getMboSet('APPLICATIONAUTH', currentUserInfo());

        existingGroups.forEach(function (group: MaximoGroup): void {
            group.options.forEach(function (option: string): void {
                if (validOptions.indexOf(option) === -1) {
                    return;
                }

                const applicationAuth = applicationAuthSet.add();
                setValue(applicationAuth, 'GROUPNAME', group.groupName);
                setValue(applicationAuth, 'APP', intObjectName, MboConstants.NOVALIDATION);
                setValue(applicationAuth, 'OPTIONNAME', option);
            });
        });

        applicationAuthSet.save();
    } finally {
        close(applicationAuthSet);
    }
}

function collectSigOptionNames(mbo: psdi.mbo.MboRemote): string[] {
    const sigOptionNames: string[] = [];
    const sigOptionSet = mbo.getMboSet('$sigoptions', 'SIGOPTION', 'app = :intobjectname');
    let sigOption = sigOptionSet.moveFirst();

    while (sigOption) {
        sigOptionNames.push(sigOption.getString('OPTIONNAME'));
        sigOption = sigOptionSet.moveNext();
    }

    return sigOptionNames;
}

function applyIntegrationObjectValues(mbo: psdi.mbo.MboRemote, integrationObject: MaximoIntegrationObject): void {
    if (mbo.toBeAdded()) {
        setValue(mbo, 'INTOBJECTNAME', integrationObject.intObjectName);
    }

    applyValues(mbo, [
        ['DESCRIPTION', integrationObject.description],
        ['USEWITH', toExternalSynonymValue('INTUSEWITH', integrationObject.useWith, mbo)],
        ['QUERYONLY', integrationObject.queryOnly],
        ['LOADQUERYFROMAPP', integrationObject.loadQueryFromApp],
        ['SELFREFERENCING', integrationObject.selfReferencing],
        ['DEFCLASS', integrationObject.defClass],
        ['PROCCLASS', integrationObject.procClass],
        ['SEARCHATTRS', integrationObject.searchAttrs],
        ['RESTRICTWHERE', integrationObject.restrictWhere],
        ['MODULE', integrationObject.module]
    ]);

    applyWritableValues(mbo, [['FLATSUPPORTED', integrationObject.flatSupported]]);

    setValue(mbo, 'AUTOPAGINGTHRESHOLD', integrationObject.autoPagingThreshold);

    applyIntegrationObjectDetails(mbo, integrationObject);

    if (!integrationObject.useOSSecurity && integrationObject.authApp) {
        setValue(mbo, 'AUTHAPP', integrationObject.authApp);
    } else if (integrationObject.useOSSecurity) {
        setValue(mbo, 'USEOSSECURITY', integrationObject.useOSSecurity);
    }
}

function applyIntegrationObjectDetails(mbo: psdi.mbo.MboRemote, integrationObject: MaximoIntegrationObject): void {
    const maxIntObjDetailSet = mbo.getMboSet('MAXINTOBJDETAIL');

    integrationObject.maxIntObjDetail.forEach(function (detail: MaximoIntegrationObjectDetail): void {
        const maxIntObjDetail = maxIntObjDetailSet.add();

        applyValues(maxIntObjDetail, [
            ['OBJECTNAME', detail.objectName],
            ['ALTKEY', detail.altKey],
            ['EXCLUDEBYDEFAULT', detail.excludeByDefault],
            ['SKIPKEYUPDATE', detail.skipKeyUpdate],
            ['EXCLUDEPARENTKEY', detail.excludeParentKey],
            ['DELETEONCREATE', detail.deleteOnCreate],
            ['PROPAGATEEVENT', detail.propagateEvent],
            ['INVOKEEXECUTE', detail.invokeExecute],
            ['FDRESOURCE', detail.fdResource]
        ]);

        if (detail.parentObjName) {
            applyValues(maxIntObjDetail, [
                ['PARENTOBJNAME', detail.parentObjName],
                ['RELATION', detail.relation],
                ['OBJECTORDER', detail.objectOrder]
            ]);
        }

        applyIntegrationObjectColumns(maxIntObjDetail, detail.maxIntObjCols);
        applyIntegrationObjectAliases(maxIntObjDetail, detail.maxIntObjAlias);
        applyObjectApplicationAuth(maxIntObjDetail, detail.objectAppAuth);
    });
}

function applyIntegrationObjectColumns(mbo: psdi.mbo.MboRemote, columns: MaximoIntegrationObjectColumn[]): void {
    const maxIntObjColsSet = mbo.getMboSet('MAXINTOBJCOLS');

    columns.forEach(function (column: MaximoIntegrationObjectColumn): void {
        const maxIntObjCols = maxIntObjColsSet.add();
        applyValues(maxIntObjCols, [
            ['NAME', column.name],
            ['INTOBJFLDTYPE', column.intObjFldType]
        ]);
    });
}

function applyIntegrationObjectAliases(mbo: psdi.mbo.MboRemote, aliases: MaximoIntegrationObjectAlias[]): void {
    const maxIntObjAliasSet = mbo.getMboSet('MAXINTOBJALIAS');

    aliases.forEach(function (alias: MaximoIntegrationObjectAlias): void {
        const maxIntObjAlias = maxIntObjAliasSet.add();
        applyValues(maxIntObjAlias, [
            ['NAME', alias.name],
            ['ALIASNAME', alias.aliasName]
        ]);
    });
}

// OBJECTAPPAUTH is a global table keyed by CONTEXT and OBJECTNAME that object structures can share, so
// records are merged rather than owned: added when missing, updated otherwise, and never deleted.
function applyObjectApplicationAuth(maxIntObjDetail: psdi.mbo.MboRemote, auths: MaximoObjectApplicationAuth[]): void {
    auths.forEach(function (auth: MaximoObjectApplicationAuth, index: number): void {
        const sqlf = new SqlFormat(maxIntObjDetail, 'objectname = :objectname and context = :1');
        sqlf.setObject(1, 'OBJECTAPPAUTH', 'CONTEXT', auth.context);
        const objectAppAuthSet = maxIntObjDetail.getMboSet('$objectappauth' + index, 'OBJECTAPPAUTH', sqlf.format());

        let objectAppAuth = objectAppAuthSet.moveFirst();

        if (!objectAppAuth) {
            objectAppAuth = objectAppAuthSet.add();
            applyValues(objectAppAuth, [
                ['CONTEXT', auth.context],
                ['OBJECTNAME', maxIntObjDetail.getString('OBJECTNAME')]
            ]);
        }

        applyValues(objectAppAuth, [
            ['AUTHAPP', auth.authApp],
            ['DESCRIPTION', auth.description]
        ]);
    });
}

function applyOSLCActions(mbo: psdi.mbo.MboRemote, integrationObject: MaximoIntegrationObject): void {
    const osOSLCActionSet = mbo.getMboSet('OSOSLCACTION');

    integrationObject.osOSLCAction.forEach(function (action: MaximoOSLCAction): void {
        const osOSLCAction = osOSLCActionSet.add();
        applyValues(osOSLCAction, [
            ['NAME', action.name],
            ['DESCRIPTION', action.description],
            ['IMPLTYPE', action.implType]
        ]);

        switch (action.implType) {
            case 'system':
                setValue(osOSLCAction, 'SYSTEMNAME', action.systemName);
                break;
            case 'script':
                setValue(osOSLCAction, 'SCRIPTNAME', action.scriptName);
                break;
            case 'workflow':
                setValue(osOSLCAction, 'PROCESSNAME', action.processName);
                break;
            case 'wsmethod':
                setValue(osOSLCAction, 'METHODNAME', action.methodName);
                break;
        }

        if (action.optionName) {
            const accessModifier = hasSignatureOption(integrationObject.signatureOptions, action.optionName) ? MboConstants.NOVALIDATION : undefined;
            setValue(osOSLCAction, 'OPTIONNAME', action.optionName, accessModifier);
        }

        setValue(osOSLCAction, 'COLLECTION', action.collection);
    });
}

function hasSignatureOption(options: MaximoSignatureOption[], optionName: string): boolean {
    let index = 0;

    while (index < options.length) {
        if (options[index].optionName === optionName) {
            return true;
        }
        index += 1;
    }

    return false;
}

function applyOSLCQueries(mbo: psdi.mbo.MboRemote, queries: MaximoOSLCQuery[]): void {
    const oslcQuerySet = mbo.getMboSet('OSLCQUERY');

    queries.forEach(function (query: MaximoOSLCQuery): void {
        const oslcQuery = oslcQuerySet.add();
        setValue(oslcQuery, 'QUERYTYPE', query.queryType);

        switch (query.queryType) {
            case 'appclause':
                applyValues(oslcQuery, [
                    ['APP', query.app],
                    ['CLAUSENAME', query.clauseName]
                ]);
                break;
            case 'method':
                applyValues(oslcQuery, [
                    ['METHOD', query.method],
                    ['DESCRIPTION', query.description]
                ]);
                break;
            case 'osclause':
                applyValues(oslcQuery, [
                    ['CLAUSENAME', query.clauseName],
                    ['DESCRIPTION', query.description],
                    ['CLAUSE', query.clause],
                    ['ISPUBLIC', query.isPublic]
                ]);
                break;
            case 'script':
                setValue(oslcQuery, 'SCRIPTNAME', query.script);
                break;
        }
    });
}

function applyQueryTemplates(mbo: psdi.mbo.MboRemote, templates: MaximoQueryTemplate[]): void {
    const queryTemplateSet = mbo.getMboSet('QUERYTEMPLATE');

    templates.forEach(function (template: MaximoQueryTemplate): void {
        const queryTemplate = queryTemplateSet.add();
        applyValues(queryTemplate, [
            ['TEMPLATENAME', template.templateName],
            ['DESCRIPTION', template.description],
            ['PAGESIZE', template.pageSize],
            ['ROLE', template.role],
            ['SEARCHATTRIBUTES', template.searchAttributes],
            ['TIMELINEATTRIBUTE', template.timelineAttributes],
            ['ISPUBLIC', template.isPublic]
        ]);
        applyOptionalValues(queryTemplate, [['OWNER', template.owner, MboConstants.NOACCESSCHECK]]);
        applyQueryTemplateAttributes(queryTemplate, template.queryTemplateAttr);
    });
}

function applyQueryTemplateAttributes(mbo: psdi.mbo.MboRemote, attributes: MaximoQueryTemplateAttribute[]): void {
    const queryTemplateAttrSet = mbo.getMboSet('QUERYTEMPLATEATTR');

    attributes.forEach(function (attribute: MaximoQueryTemplateAttribute): void {
        const queryTemplateAttr = queryTemplateAttrSet.add();
        applyValues(queryTemplateAttr, [
            ['SELECTATTRNAME', attribute.selectAttrName],
            ['TITLE', attribute.title],
            ['SELECTORDER', attribute.selectOrder],
            ['ALIAS', attribute.alias],
            ['SORTBYON', attribute.sortByOn]
        ]);

        // ASCENDING and SORTBYORDER are read only unless SORTBYON is set. MAS 8.11 only unlocks them
        // once SORTBYON is saved, so the access check is skipped.
        if (attribute.sortByOn) {
            applyValues(queryTemplateAttr, [
                ['ASCENDING', attribute.ascending, MboConstants.NOACCESSCHECK],
                ['SORTBYORDER', attribute.sortByOrder, MboConstants.NOACCESSCHECK]
            ]);
        }
    });
}

function lowerCase(value: string | null | undefined): string | null | undefined {
    return typeof value === 'undefined' || value === null ? value : String(value).toLowerCase();
}

function isMissing(value: any): boolean {
    return typeof value === 'undefined' || !value;
}

/** Maximo only accepts a child object once its parent has been added, so objects are sorted by depth. */
function sortDetails(details: MaximoIntegrationObjectDetail[]): MaximoIntegrationObjectDetail[] {
    const parents: { [objectName: string]: string | null } = {};
    const depths: { [objectName: string]: number } = {};
    details.forEach((detail) => (parents[detail.objectName] = detail.parentObjName));

    const depth = (objectName: string, guard: number): number =>
        objectName in depths
            ? depths[objectName]
            : (depths[objectName] = parents[objectName] && guard > 0 ? depth(parents[objectName] as string, guard - 1) + 1 : 0);

    details.forEach((detail) => depth(detail.objectName, details.length));
    return details.sort((a, b) => depths[a.objectName] - depths[b.objectName]);
}

function validateIntegrationObjectInput(input: MaximoIntegrationObjectInput): void {
    if (input._delete === true) {
        return;
    }
    if (typeof input.maxIntObjDetail === 'undefined' || !Array.isArray(input.maxIntObjDetail) || input.maxIntObjDetail.length === 0) {
        throw new Error('The maxIntObjDetail property is required and must an array that contains at least one Maximo Integration Object Detail object.');
    }

    validateIntegrationObjectDetails(input);
    validateOSLCActions(input);
    validateOSLCQueries(input);
    validateQueryTemplates(input);
}

function validateIntegrationObjectDetails(input: MaximoIntegrationObjectInput): void {
    const details = input.maxIntObjDetail as MaximoIntegrationObjectDetailInput[];
    let parentCount = 0;

    details.forEach(function (detail: MaximoIntegrationObjectDetailInput): void {
        if (isMissing(detail.objectName)) {
            throw new Error('The integration object ' + input.intObjectName + ' contains a object detail record that does not contain an object name.');
        }

        if (typeof detail.parentObjName === 'undefined' || !detail.parentObjName) {
            parentCount += 1;
        } else if (isMissing(detail.relation)) {
            throw new Error('The integration object ' + input.intObjectName + ' contains a child object detail record that does not contain a relation name.');
        }
    });

    if (parentCount === 0) {
        throw new Error(
            'The integration object ' +
                input.intObjectName +
                ' does not have a top level object detail record, a top level parent must be defined for an integration object.'
        );
    }

    if (parentCount > 1) {
        throw new Error(
            'The integration object ' +
                input.intObjectName +
                ' has more than one top level object detail record, only one top level parent can be defined for an integration object.'
        );
    }

    const objectNames = details.map(function (detail: MaximoIntegrationObjectDetailInput): string {
        return detail.objectName;
    });

    details.forEach(function (detail: MaximoIntegrationObjectDetailInput): void {
        if (detail.parentObjName && objectNames.indexOf(detail.parentObjName) === -1) {
            throw new Error(
                'The integration object ' +
                    input.intObjectName +
                    ' object ' +
                    detail.objectName +
                    ' has the parent object ' +
                    detail.parentObjName +
                    ', which is not one of its objects.'
            );
        }

        if (Array.isArray(detail.maxIntObjCols)) {
            detail.maxIntObjCols.forEach(function (column: MaximoIntegrationObjectColumnInput): void {
                if (isMissing(column.name)) {
                    throw new Error(
                        'The integration object ' +
                            input.intObjectName +
                            ' object ' +
                            detail.objectName +
                            ' is missing a name property for a maxIntObjCols object.'
                    );
                }
                if (isMissing(column.intObjFldType)) {
                    throw new Error(
                        'The integration object ' +
                            input.intObjectName +
                            ' object ' +
                            detail.objectName +
                            ' is missing a intObjFldType property for a maxIntObjCols object.'
                    );
                }
            });
        }

        if (Array.isArray(detail.maxIntObjAlias) && detail.maxIntObjAlias.length > 0) {
            detail.maxIntObjAlias.forEach(function (alias: MaximoIntegrationObjectAliasInput): void {
                if (isMissing(alias.name)) {
                    throw new Error(
                        'The integration object ' +
                            input.intObjectName +
                            ' object ' +
                            detail.objectName +
                            ' is missing a name property for a maxIntObjAlias object.'
                    );
                }
                if (isMissing(alias.aliasName)) {
                    throw new Error(
                        'The integration object ' +
                            input.intObjectName +
                            ' object ' +
                            detail.objectName +
                            ' is missing a aliasName property for a maxIntObjAlias object.'
                    );
                }
            });
        }

        if (Array.isArray(detail.objectAppAuth)) {
            detail.objectAppAuth.forEach(function (auth: MaximoObjectApplicationAuthInput): void {
                if (isMissing(auth.context)) {
                    throw new Error(
                        'The integration object ' +
                            input.intObjectName +
                            ' object ' +
                            detail.objectName +
                            ' is missing a context property for a objectAppAuth object.'
                    );
                }
            });
        }
    });
}

/** sigOption is the deprecated name of signatureOptions. */
function signatureOptionsOf(input: MaximoIntegrationObjectInput): MaximoSignatureOptionInput[] | null | undefined {
    if (input.signatureOptions && input.sigOption) {
        throw new Error('Integration object ' + input.intObjectName + ' declares both signatureOptions and the deprecated sigOption, declare only signatureOptions.');
    }
    return input.signatureOptions || input.sigOption;
}

function validateOSLCActions(input: MaximoIntegrationObjectInput): void {
    if (!input.osOSLCAction || !Array.isArray(input.osOSLCAction)) {
        return;
    }

    const implTypes = ['script', 'system', 'workflow', 'wsmethod'];
    const optionNames = arrayOrEmpty(signatureOptionsOf(input)).map(function (option: MaximoSignatureOptionInput): string {
        return option.optionName;
    });

    input.osOSLCAction.forEach(function (action: MaximoOSLCActionInput): void {
        if (isMissing(action.name)) {
            throw new Error('A osOSLCAction entry is missing the required name property.');
        }

        if (isMissing(action.implType)) {
            throw new Error('An osOSLCAction entry is missing the required implType property.');
        }

        const implType = lowerCase(action.implType);
        if (implTypes.indexOf(String(implType)) < 0) {
            throw new Error(
                'The osOSLCAction implementation type ' + implType + ' is not valid, ' + implTypes.join(',') + ' are the valid implementation types.'
            );
        }

        if (implType === 'script' && isMissing(action.scriptName)) {
            throw new Error('The osOSLCAction entry is missing the required scriptName property for the implementation type of "script".');
        }
        if (implType === 'system' && isMissing(action.systemName)) {
            throw new Error('The osOSLCAction entry is missing the required systemName property for the implementation type of "system".');
        }
        if (implType === 'workflow' && isMissing(action.processName)) {
            throw new Error('The osOSLCAction entry is missing the required processName property for the implementation type of "workflow".');
        }
        if (implType === 'wsmethod' && isMissing(action.methodName)) {
            throw new Error('The osOSLCAction entry is missing the required methodName property for the implementation type of "wsmethod".');
        }

        // Object structure security creates the standard options, which Maximo validates itself.
        if (action.optionName && !input.useOSSecurity && optionNames.indexOf(action.optionName) === -1) {
            throw new Error(
                'The osOSLCAction ' + action.name + ' requires the signature option ' + action.optionName + ', which is not one of the signatureOptions entries.'
            );
        }
    });
}

function validateOSLCQueries(input: MaximoIntegrationObjectInput): void {
    if (!input.oslcQuery || !Array.isArray(input.oslcQuery)) {
        return;
    }

    const queryTypes = ['appclause', 'method', 'osclause', 'script'];

    input.oslcQuery.forEach(function (query: MaximoOSLCQueryInput): void {
        if (isMissing(query.queryType)) {
            throw new Error('A oslcQuery entry is missing the required queryType property.');
        }

        const queryType = lowerCase(query.queryType);
        if (queryTypes.indexOf(String(queryType)) < 0) {
            throw new Error('The oslcQuery query type ' + queryType + ' is not valid, ' + queryTypes.join(',') + ' are the valid query types.');
        }

        if (queryType === 'appclause') {
            if (isMissing(query.app)) {
                throw new Error('The oslcQuery entry is missing the required app property for the query type of "appclause".');
            }
            if (isMissing(query.clauseName)) {
                throw new Error('The oslcQuery entry is missing the required clauseName property for the query type of "appclause".');
            }
        } else if (queryType === 'method') {
            if (isMissing(query.method)) {
                throw new Error('The oslcQuery entry is missing the required method property for the query type of "method".');
            }
        } else if (queryType === 'osclause') {
            if (isMissing(query.clauseName)) {
                throw new Error('The oslcQuery entry is missing the required clauseName property for the query type of "osclause".');
            }
            if (isMissing(query.clause)) {
                throw new Error('The oslcQuery entry is missing the required clause property for the query type of "osclause".');
            }
        } else if (queryType === 'script' && isMissing(query.script)) {
            throw new Error('The oslcQuery entry is missing the required script property for the query type of "script".');
        }
    });
}

function validateQueryTemplates(input: MaximoIntegrationObjectInput): void {
    if (!input.queryTemplate || !Array.isArray(input.queryTemplate)) {
        return;
    }

    input.queryTemplate.forEach(function (template: MaximoQueryTemplateInput): void {
        if (isMissing(template.templateName)) {
            throw new Error('A queryTemplate entry is missing the required templateName property.');
        }

        if (!template.queryTemplateAttr || !Array.isArray(template.queryTemplateAttr)) {
            return;
        }

        template.queryTemplateAttr.forEach(function (attribute: MaximoQueryTemplateAttributeInput): void {
            if (isMissing(attribute.selectAttrName)) {
                throw new Error('A queryTemplateAttr entry is missing the required selectAttrName property.');
            }
        });
    });
}

export interface MaximoIntegrationObjectColumnInput {
    name: string;
    intObjFldType: MaximoIntegrationObjectFieldType;
}

export class MaximoIntegrationObjectColumn {
    static _keys = ['name', 'intObjFldType'];

    name: string;
    intObjFldType: MaximoIntegrationObjectFieldType;

    constructor(input: MaximoIntegrationObjectColumnInput) {
        this.name = input.name;
        this.intObjFldType = input.intObjFldType;
    }
}

export interface MaximoIntegrationObjectAliasInput {
    name: string;
    aliasName: string;
    _retain?: any;
}

export class MaximoIntegrationObjectAlias {
    static _keys = ['name'];

    name: string;
    aliasName: string;
    _retain: any = [];

    constructor(input: MaximoIntegrationObjectAliasInput) {
        this.name = input.name;
        this.aliasName = input.aliasName;
        this._retain = valueOrDefault(input._retain, this._retain);
    }
}

export interface MaximoObjectApplicationAuthInput {
    context: string;
    description?: string | null;
    authApp?: string | null;
    _retain?: any;
}

export class MaximoObjectApplicationAuth {
    static _keys = ['context'];

    context: string;
    description?: string | null;
    authApp?: string | null;
    _retain: any = [];

    constructor(input: MaximoObjectApplicationAuthInput) {
        this.context = input.context;
        this.authApp = input.authApp;
        this.description = input.description;
        this._retain = valueOrDefault(input._retain, this._retain);
    }
}

export interface MaximoIntegrationObjectDetailInput {
    objectName: string;
    altKey?: string | null;
    excludeByDefault?: boolean | null;
    skipKeyUpdate?: boolean | null;
    excludeParentKey?: boolean | null;
    deleteOnCreate?: boolean | null;
    propagateEvent?: boolean | null;
    invokeExecute?: boolean | null;
    fdResource?: string | null;
    parentObjName?: string | null;
    relation?: string | null;
    objectOrder?: number | null;
    maxIntObjCols?: MaximoIntegrationObjectColumnInput[] | null;
    maxIntObjAlias?: MaximoIntegrationObjectAliasInput[] | null;
    objectAppAuth?: MaximoObjectApplicationAuthInput[] | null;
    _retain?: any;
}

export class MaximoIntegrationObjectDetail {
    static _keys = ['objectName', 'parentObjName', 'relation'];

    objectName: string;
    altKey: string | null = '';
    excludeByDefault: boolean | null = false;
    skipKeyUpdate: boolean | null = false;
    excludeParentKey: boolean | null = true;
    deleteOnCreate: boolean | null = true;
    propagateEvent: boolean | null = false;
    invokeExecute: boolean | null = false;
    fdResource: string | null = '';
    parentObjName: string | null = '';
    relation: string | null = '';
    objectOrder: number | null = 1;
    maxIntObjCols: MaximoIntegrationObjectColumn[] = [];
    maxIntObjAlias: MaximoIntegrationObjectAlias[] = [];
    objectAppAuth: MaximoObjectApplicationAuth[] = [];
    _retain: any = [];

    constructor(input: MaximoIntegrationObjectDetailInput) {
        this.objectName = input.objectName;

        this.altKey = valueOrDefault(input.altKey, this.altKey);
        this.excludeByDefault = booleanOrDefault(input.excludeByDefault, this.excludeByDefault);
        this.skipKeyUpdate = booleanOrDefault(input.skipKeyUpdate, this.skipKeyUpdate);
        this.excludeParentKey = booleanOrDefault(input.excludeParentKey, this.excludeParentKey);
        this.deleteOnCreate = booleanOrDefault(input.deleteOnCreate, this.deleteOnCreate);
        this.propagateEvent = booleanOrDefault(input.propagateEvent, this.propagateEvent);
        this.invokeExecute = booleanOrDefault(input.invokeExecute, this.invokeExecute);
        this.fdResource = valueOrDefault(input.fdResource, this.fdResource);
        this.parentObjName = valueOrDefault(input.parentObjName, this.parentObjName);
        this.relation = valueOrDefault(input.relation, this.relation);
        this.objectOrder = valueOrDefault(input.objectOrder, this.objectOrder);
        this.maxIntObjCols = arrayOrEmpty(input.maxIntObjCols).map((column) => new MaximoIntegrationObjectColumn(column));
        this.maxIntObjAlias = arrayOrEmpty(input.maxIntObjAlias).map((alias) => new MaximoIntegrationObjectAlias(alias));
        this.objectAppAuth = arrayOrEmpty(input.objectAppAuth).map((auth) => new MaximoObjectApplicationAuth(auth));
        this._retain = valueOrDefault(input._retain, this._retain);
    }
}

export interface MaximoOSLCActionInput {
    name: string;
    description?: string | null;
    implType: MaximoOSLCActionImplementationType;
    systemName?: string | null;
    scriptName?: string | null;
    processName?: string | null;
    methodName?: string | null;
    optionName?: string | null;
    collection?: boolean | null;
    _retain?: any;
}

export class MaximoOSLCAction {
    static _keys = ['name'];

    name: string;
    description: string | null = '';
    implType: MaximoOSLCActionImplementationType;
    systemName: string | null = '';
    scriptName: string | null = '';
    processName: string | null = '';
    methodName: string | null = '';
    optionName: string | null = '';
    collection: boolean | null = false;
    _retain: any = [];

    constructor(input: MaximoOSLCActionInput) {
        this.name = input.name;
        this.implType = lowerCase(input.implType) as MaximoOSLCActionImplementationType;

        this.description = valueOrDefault(input.description, this.description);
        this.systemName = valueOrDefault(input.systemName, this.systemName);
        this.scriptName = valueOrDefault(input.scriptName, this.scriptName);
        this.processName = valueOrDefault(input.processName, this.processName);
        this.methodName = valueOrDefault(input.methodName, this.methodName);
        this.optionName = valueOrDefault(input.optionName, this.optionName);
        this.collection = booleanOrDefault(input.collection, this.collection);
        this._retain = valueOrDefault(input._retain, this._retain);
    }
}

export interface MaximoOSLCQueryInput {
    queryType: MaximoOSLCQueryType;
    app?: string | null;
    clauseName?: string | null;
    method?: string | null;
    description?: string | null;
    clause?: string | null;
    isPublic?: boolean | null;
    script?: string | null;
    filter?: boolean | null;
    _retain?: any;
}

export class MaximoOSLCQuery {
    static _keys = ['queryType', 'app', 'clauseName'];

    queryType: MaximoOSLCQueryType;
    app: string | null = '';
    clauseName: string | null = '';
    method: string | null = '';
    description: string | null = '';
    clause: string | null = '';
    isPublic: boolean | null = true;
    script: string | null = '';
    filter: boolean | null = false;
    _retain: any = [];

    constructor(input: MaximoOSLCQueryInput) {
        this.queryType = lowerCase(input.queryType) as MaximoOSLCQueryType;
        this.app = valueOrDefault(input.app, this.app);
        this.clauseName = valueOrDefault(input.clauseName, this.clauseName);
        this.method = valueOrDefault(input.method, this.method);
        this.description = valueOrDefault(input.description, this.description);
        this.clause = valueOrDefault(input.clause, this.clause);
        this.isPublic = booleanOrDefault(input.isPublic, this.isPublic);
        this.script = valueOrDefault(input.script, this.script);
        this.filter = booleanOrDefault(input.filter, this.filter);
        this._retain = valueOrDefault(input._retain, this._retain);
    }
}

export interface MaximoQueryTemplateAttributeInput {
    selectAttrName: string;
    title?: string | null;
    selectOrder?: number | string | null;
    alias?: string | null;
    sortByOn?: boolean | null;
    ascending?: boolean | null;
    sortByOrder?: number | string | null;
    _retain?: any;
}

export class MaximoQueryTemplateAttribute {
    static _keys = ['selectAttrName'];

    selectAttrName: string;
    title: string | null = '';
    selectOrder: number | string | null = '';
    alias: string | null = '';
    sortByOn: boolean | null = false;
    ascending: boolean | null = false;
    sortByOrder: number | string | null = '';
    _retain: any = [];

    constructor(input: MaximoQueryTemplateAttributeInput) {
        this.selectAttrName = input.selectAttrName;

        this.title = valueOrDefault(input.title, this.title);
        this.selectOrder = valueOrDefault(input.selectOrder, this.selectOrder);
        this.alias = valueOrDefault(input.alias, this.alias);
        this.sortByOn = booleanOrDefault(input.sortByOn, this.sortByOn);
        this.ascending = booleanOrDefault(input.ascending, this.ascending);
        this.sortByOrder = valueOrDefault(input.sortByOrder, this.sortByOrder);
        this._retain = valueOrDefault(input._retain, this._retain);
    }
}

export interface MaximoQueryTemplateInput {
    templateName: string;
    description?: string | null;
    pageSize?: number | string | null;
    role?: string | null;
    searchAttributes?: string | null;
    timelineAttributes?: string | null;
    isPublic?: boolean | null;
    owner?: string | null;
    queryTemplateAttr?: MaximoQueryTemplateAttributeInput[] | null;
    _retain?: any;
}

export class MaximoQueryTemplate {
    static _keys = ['templateName', 'owner'];

    templateName: string;
    description: string | null = '';
    pageSize: number | string | null = '';
    role: string | null = '';
    searchAttributes: string | null = '';
    timelineAttributes: string | null = '';
    isPublic: boolean | null = true;
    owner: string | null = null;
    queryTemplateAttr: MaximoQueryTemplateAttribute[] = [];
    _retain: any = [];

    constructor(input: MaximoQueryTemplateInput) {
        this.templateName = input.templateName;

        this.description = valueOrDefault(input.description, this.description);
        this.pageSize = valueOrDefault(input.pageSize, this.pageSize);
        this.role = valueOrDefault(input.role, this.role);
        this.searchAttributes = valueOrDefault(input.searchAttributes, this.searchAttributes);
        this.timelineAttributes = valueOrDefault(input.timelineAttributes, this.timelineAttributes);
        this.isPublic = booleanOrDefault(input.isPublic, this.isPublic);
        this.owner = input.owner || this.owner;
        this.queryTemplateAttr = arrayOrEmpty(input.queryTemplateAttr).map((attribute) => new MaximoQueryTemplateAttribute(attribute));
        this._retain = valueOrDefault(input._retain, this._retain);
    }
}

export interface MaximoIntegrationObjectInput {
    _delete?: boolean;
    intObjectName: string;
    description?: string | null;
    useWith?: string | null;
    useOSSecurity?: boolean | null;
    authApp?: string | null;
    selfReferencing?: boolean | null;
    queryOnly?: boolean | null;
    flatSupported?: boolean | null;
    loadQueryFromApp?: boolean | null;
    defClass?: string | null;
    procClass?: string | null;
    searchAttrs?: string | null;
    restrictWhere?: string | null;
    module?: string | null;
    autoPagingThreshold?: number | null;
    maxIntObjDetail?: MaximoIntegrationObjectDetailInput[] | null;
    signatureOptions?: MaximoSignatureOptionInput[] | null;
    /** @deprecated Use signatureOptions. */
    sigOption?: MaximoSignatureOptionInput[] | null;
    osOSLCAction?: MaximoOSLCActionInput[] | null;
    oslcQuery?: MaximoOSLCQueryInput[] | null;
    queryTemplate?: MaximoQueryTemplateInput[] | null;
    _retain?: any;
}

export class MaximoIntegrationObject {
    static _keys = ['intObjectName'];

    _delete = false;
    intObjectName: string;
    description: string | null = '';
    useWith: string | null = '!INTEGRATION!';
    useOSSecurity: boolean | null = false;
    authApp: string | null = '';
    selfReferencing: boolean | null = false;
    queryOnly: boolean | null = false;
    flatSupported: boolean | null = false;
    loadQueryFromApp: boolean | null = false;
    defClass: string | null = '';
    procClass: string | null = '';
    searchAttrs: string | null = '';
    restrictWhere: string | null = '';
    module: string | null = '';
    autoPagingThreshold: number | null = -1;
    maxIntObjDetail: MaximoIntegrationObjectDetail[] = [];
    signatureOptions: MaximoSignatureOption[] = [];
    osOSLCAction: MaximoOSLCAction[] = [];
    oslcQuery: MaximoOSLCQuery[] = [];
    queryTemplate: MaximoQueryTemplate[] = [];
    _retain: any = [];

    constructor(input: MaximoIntegrationObjectInput) {
        requireKeys(MaximoIntegrationObject, input, 'integration object');
        validateIntegrationObjectInput(input);

        this.intObjectName = input.intObjectName;

        this._delete = booleanOrDefault(input._delete, this._delete);
        this.description = valueOrDefault(input.description, this.description);
        this.useWith = input.useWith || this.useWith;
        this.useOSSecurity = booleanOrDefault(input.useOSSecurity, this.useOSSecurity);
        this.authApp = valueOrDefault(input.authApp, this.authApp);
        this.selfReferencing = booleanOrDefault(input.selfReferencing, this.selfReferencing);
        this.queryOnly = booleanOrDefault(input.queryOnly, this.queryOnly);
        this.flatSupported = booleanOrDefault(input.flatSupported, this.flatSupported);
        this.loadQueryFromApp = booleanOrDefault(input.loadQueryFromApp, this.loadQueryFromApp);
        this.defClass = valueOrDefault(input.defClass, this.defClass);
        this.procClass = valueOrDefault(input.procClass, this.procClass);
        this.searchAttrs = valueOrDefault(input.searchAttrs, this.searchAttrs);
        this.restrictWhere = valueOrDefault(input.restrictWhere, this.restrictWhere);
        this.module = valueOrDefault(input.module, this.module);
        this.autoPagingThreshold = valueOrDefault(input.autoPagingThreshold, this.autoPagingThreshold);
        this.maxIntObjDetail = sortDetails(arrayOrEmpty(input.maxIntObjDetail).map((detail) => new MaximoIntegrationObjectDetail(detail)));
        if (input.sigOption) {
            updateWarning('Integration object ' + this.intObjectName + ' uses the deprecated sigOption property, rename it to signatureOptions.');
        }
        this.signatureOptions = arrayOrEmpty(signatureOptionsOf(input)).map((option) => new MaximoSignatureOption(option));
        this.osOSLCAction = arrayOrEmpty(input.osOSLCAction).map((action) => new MaximoOSLCAction(action));
        this.oslcQuery = arrayOrEmpty(input.oslcQuery).map((query) => new MaximoOSLCQuery(query));
        this.queryTemplate = arrayOrEmpty(input.queryTemplate).map((template) => new MaximoQueryTemplate(template));
        this._retain = valueOrDefault(input._retain, this._retain);
        if (Array.isArray(this._retain)) {
            this._retain = this._retain.map((name: any) => (name === 'sigOption' ? 'signatureOptions' : name));
        }

        const owner = 'Integration object ' + this.intObjectName;
        rejectDuplicates(owner, 'object', this.maxIntObjDetail, MaximoIntegrationObjectDetail._keys);
        this.maxIntObjDetail.forEach(function (detail: MaximoIntegrationObjectDetail): void {
            rejectDuplicates(owner + ' object ' + detail.objectName, 'column', detail.maxIntObjCols, MaximoIntegrationObjectColumn._keys);
            rejectDuplicates(owner + ' object ' + detail.objectName, 'alias', detail.maxIntObjAlias, MaximoIntegrationObjectAlias._keys);
        });
        rejectDuplicates(owner, 'OSLC action', this.osOSLCAction, MaximoOSLCAction._keys);
        rejectDuplicates(owner, 'query template', this.queryTemplate, MaximoQueryTemplate._keys);
    }
}
