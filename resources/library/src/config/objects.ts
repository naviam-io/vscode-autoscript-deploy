/// <reference path="../../globals.d.ts" />
/// <reference path="../../manage-facade.d.ts" />

import {
    applyOptionalWritableValues,
    applyOptionalValues,
    applyValues,
    applyWritableValues,
    arrayOrEmpty,
    close,
    currentUserInfo,
    extractChildren,
    isWritable,
    listRecords,
    markedForRemoval,
    newStringMap,
    putExtractedValues,
    recordsByKey,
    requireKeys,
    setValue,
    StringMap,
    SummaryItem,
    toExternalSynonymValue,
    updateProgress,
    valueOrDefault,
    withMboById
} from '../core/util';
import { applyRetainedValues, hasRetainDeclarations, retainIdentityOf } from '../core/retained-values';
import { deleteSnapshot, readSnapshot, snapshotKey, writeSnapshot } from '../core/snapshot-store';
import { captureExistingState } from '../core/capture';

var MXServer = Java.type('psdi.server.MXServer');
var SqlFormat = Java.type('psdi.mbo.SqlFormat');
var MboConstants = Java.type('psdi.mbo.MboConstants');

/** The Maximo object an object snapshot is keyed by. */
export const SNAPSHOT_OBJECT = 'MAXOBJECTCFG';

export function list(): SummaryItem[] {
    return listRecords('MAXOBJECTCFG', ['OBJECTNAME', 'DESCRIPTION'], 'OBJECTNAME', null, "CHANGED != 'R'");
}

/**
 * Extracts a Maximo object in the shape of the `objects` deployment payload. An object, attribute,
 * or index marked for removal by Database Configuration is treated as already gone.
 */
export function extract(id: string | number): Record<string, any> | null {
    return withMboById('MAXOBJECTCFG', id, function (mbo: psdi.mbo.MboRemote): Record<string, any> | null {
        if (markedForRemoval(mbo)) {
            return null;
        }

        const maxObject: Record<string, any> = { object: mbo.getString('OBJECTNAME') };
        putExtractedValues(maxObject, mbo, [
            ['description', 'DESCRIPTION'],
            ['service', 'SERVICENAME'],
            ['entity', 'ENTITYNAME'],
            ['class', 'CLASSNAME'],
            ['extendsObject', 'EXTENDSOBJECT'],
            ['level', 'SITEORGTYPE'],
            ['textDirection', 'TEXTDIRECTION'],
            ['mainObject', 'MAINOBJECT', 'boolean'],
            ['persistent', 'PERSISTENT', 'boolean'],
            ['storagePartition', 'STORAGEPARTITION'],
            ['uniqueColumn', 'UNIQUECOLUMNNAME'],
            ['languageTable', 'LANGTABLENAME'],
            ['languageColumn', 'LANGCOLUMNNAME'],
            ['alternateIndex', 'ALTIXNAME'],
            ['triggerRoot', 'TRIGROOT'],
            ['addRowstamp', 'ADDROWSTAMP', 'boolean'],
            ['textSearchEnabled', 'TEXTSEARCHENABLED', 'boolean'],
            ['view', 'ISVIEW', 'boolean'],
            ['viewWhere', 'VIEWWHERE'],
            ['joinToObject', 'JOINOBJECT'],
            ['viewSelect', 'VIEWSELECT'],
            ['automaticallySelect', 'AUTOSELECT', 'boolean'],
            ['viewFrom', 'VIEWFROM'],
            ['auditEnabled', 'EAUDITENABLED', 'boolean'],
            ['auditTable', 'EAUDITTBNAME'],
            ['eAuditFilter', 'EAUDITFILTER'],
            ['eSignatureFilter', 'ESIGFILTER']
        ]);

        const lookupMaps = extractLookupMaps(mbo);
        maxObject.attributes = extractChildren(mbo, 'MAXATTRIBUTECFG', null, 'ATTRIBUTENO', function (attribute: psdi.mbo.MboRemote): Record<string, any> {
            const result: Record<string, any> = { attribute: attribute.getString('ATTRIBUTENAME') };
            putExtractedValues(result, attribute, [
                ['description', 'REMARKS'],
                ['title', 'TITLE'],
                ['type', 'MAXTYPE'],
                ['length', 'LENGTH', 'int'],
                ['scale', 'SCALE', 'int'],
                ['searchType', 'SEARCHTYPE'],
                ['required', 'REQUIRED', 'boolean'],
                ['class', 'CLASSNAME'],
                ['domain', 'DOMAINID'],
                ['defaultValue', 'DEFAULTVALUE'],
                ['alias', 'ALIAS'],
                ['column', 'COLUMNNAME'],
                ['sameAsObject', 'SAMEASOBJECT'],
                ['sameAsAttribute', 'SAMEASATTRIBUTE'],
                ['autonumber', 'AUTOKEYNAME'],
                ['localizable', 'LOCALIZABLE', 'boolean'],
                ['textDirection', 'TEXTDIRECTION'],
                ['persistent', 'PERSISTENT', 'boolean'],
                ['mustBe', 'MUSTBE', 'boolean'],
                ['positive', 'ISPOSITIVE', 'boolean'],
                ['canAutonumber', 'CANAUTONUM', 'boolean'],
                ['longDescriptionOwner', 'ISLDOWNER', 'boolean'],
                ['sequenceName', 'SEQUENCENAME'],
                ['typeOfComplexExpression', 'COMPLEXEXPRESSION'],
                ['auditEnabled', 'EAUDITENABLED', 'boolean'],
                ['multilanguageSupported', 'MLSUPPORTED', 'boolean'],
                ['multilanguageInUse', 'MLINUSE', 'boolean'],
                ['eSignatureEnabled', 'ESIGENABLED', 'boolean'],
                ['primaryColumn', 'PRIMARYKEYCOLSEQ', 'int']
            ]);
            const attributeLookupMaps = lookupMaps.get(attribute.getString('ATTRIBUTENAME'));
            if (attributeLookupMaps) {
                result.lookupMaps = attributeLookupMaps;
            }
            return result;
        });

        maxObject.relationships = extractChildren(mbo, 'MAXRELATIONSHIP', null, 'NAME', function (relationship: psdi.mbo.MboRemote): Record<string, any> {
            const result: Record<string, any> = { relationship: relationship.getString('NAME') };
            putExtractedValues(result, relationship, [
                ['child', 'CHILD'],
                ['remarks', 'REMARKS'],
                ['whereClause', 'WHERECLAUSE'],
                ['cardinality', 'CARDINALITY'],
                ['dbJoinRequired', 'DBJOINREQUIRED', 'int'],
                ['isDefault', 'ISDEFAULT', 'boolean']
            ]);
            return result;
        });

        maxObject.indexes = extractChildren(mbo, 'MAXSYSINDEXES', null, 'NAME', function (index: psdi.mbo.MboRemote): Record<string, any> {
            const result: Record<string, any> = { index: index.getString('NAME') };
            putExtractedValues(result, index, [
                ['enforceUniqueness', 'UNIQUE', 'boolean'],
                ['clusteredIndex', 'CLUSTERRULE', 'boolean'],
                ['required', 'REQUIRED', 'boolean'],
                ['textSearchIndex', 'TEXTSEARCH', 'boolean'],
                ['storagePartition', 'STORAGEPARTITION']
            ]);
            result.columns = extractChildren(index, 'MAXSYSKEYS', null, 'COLSEQ', function (key: psdi.mbo.MboRemote): Record<string, any> {
                const column: Record<string, any> = { column: key.getString('COLNAME') };
                putExtractedValues(column, key, [
                    ['ascending', 'ASCENDING', 'boolean'],
                    ['sequence', 'COLSEQ', 'int']
                ]);
                return column;
            });
            return result;
        });

        return maxObject;
    });
}

