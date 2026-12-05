/// <reference path="../../globals.d.ts" />
/// <reference path="../../manage-facade.d.ts" />

import {
    applyValues,
    arrayOrEmpty,
    booleanOrDefault,
    close,
    currentUserInfo,
    deleteRows,
    extractChildren,
    listRecords,
    putExtractedValues,
    recordsByKey,
    rejectDuplicates,
    requireKeys,
    setValue,
    SummaryItem,
    toExternalSynonymValue,
    updateProgress,
    valueOrDefault,
    withMboById,
    withMboSet
} from '../core/util';
import { applyRetainedValues, hasRetainDeclarations, retainIdentityOf } from '../core/retained-values';
import { deleteSnapshot, readSnapshot, snapshotKey, writeSnapshot } from '../core/snapshot-store';
import { captureExistingState } from '../core/capture';
import { extractSignatureOptions, MaximoSignatureOption, applySignatureOptions, MAINTAINED_OPTIONS } from './signature-options';
import {
    applyConditionalProperties,
    deleteConditionalProperties,
    extractConditionalProperties,
    MaximoApplicationSignatureOption,
    MaximoApplicationSignatureOptionInput
} from './conditional-properties';

var MXServer = Java.type('psdi.server.MXServer');
var SqlFormat = Java.type('psdi.mbo.SqlFormat');

/** The Maximo object an application snapshot is keyed by. */
export const SNAPSHOT_OBJECT = 'MAXAPPS';

export function list(): SummaryItem[] {
    const where = withMboSet('MAXAPPS', function (mboSet: any): string {
        return String(mboSet.getUserPrefWhere() || '').trim();
    });
    return listRecords('MAXAPPS', ['APP', 'DESCRIPTION'], 'APP', null, where || undefined);
}

export function extract(id: string | number): Record<string, any> | null {
    return withMboById('MAXAPPS', id, function (mbo: psdi.mbo.MboRemote): Record<string, any> {
        const application: Record<string, any> = { app: mbo.getString('APP') };
        putExtractedValues(application, mbo, [
            ['description', 'DESCRIPTION'],
            ['appType', 'APPTYPE'],
            ['custAppType', 'CUSTAPPTYPE'],
            ['mainTbName', 'MAINTBNAME'],
            ['orderBy', 'ORDERBY'],
            ['originalApp', 'ORIGINALAPP'],
            ['restrictions', 'RESTRICTIONS'],
            ['lockEnabled', 'LOCKENABLED', 'boolean'],
            ['skipNavigation', 'SKIPNAVIGATION', 'boolean']
        ]);
        if (!mbo.isNull('ISMOBILE')) {
            application.isMobile = mbo.getBoolean('ISMOBILE');
        }
        const conditionalProperties = extractConditionalProperties(application.app);
        const signatureOptions = extractSignatureOptions(mbo).map(function (option: Record<string, any>): Record<string, any> {
            const groups = conditionalProperties.get(option.optionName);
            if (groups) {
                option.conditionalProperties = groups;
            }
            return option;
        });
        if (signatureOptions.length > 0) {
            application.signatureOptions = signatureOptions;
        }
        const documentFolders = extractChildren(mbo, 'APPDOCTYPE', null, 'doctype', function (appDocType: psdi.mbo.MboRemote): Record<string, any> {
            return { docType: appDocType.getString('DOCTYPE') };
        });
        if (documentFolders.length > 0) {
            application.documentFolders = documentFolders;
        }
        return application;
    });
}

export function process(application: MaximoApplication): void {
    const maximo: psdi.server.MXServer = MXServer.getMXServer();
    const key = snapshotKey(SNAPSHOT_OBJECT, retainIdentityOf(application));
    let mboSet: psdi.mbo.MboSetRemote | null = null;
    try {
        mboSet = maximo.getMboSet('MAXAPPS', currentUserInfo());

        if (application._delete) {
            updateProgress('Deleting application ' + application.app);
            deleteApplication(mboSet, application);
            deleteSnapshot(key);
            updateProgress('Deleted application ' + application.app);
        } else {
            updateProgress('Adding/Updating application ' + application.app);
            addOrUpdateApplication(mboSet, application, key);
            deleteSnapshot(key);
            updateProgress('Added/Updated application ' + application.app);
        }
    } finally {
        close(mboSet);
    }
}