/** Reads the object's lookup maps in one query, grouped by the attribute they belong to. */
function extractLookupMaps(mbo: psdi.mbo.MboRemote): StringMap<Record<string, any>[]> {
    const byAttribute = newStringMap<Record<string, any>[]>();
    const lookupMapSet = mbo.getMboSet('$MAXLOOKUPMAP', 'MAXLOOKUPMAP', 'target = :objectname');
    lookupMapSet.setOrderBy('lookupattr, source, seqnum, targetattr');
    lookupMapSet.reset();
    let lookupMap = lookupMapSet.moveFirst();
    while (lookupMap != null) {
        const attributeName = lookupMap.getString('LOOKUPATTR');
        let attributeLookupMaps = byAttribute.get(attributeName);
        if (!attributeLookupMaps) {
            attributeLookupMaps = [];
            byAttribute.set(attributeName, attributeLookupMaps);
        }
        const result: Record<string, any> = {
            targetAttribute: lookupMap.getString('TARGETATTR'),
            sourceObject: lookupMap.getString('SOURCE')
        };
        putExtractedValues(result, lookupMap, [
            ['sourceKey', 'SOURCEKEY'],
            ['sequence', 'SEQNUM', 'int'],
            ['allowNull', 'ALLOWNULL', 'boolean']
        ]);
        attributeLookupMaps.push(result);
        lookupMap = lookupMapSet.moveNext();
    }
    return byAttribute;
}

export function process(maxObject: MaximoObject): void {
    const maximo: psdi.server.MXServer = MXServer.getMXServer();
    const key = snapshotKey(SNAPSHOT_OBJECT, retainIdentityOf(maxObject));
    let mboSet: psdi.mbo.MboSetRemote | null = null;
    try {
        mboSet = maximo.getMboSet('MAXOBJECTCFG', currentUserInfo());

        if (maxObject._delete) {
            updateProgress('Deleting Maximo Object ' + maxObject.object);
            deleteObject(mboSet, maxObject);
            deleteSnapshot(key);
            updateProgress('Deleted Maximo Object ' + maxObject.object);
        } else {
            updateProgress('Adding/Updating Maximo Object ' + maxObject.object);
            addOrUpdateObject(mboSet, maxObject, key);
            deleteSnapshot(key);
            updateProgress('Added/Updated Maximo Object ' + maxObject.object);
        }
    } finally {
        close(mboSet);
    }
}

function deleteObject(mboSet: psdi.mbo.MboSetRemote, maxObject: MaximoObject): void {
    const mbo = findObject(mboSet, maxObject.object);
    if (!mbo || mbo.getString('CHANGED') === 'R') return;
    // Maximo does not cascade the delete to lookup maps.
    deleteLookupMaps(mbo.getMboSet('$MAXLOOKUPMAP', 'MAXLOOKUPMAP', 'target = :objectname'));
    mbo.delete();
    mboSet.save();
}

function addOrUpdateObject(mboSet: psdi.mbo.MboSetRemote, maxObject: MaximoObject, key: string): void {
    const existing = findObject(mboSet, maxObject.object);

    if (hasRetainDeclarations(maxObject)) {
        let snapshot = readSnapshot(key);
        // An object marked for removal is gone as far as the customer is concerned, so the shipped values apply.
        if (!snapshot && existing && existing.getString('CHANGED') !== 'R') {
            snapshot = captureExistingState('objects', existing.getUniqueIDValue());
            if (!snapshot) {
                throw Error(
                    'Maximo object ' +
                        maxObject.object +
                        ' has an existing record whose state could not be captured, so its retained values cannot be preserved.'
                );
            }
            writeSnapshot(key, snapshot);
        }

        maxObject = applyRetainedValues(maxObject, snapshot ? new MaximoObject(snapshot) : null);
    }

    if (existing && existing.getString('CHANGED') === 'R') {
        existing.undelete();
    }

    const mbo = existing || mboSet.add();
    applyValuesBeforeAttributes(mbo, maxObject);
    applyAttributes(mbo, maxObject);
    applyValuesAfterAttributes(mbo, maxObject);
    applyRelationships(mbo, maxObject);
    applyIndexes(mbo, maxObject);

    mboSet.save();

    applyLookupMaps(mboSet, maxObject);
}

function findObject(mboSet: psdi.mbo.MboSetRemote, objectName: string): psdi.mbo.MboRemote | null {
    const sqlf = new SqlFormat('objectname = :1');
    sqlf.setObject(1, 'MAXOBJECTCFG', 'OBJECTNAME', objectName);
    mboSet.setWhere(sqlf.format());
    mboSet.reset();
    return mboSet.moveFirst();
}

function applyValuesBeforeAttributes(mbo: psdi.mbo.MboRemote, maxObject: MaximoObject) {
    if (mbo.toBeAdded()) {
        (mbo as any).setLoadDefaultAttributes(maxObject.loadDefaultAttributes);
        setValue(mbo, 'OBJECTNAME', maxObject.object);
        applyOptionalValues(mbo, [['EXTENDSOBJECT', maxObject.extendsObject]]);

        if (maxObject.description == null) {
            setValue(mbo, 'DESCRIPTION', `${maxObject.object} Table`);
        }
    }

    applyObjectHeaderValues(mbo, maxObject);

    if (maxObject.view) {
        applyViewValues(mbo, maxObject);
    } else {
        applyTableValues(mbo, maxObject);
    }
}

function applyValuesAfterAttributes(mbo: psdi.mbo.MboRemote, maxObject: MaximoObject) {
    if (!maxObject.view && mbo.toBeAdded()) {
        applyOptionalValues(mbo, [['UNIQUECOLUMNNAME', maxObject.uniqueColumn]]);
    }
}

function applyObjectHeaderValues(mbo: psdi.mbo.MboRemote, maxObject: MaximoObject): void {
    applyOptionalValues(mbo, [
        ['DESCRIPTION', maxObject.description],
        ['SERVICENAME', maxObject.service],
        ['MAINOBJECT', maxObject.mainObject]
    ]);
    applyOptionalWritableValues(mbo, [
        ['SITEORGTYPE', toExternalSynonymValue('SITEORGTYPE', maxObject.level, mbo)],
        ['ENTITYNAME', maxObject.entity],
        ['CLASSNAME', maxObject.class],
        ['TRIGROOT', maxObject.triggerRoot]
    ]);
    applyWritableValues(mbo, [['TEXTDIRECTION', maxObject.textDirection]]);
}