/**
 * Deletes the application with everything that belongs to it, children first: deleting MAXAPPS
 * cascades nothing. Maximo refuses to delete a signature option still granted to a group, and
 * menus cannot be deleted once their application has gone, so both are deleted and saved first.
 * MAS keeps licensing rows that block recreating an application of the same name.
 */
function deleteApplication(mboSet: psdi.mbo.MboSetRemote, application: MaximoApplication): void {
    const mbo = findApplication(mboSet, application.app);
    if (!mbo) return;
    ['APPLICATIONAUTH', 'MAXMENU', 'MAXLABELS', 'MAXPRESENTATION'].forEach((objectName) =>
        deleteRows(objectName, objectName === 'MAXMENU' ? 'MODULEAPP' : 'APP', application.app)
    );
    deleteConditionalProperties(application.app, () => false);
    mbo.getMboSet('SIGOPTION').deleteAll();
    const appDocTypeSet = mbo.getMboSet('APPDOCTYPE');
    appDocTypeSet.deleteAll();
    // Some customised environments read the set's current record after the save.
    appDocTypeSet.moveFirst();
    mbo.delete();
    mboSet.save();
    ['MAXLICAPPACCESS', 'MAXLICPRODAPPS']
        .filter((objectName) => MXServer.getMXServer().getMaximoDD().getMboSetInfo(objectName))
        .forEach((objectName) => deleteRows(objectName, 'APPNAME', application.app));
}

/** The application is saved before its options and document folders, whose APP only validates against a saved application. */
function addOrUpdateApplication(mboSet: psdi.mbo.MboSetRemote, application: MaximoApplication, key: string): void {
    const existing = findApplication(mboSet, application.app);

    if (hasRetainDeclarations(application)) {
        let snapshot = readSnapshot(key);
        if (!snapshot && existing) {
            snapshot = captureExistingState('applications', existing.getUniqueIDValue());
            if (!snapshot) {
                throw Error(
                    'Application ' + application.app + ' has an existing record whose state could not be captured, so its retained values cannot be preserved.'
                );
            }
            writeSnapshot(key, snapshot);
        }

        application = applyRetainedValues(application, snapshot ? new MaximoApplication(snapshot) : null);
    }

    applyApplicationValues(existing || mboSet.add(), application);
    mboSet.save();

    const declared = application.signatureOptions.map((option) => option.optionName).concat(MAINTAINED_OPTIONS);
    deleteConditionalProperties(application.app, (optionName) => declared.indexOf(optionName) >= 0);

    const saved = findApplication(mboSet, application.app) as psdi.mbo.MboRemote;
    applySignatureOptions(saved, application.signatureOptions, true);
    applyDocumentFolders(saved, application.documentFolders);
    mboSet.save();

    applyConditionalProperties(application.app, application.signatureOptions);
}

function applyApplicationValues(mbo: psdi.mbo.MboRemote, application: MaximoApplication): void {
    if (mbo.toBeAdded()) {
        setValue(mbo, 'APP', application.app);
    }

    applyValues(mbo, [
        ['DESCRIPTION', application.description],
        ['APPTYPE', application.appType],
        ['CUSTAPPTYPE', toExternalSynonymValue('CUSTAPPTYPE', application.custAppType, mbo)],
        ['MAINTBNAME', application.mainTbName],
        ['ORDERBY', application.orderBy],
        ['ORIGINALAPP', application.originalApp],
        ['RESTRICTIONS', application.restrictions],
        ['ISMOBILE', application.isMobile],
        ['LOCKENABLED', application.lockEnabled],
        ['SKIPNAVIGATION', application.skipNavigation]
    ]);
}

function applyDocumentFolders(mbo: psdi.mbo.MboRemote, folders: MaximoDocumentFolder[]): void {
    const appDocTypeSet = mbo.getMboSet('APPDOCTYPE');
    const existing = recordsByKey(appDocTypeSet, (appDocType) => appDocType.getString('DOCTYPE'));

    folders.forEach(function (folder: MaximoDocumentFolder): void {
        if (existing.get(folder.docType)) {
            existing.delete(folder.docType);
        } else {
            applyValues(appDocTypeSet.add(), [
                ['APP', mbo.getString('APP')],
                ['DOCTYPE', folder.docType]
            ]);
        }
    });

    existing.forEach((appDocType) => appDocType.delete());
    appDocTypeSet.moveFirst();
}