function applyTableValues(mbo: psdi.mbo.MboRemote, maxObject: MaximoObject): void {
    if (mbo.toBeAdded()) {
        applyWritableValues(mbo, [
            ['PERSISTENT', maxObject.persistent],
            ['ADDROWSTAMP', maxObject.addRowstamp]
        ]);
    }

    applyOptionalValues(mbo, [['STORAGEPARTITION', maxObject.storagePartition]]);
    applyWritableValues(mbo, [
        ['LANGTABLENAME', maxObject.languageTable],
        ['LANGCOLUMNNAME', maxObject.languageColumn],
        ['TEXTSEARCHENABLED', maxObject.textSearchEnabled],
        ['EAUDITENABLED', maxObject.auditEnabled]
    ]);

    if (maxObject.indexes && maxObject.indexes.length > 0 && isWritable(mbo, 'ALTIXNAME')) {
        setValue(mbo, 'ALTIXNAME', maxObject.alternateIndex, MboConstants.NOVALIDATION);
    }

    if ((mbo as any).getBoolean('EAUDITENABLED')) {
        applyValues(mbo, [
            ['EAUDITTBNAME', maxObject.auditTable],
            ['EAUDITFILTER', maxObject.eAuditFilter],
            ['ESIGFILTER', maxObject.eSignatureFilter]
        ]);
    }
}

function applyViewValues(mbo: psdi.mbo.MboRemote, maxObject: MaximoObject): void {
    if (mbo.toBeAdded()) {
        setValue(mbo, 'ISVIEW', maxObject.view);
        if (maxObject.joinToObject) {
            setValue(mbo, 'JOINOBJECT', maxObject.joinToObject);
        }
    }

    setValue(mbo, 'VIEWWHERE', maxObject.viewWhere);
    setValue(mbo, 'AUTOSELECT', maxObject.automaticallySelect);

    if (!maxObject.automaticallySelect) {
        setValue(mbo, 'VIEWSELECT', maxObject.viewSelect);
        setValue(mbo, 'VIEWFROM', maxObject.viewFrom);
    }
}

function applyAttributes(mbo: psdi.mbo.MboRemote, maxObject: MaximoObject): void {
    const maxAttributeSet = mbo.getMboSet('MAXATTRIBUTECFG');
    const attributes = recordsByKey(maxAttributeSet, (attribute) => attribute.getString('ATTRIBUTENAME'));

    maxObject.attributes?.forEach(function (item: MaximoAttribute) {
        let attribute = attributes.get(item.attribute);

        if (item._delete) {
            if (attribute) {
                deleteLookupMaps(attribute.getMboSet('MAXLOOKUPMAP'));
                attribute.delete();
            }
        } else {
            if (!attribute) {
                attribute = maxAttributeSet.add();
                setValue(attribute, 'ATTRIBUTENAME', item.attribute);
            }

            setValue(attribute, 'REMARKS', item.description);
            setValue(attribute, 'TITLE', item.title);

            applyAttributeValues(attribute, item);
        }
    });
}

function applyAttributeValues(attribute: psdi.mbo.MboRemote, item: MaximoAttribute): void {
    applyValues(attribute, [
        ['CLASSNAME', item.class],
        ['DEFAULTVALUE', item.defaultValue],
        ['ALIAS', item.alias]
    ]);
    applyOptionalWritableValues(attribute, [
        ['MAXTYPE', item.type],
        ['SEARCHTYPE', item.searchType],
        ['LENGTH', item.length],
        ['SCALE', item.scale]
    ]);

    // Set the domain after MAXTYPE and LENGTH for domain validation to succeed
    applyValues(attribute, [['DOMAINID', item.domain]]);

    applyWritableValues(attribute, [
        ['COLUMNNAME', item.column],
        ['AUTOKEYNAME', item.autonumber],
        ['TEXTDIRECTION', item.textDirection],
        ['SEQUENCENAME', item.sequenceName],
        ['COMPLEXEXPRESSION', item.typeOfComplexExpression],
        ['REQUIRED', item.required],
        ['PERSISTENT', item.persistent],
        ['MUSTBE', item.mustBe],
        ['CANAUTONUM', item.canAutonumber],
        ['LOCALIZABLE', item.localizable],
        ['ISPOSITIVE', item.positive],
        ['ISLDOWNER', item.longDescriptionOwner],
        ['EAUDITENABLED', item.auditEnabled],
        ['MLSUPPORTED', item.multilanguageSupported],
        ['MLINUSE', item.multilanguageInUse],
        ['ESIGENABLED', item.eSignatureEnabled]
    ]);

    // These are set separately because the SAMEASATTRIBUTE value is read-only until the SAMEASOBJECT value is set first.  So we have to set them in two steps.
    setValue(attribute, 'SAMEASOBJECT', item.sameAsObject, MboConstants.NOACCESSCHECK);
    setValue(attribute, 'SAMEASATTRIBUTE', item.sameAsAttribute, MboConstants.NOACCESSCHECK);
    setValue(attribute, 'PRIMARYKEYCOLSEQ', item.primaryColumn, MboConstants.NOACCESSCHECK);
}

function applyIndexes(mbo: psdi.mbo.MboRemote, maxObject: MaximoObject): void {
    const indexSet = mbo.getMboSet('MAXSYSINDEXES');
    const indexes = recordsByKey(indexSet, (index) => index.getString('NAME'));

    maxObject.indexes?.forEach(function (item: Index) {
        let index = indexes.get(item.index);

        if (item._delete) {
            if (index) {
                index.delete();
            }
        } else {
            if (!index && item.columns.length > 0) {
                index = indexSet.add();
                setValue(index, 'NAME', item.index);

                applyOptionalWritableValues(index, [
                    ['STORAGEPARTITION', item.storagePartition]
                ]);
                applyWritableValues(index, [
                    ['UNIQUE', item.enforceUniqueness],
                    ['CLUSTERRULE', item.clusteredIndex],
                    ['REQUIRED', item.required],
                    ['TEXTSEARCH', item.textSearchIndex]
                ]);

                var maxSysKeysSet = index.getMboSet('MAXSYSKEYS');

                item.columns.forEach(function (column: Column) {
                    var key = maxSysKeysSet.add();
                    applyWritableValues(key, [
                        ['COLNAME', column.column],
                        ['ASCENDING', column.ascending],
                        ['COLSEQ', column.sequence]
                    ]);
                });
            }
        }
    });
}

function applyRelationships(mbo: psdi.mbo.MboRemote, maxObject: MaximoObject): void {
    const relationshipSet = mbo.getMboSet('MAXRELATIONSHIP');
    const relationships = recordsByKey(relationshipSet, (relationship) => relationship.getString('NAME'));

    maxObject.relationships?.forEach(function (item: Relationship) {
        let relationship = relationships.get(item.relationship);

        if (item._delete) {
            if (relationship) {
                relationship.delete();
            }
        } else {
            if (!relationship) {
                relationship = relationshipSet.add();
                setValue(relationship, 'NAME', item.relationship);
                setValue(relationship, 'CHILD', item.child);
            } else if (!equalsIgnoreCase(item.child, relationship.getString('CHILD'))) {
                relationship.delete();
                relationship = relationshipSet.add();
                setValue(relationship, 'NAME', item.relationship);
                setValue(relationship, 'CHILD', item.child);
            }

            applyValues(relationship, [
                ['REMARKS', item.remarks],
                ['WHERECLAUSE', item.whereClause]
            ]);

            applyWritableValues(relationship, [
                ['CARDINALITY', toExternalSynonymValue('RPTCARDINALITY', item.cardinality, relationship)],
                ['DBJOINREQUIRED', item.dbJoinRequired],
                ['ISDEFAULT', item.isDefault]
            ]);
        }
    });
}

/**
 * Lookup maps are applied after the object is saved: Maximo validates them against the committed
 * attribute records, so an attribute added in the same deploy must exist first.
 */
function applyLookupMaps(mboSet: psdi.mbo.MboSetRemote, maxObject: MaximoObject): void {
    const items = maxObject.attributes.filter((item) => !item._delete && item.lookupMaps.length > 0);
    if (items.length === 0) return;

    // The object was saved just before, so it exists.
    const attributes = recordsByKey(findObject(mboSet, maxObject.object)!.getMboSet('MAXATTRIBUTECFG'), (attribute) => attribute.getString('ATTRIBUTENAME'));
    items.forEach(function (item: MaximoAttribute) {
        const attribute = attributes.get(item.attribute);
        if (!attribute) return;
        const lookupMapSet = attribute.getMboSet('MAXLOOKUPMAP');
        const rows = recordsByKey(lookupMapSet, (row) => lookupMapKey(row.getString('TARGETATTR'), row.getString('SOURCE')));
        item.lookupMaps.forEach(function (lookupMap: LookupMap) {
            let row = rows.get(lookupMapKey(lookupMap.targetAttribute, lookupMap.sourceObject));

            if (lookupMap._delete) {
                if (row) {
                    row.delete();
                }
                return;
            }

            if (!row) {
                row = lookupMapSet.add();
                // The source key is validated against the source object, so the source is set first.
                applyValues(row, [
                    ['TARGETATTR', lookupMap.targetAttribute],
                    ['SOURCE', lookupMap.sourceObject]
                ]);
            }
            applyValues(row, [
                ['SOURCEKEY', lookupMap.sourceKey],
                ['SEQNUM', lookupMap.sequence],
                ['ALLOWNULL', lookupMap.allowNull]
            ]);
        });
        resetLookupMapCursor(lookupMapSet);
    });

    mboSet.save();
}

function lookupMapKey(targetAttribute: string, sourceObject: string): string {
    return targetAttribute + '.' + sourceObject;
}

function deleteLookupMaps(lookupMapSet: psdi.mbo.MboSetRemote): void {
    lookupMapSet.deleteAll();
    resetLookupMapCursor(lookupMapSet);
}

// Temporary workaround for an NPE in Marvin's MrvMaxLookupMapSet, which calls getMbo().getString() after save.
function resetLookupMapCursor(lookupMapSet: psdi.mbo.MboSetRemote): void {
    lookupMapSet.moveFirst();
}