function findApplication(mboSet: psdi.mbo.MboSetRemote, app: string): psdi.mbo.MboRemote | null {
    const sqlf = new SqlFormat('app = :1');
    sqlf.setObject(1, 'MAXAPPS', 'APP', app);
    mboSet.setWhere(sqlf.format());
    mboSet.reset();
    return mboSet.moveFirst();
}

export interface MaximoDocumentFolderInput {
    docType: string;
}

export class MaximoDocumentFolder {
    static _keys = ['docType'];

    docType: string;

    constructor(input: MaximoDocumentFolderInput) {
        requireKeys(MaximoDocumentFolder, input, 'document folder');
        this.docType = input.docType;
    }
}

export interface MaximoApplicationInput {
    _delete?: boolean;
    app: string;
    description?: string | null;
    appType?: string | null;
    custAppType?: string | null;
    mainTbName?: string | null;
    orderBy?: string | null;
    originalApp?: string | null;
    restrictions?: string | null;
    isMobile?: boolean | null;
    lockEnabled?: boolean | null;
    skipNavigation?: boolean | null;
    signatureOptions?: MaximoApplicationSignatureOptionInput[] | null;
    documentFolders?: MaximoDocumentFolderInput[] | null;
    _retain?: any;
}

/**
 * The declared signature options and document folders are the complete set; the others are deleted unless retained.
 * skipNavigation exists from MAS 9.1, so it is left untouched when omitted.
 */
export class MaximoApplication {
    static _keys = ['app'];

    _delete = false;
    app: string;
    description: string | null = null;
    appType: string | null = 'RUN';
    custAppType: string | null = null;
    mainTbName: string | null = null;
    orderBy: string | null = null;
    originalApp: string | null = null;
    restrictions: string | null = null;
    isMobile: boolean | null = null;
    lockEnabled: boolean | null = false;
    skipNavigation: boolean | undefined;
    signatureOptions: MaximoApplicationSignatureOption[] = [];
    documentFolders: MaximoDocumentFolder[] = [];
    _retain: any = [];

    constructor(input: MaximoApplicationInput) {
        requireKeys(MaximoApplication, input, 'application');
        this.app = input.app;

        this._delete = booleanOrDefault(input._delete, this._delete);
        this.description = valueOrDefault(input.description, this.description);
        this.appType = valueOrDefault(input.appType, this.appType);
        this.custAppType = valueOrDefault(input.custAppType, this.custAppType);
        this.mainTbName = valueOrDefault(input.mainTbName, this.mainTbName);
        this.orderBy = valueOrDefault(input.orderBy, this.orderBy);
        this.originalApp = valueOrDefault(input.originalApp, this.originalApp);
        this.restrictions = valueOrDefault(input.restrictions, this.restrictions);
        this.isMobile = typeof input.isMobile === 'boolean' ? input.isMobile : null;
        this.lockEnabled = booleanOrDefault(input.lockEnabled, this.lockEnabled);
        this.skipNavigation = typeof input.skipNavigation === 'boolean' ? input.skipNavigation : undefined;
        this.signatureOptions = arrayOrEmpty(input.signatureOptions).map((option) => new MaximoApplicationSignatureOption(option));
        this.documentFolders = arrayOrEmpty(input.documentFolders).map((folder) => new MaximoDocumentFolder(folder));
        this._retain = valueOrDefault(input._retain, this._retain);

        if (!this._delete && this.appType === 'OS') {
            throw new Error('Application ' + this.app + ' is an object structure application, declare its signature options under integrationObjects instead.');
        }

        const owner = 'Application ' + this.app;
        rejectDuplicates(owner, 'signature option', this.signatureOptions, MaximoSignatureOption._keys);
        rejectDuplicates(owner, 'document folder', this.documentFolders, MaximoDocumentFolder._keys);
    }
}