/** Maximo stores object, attribute, relationship and index names upper case and has always matched them case insensitively. */
function upperCaseKey(value: any): any {
    return typeof value === 'string' ? value.toUpperCase() : value;
}

function equalsIgnoreCase(left: any, right: any): boolean {
    if (left === null || typeof left === 'undefined' || right === null || typeof right === 'undefined') {
        return false;
    }
    return String(left).toLowerCase() === String(right).toLowerCase();
}

export enum SearchType {
    None = 'NONE',
    Exact = 'EXACT',
    Wildcard = 'WILDCARD',
    Text = 'TEXT'
}

export enum TextDirection {
    Contextual = 'CONTEXTUAL',
    LTR = 'LTR',
    RTL = 'RTL'
}

export interface RelationshipInput {
    _delete?: boolean;
    relationship: string;
    remarks?: string | null;
    child: string;
    whereClause?: string | null;
    cardinality?: string | null;
    dbJoinRequired?: number | null;
    isDefault?: boolean;
    _retain?: any;
}

export class Relationship {
    static _keys = ['relationship'];

    _delete: boolean = false;
    relationship: string;
    remarks: string | null = null;
    child: string;
    whereClause: string | null = null;
    cardinality: string | null = null;
    dbJoinRequired: number | null = null;
    isDefault: boolean = false;
    _retain: any = [];

    constructor(input: RelationshipInput) {
        this._delete = valueOrDefault(input._delete, this._delete);
        this.relationship = upperCaseKey(input.relationship);
        this.remarks = valueOrDefault(input.remarks, this.remarks);
        this.child = input.child;
        this.whereClause = valueOrDefault(input.whereClause, this.whereClause);
        this.cardinality = valueOrDefault(input.cardinality, this.cardinality);
        this.dbJoinRequired = valueOrDefault(input.dbJoinRequired, this.dbJoinRequired);
        this.isDefault = valueOrDefault(input.isDefault, this.isDefault);
        this._retain = valueOrDefault(input._retain, this._retain);
    }
}

export interface ColumnInput {
    column: string;
    ascending?: boolean;
    sequence: number;
}

export class Column {
    column: string;
    ascending: boolean = false;
    sequence: number;

    constructor(input: ColumnInput) {
        this.column = input.column;
        this.ascending = valueOrDefault(input.ascending, this.ascending);
        this.sequence = input.sequence;
    }
}

export interface IndexInput {
    _delete?: boolean;
    index: string;
    enforceUniqueness?: boolean;
    clusteredIndex?: boolean;
    required?: boolean;
    textSearchIndex?: boolean;
    storagePartition?: string | null;
    columns?: ColumnInput[] | null;
}

export class Index {
    _delete: boolean = false;
    index: string;
    enforceUniqueness: boolean = false;
    clusteredIndex: boolean = false;
    required: boolean = false;
    textSearchIndex: boolean = false;
    storagePartition: string | null = null;
    columns: Column[] = [];

    constructor(input: IndexInput) {
        this._delete = valueOrDefault(input._delete, this._delete);
        this.index = upperCaseKey(input.index);
        this.enforceUniqueness = valueOrDefault(input.enforceUniqueness, this.enforceUniqueness);
        this.clusteredIndex = valueOrDefault(input.clusteredIndex, this.clusteredIndex);
        this.required = valueOrDefault(input.required, this.required);
        this.textSearchIndex = valueOrDefault(input.textSearchIndex, this.textSearchIndex);
        this.storagePartition = valueOrDefault(input.storagePartition, this.storagePartition);
        this.columns = arrayOrEmpty(input.columns).map((column) => new Column(column));
    }
}

export interface LookupMapInput {
    _delete?: boolean;
    targetAttribute: string;
    sourceObject: string;
    sourceKey?: string;
    sequence?: number;
    allowNull?: boolean;
    _retain?: any;
}

export class LookupMap {
    static _keys = ['targetAttribute', 'sourceObject'];

    _delete: boolean = false;
    targetAttribute: string;
    sourceObject: string;
    sourceKey?: string;
    sequence?: number;
    allowNull: boolean = true;
    _retain: any = [];

    constructor(input: LookupMapInput) {
        this._delete = valueOrDefault(input._delete, this._delete);
        this.targetAttribute = upperCaseKey(input.targetAttribute);
        this.sourceObject = upperCaseKey(input.sourceObject);
        this.sourceKey = valueOrDefault(input.sourceKey, this.sourceKey);
        this.sequence = valueOrDefault(input.sequence, this.sequence);
        this.allowNull = valueOrDefault(input.allowNull, this.allowNull);
        this._retain = valueOrDefault(input._retain, this._retain);
    }
}

export interface MaximoAttributeInput {
    _delete?: boolean;
    attribute: string;
    description: string;
    title: string;
    type?: string;
    length?: number;
    scale?: number;
    required?: boolean;
    class?: string | null;
    domain?: string | null;
    defaultValue?: string | null;
    alias?: string | null;
    column?: string | null;
    sameAsObject?: string | null;
    sameAsAttribute?: string | null;
    autonumber?: string | null;
    localizable?: boolean;
    textDirection?: TextDirection | null;
    persistent?: boolean;
    mustBe?: boolean;
    positive?: boolean;
    canAutonumber?: boolean;
    longDescriptionOwner?: boolean;
    sequenceName?: string | null;
    typeOfComplexExpression?: string | null;
    auditEnabled?: boolean;
    multilanguageInUse?: boolean;
    multilanguageSupported?: boolean;
    eSignatureEnabled?: boolean;
    primaryColumn?: number | null;
    searchType?: SearchType;
    lookupMaps?: LookupMapInput[] | null;
    _retain?: any;
}

export class MaximoAttribute {
    static _keys = ['attribute'];

    _delete: boolean = false;
    attribute: string;
    description: string;
    title: string;
    type?: string;
    length?: number;
    scale?: number;
    required: boolean = false;
    class?: string | null;
    domain?: string | null;
    defaultValue?: string | null;
    alias?: string | null;
    column?: string | null;
    sameAsObject?: string | null;
    sameAsAttribute?: string | null;
    autonumber?: string | null;
    localizable: boolean = false;
    textDirection?: TextDirection | null;
    persistent: boolean = true;
    mustBe: boolean = false;
    positive: boolean = false;
    canAutonumber: boolean = false;
    longDescriptionOwner: boolean = false;
    sequenceName?: string | null;
    typeOfComplexExpression?: string | null;
    auditEnabled: boolean = false;
    multilanguageInUse: boolean = false;
    multilanguageSupported: boolean = false;
    eSignatureEnabled: boolean = false;
    primaryColumn: number | null = null;
    searchType?: SearchType;
    lookupMaps: LookupMap[] = [];
    _retain: any = [];

    constructor(input: MaximoAttributeInput) {
        this._delete = valueOrDefault(input._delete, this._delete);
        this.attribute = upperCaseKey(input.attribute);
        this.description = input.description;
        this.title = input.title;
        this.type = valueOrDefault(input.type, this.type);
        this.length = valueOrDefault(input.length, this.length);
        this.scale = valueOrDefault(input.scale, this.scale);
        this.required = valueOrDefault(input.required, this.required);
        this.class = valueOrDefault(input.class, this.class);
        this.domain = valueOrDefault(input.domain, this.domain);
        this.defaultValue = valueOrDefault(input.defaultValue, this.defaultValue);
        this.alias = valueOrDefault(input.alias, this.alias);
        this.column = valueOrDefault(input.column, this.column);
        this.sameAsObject = valueOrDefault(input.sameAsObject, this.sameAsObject);
        this.sameAsAttribute = valueOrDefault(input.sameAsAttribute, this.sameAsAttribute);
        this.autonumber = valueOrDefault(input.autonumber, this.autonumber);
        this.localizable = valueOrDefault(input.localizable, this.localizable);
        this.textDirection = valueOrDefault(input.textDirection, this.textDirection);
        this.persistent = valueOrDefault(input.persistent, this.persistent);
        this.mustBe = valueOrDefault(input.mustBe, this.mustBe);
        this.positive = valueOrDefault(input.positive, this.positive);
        this.canAutonumber = valueOrDefault(input.canAutonumber, this.canAutonumber);
        this.longDescriptionOwner = valueOrDefault(input.longDescriptionOwner, this.longDescriptionOwner);
        this.sequenceName = valueOrDefault(input.sequenceName, this.sequenceName);
        this.typeOfComplexExpression = valueOrDefault(input.typeOfComplexExpression, this.typeOfComplexExpression);
        this.auditEnabled = valueOrDefault(input.auditEnabled, this.auditEnabled);
        this.multilanguageInUse = valueOrDefault(input.multilanguageInUse, this.multilanguageInUse);
        this.multilanguageSupported = valueOrDefault(input.multilanguageSupported, this.multilanguageSupported);
        this.eSignatureEnabled = valueOrDefault(input.eSignatureEnabled, this.eSignatureEnabled);
        this.primaryColumn = valueOrDefault(input.primaryColumn, this.primaryColumn);
        this.searchType = valueOrDefault(input.searchType, this.searchType);
        this.lookupMaps = arrayOrEmpty(input.lookupMaps).map((lookupMap) => new LookupMap(lookupMap));
        this._retain = valueOrDefault(input._retain, this._retain);
    }
}

export interface MaximoObjectInput {
    _delete?: boolean;
    object: string;
    description?: string;
    service?: string;
    entity?: string | null;
    class?: string | null;
    extendsObject?: string | null;
    level?: string;
    textDirection?: TextDirection | null;
    mainObject?: boolean;
    loadDefaultAttributes?: boolean;
    persistent?: boolean;
    storagePartition?: string | null;
    uniqueColumn?: string | null;
    languageTable?: string | null;
    languageColumn?: string | null;
    alternateIndex?: string | null;
    triggerRoot?: string | null;
    addRowstamp?: boolean;
    textSearchEnabled?: boolean;
    view?: boolean;
    viewWhere?: string | null;
    joinToObject?: string | null;
    viewSelect?: string | null;
    automaticallySelect?: boolean;
    viewFrom?: string | null;
    auditEnabled?: boolean;
    auditTable?: string | null;
    eAuditFilter?: string | null;
    eSignatureFilter?: string | null;
    attributes?: MaximoAttributeInput[] | null;
    relationships?: RelationshipInput[] | null;
    indexes?: IndexInput[] | null;
    _retain?: any;
}

export class MaximoObject {
    static _keys = ['object'];

    _delete = false;
    object: string;
    description: string | null = null;
    service: string | null = null;
    entity: string | null = null;
    class: string | null = null;
    extendsObject: string | null = null;
    level?: string;
    textDirection: TextDirection | null = null;
    mainObject: boolean = false;
    loadDefaultAttributes: boolean = true;
    persistent: boolean = true;
    storagePartition: string | null = null;
    uniqueColumn: string | null = null;
    languageTable: string | null = null;
    languageColumn: string | null = null;
    alternateIndex: string | null = null;
    triggerRoot: string | null = null;
    addRowstamp: boolean = true;
    textSearchEnabled: boolean = false;
    view: boolean = false;
    viewWhere: string | null = null;
    joinToObject: string | null = null;
    viewSelect: string | null = null;
    automaticallySelect: boolean = true;
    viewFrom: string | null = null;
    auditEnabled: boolean = false;
    auditTable: string | null = null;
    eAuditFilter: string | null = null;
    eSignatureFilter: string | null = null;
    attributes: MaximoAttribute[] = [];
    relationships: Relationship[] = [];
    indexes: Index[] = [];
    _retain: any = [];

    constructor(input: MaximoObjectInput) {
        requireKeys(MaximoObject, input, 'Maximo object');
        this._delete = valueOrDefault(input._delete, this._delete);
        this.object = upperCaseKey(input.object);
        this.description = valueOrDefault(input.description, this.description);
        this.service = valueOrDefault(input.service, this.service);
        this.entity = valueOrDefault(input.entity, this.entity);
        this.class = valueOrDefault(input.class, this.class);
        this.extendsObject = valueOrDefault(input.extendsObject, this.extendsObject);
        this.level = valueOrDefault(input.level, this.level);
        this.textDirection = valueOrDefault(input.textDirection, this.textDirection);
        this.mainObject = valueOrDefault(input.mainObject, this.mainObject);
        this.loadDefaultAttributes = valueOrDefault(input.loadDefaultAttributes, this.loadDefaultAttributes);
        this.persistent = valueOrDefault(input.persistent, this.persistent);
        this.storagePartition = valueOrDefault(input.storagePartition, this.storagePartition);
        this.uniqueColumn = valueOrDefault(input.uniqueColumn, this.uniqueColumn);
        this.languageTable = valueOrDefault(input.languageTable, this.languageTable);
        this.languageColumn = valueOrDefault(input.languageColumn, this.languageColumn);
        this.alternateIndex = valueOrDefault(input.alternateIndex, this.alternateIndex);
        this.triggerRoot = valueOrDefault(input.triggerRoot, this.triggerRoot);
        this.addRowstamp = valueOrDefault(input.addRowstamp, this.addRowstamp);
        this.textSearchEnabled = valueOrDefault(input.textSearchEnabled, this.textSearchEnabled);
        this.view = valueOrDefault(input.view, this.view);
        this.viewWhere = valueOrDefault(input.viewWhere, this.viewWhere);
        this.joinToObject = valueOrDefault(input.joinToObject, this.joinToObject);
        this.viewSelect = valueOrDefault(input.viewSelect, this.viewSelect);
        this.automaticallySelect = valueOrDefault(input.automaticallySelect, this.automaticallySelect);
        this.viewFrom = valueOrDefault(input.viewFrom, this.viewFrom);
        this.auditEnabled = valueOrDefault(input.auditEnabled, this.auditEnabled);
        this.auditTable = valueOrDefault(input.auditTable, this.auditTable);
        this.eAuditFilter = valueOrDefault(input.eAuditFilter, this.eAuditFilter);
        this.eSignatureFilter = valueOrDefault(input.eSignatureFilter, this.eSignatureFilter);
        this.attributes = arrayOrEmpty(input.attributes).map((attribute) => new MaximoAttribute(attribute));
        this.relationships = arrayOrEmpty(input.relationships).map((relationship) => new Relationship(relationship));
        this.indexes = arrayOrEmpty(input.indexes).map((index) => new Index(index));
        this._retain = valueOrDefault(input._retain, this._retain);
    }
}
