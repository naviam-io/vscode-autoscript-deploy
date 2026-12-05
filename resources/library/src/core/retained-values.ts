/**
 * The retained values engine: applies a snapshot of an existing record to a deployment payload that
 * marks properties with "_retain". See docs/modules/nashorn-library.md for the contract.
 *
 * Knows nothing about any configuration type, and must stay free of Java.type so it can be unit
 * tested outside Maximo.
 */

/** A collection is any array of objects on the payload; the model classes already declare which. */
function retainIsCollection(value: any): boolean {
    return Array.isArray(value) && (value.length === 0 || (value[0] !== null && typeof value[0] === 'object'));
}

/** The natural key of a collection's rows. An empty collection has nothing to match, so none. */
function retainKeysOf(rows: any[]): string[] {
    const first = rows.length > 0 ? rows[0] : null;
    const keys = first && first.constructor ? (first.constructor as any)._keys : null;
    return Array.isArray(keys) ? keys : [];
}

/** A row's natural key as a lookup string. Maximo stores an empty value as null, so every blank reads as null. */
function retainKeyOf(row: any, keys: string[]): string {
    return JSON.stringify(
        keys.map(function (key: string): any {
            const value = row[key];
            return typeof value === 'undefined' || value === '' ? null : value;
        })
    );
}

/**
 * Rows by natural key, the first of any duplicates winning. Without keys nothing can match, so each
 * row is indexed by its position instead.
 */
function retainIndexRows(rows: any[], keys: string[]): any {
    const index = Object.create(null);
    rows.forEach(function (row: any, position: number): void {
        const key = keys.length > 0 ? retainKeyOf(row, keys) : String(position);
        if (row && !(key in index)) {
            index[key] = row;
        }
    });

    return index;
}

function retainCollectionNames(target: any): string[] {
    const names: string[] = [];
    for (const name in target) {
        if (Object.prototype.hasOwnProperty.call(target, name) && name !== '_retain' && retainIsCollection(target[name])) {
            names.push(name);
        }
    }

    return names;
}

/** Whether anything in the tree asks for retention, so an ordinary payload can skip capture. */
export function hasRetainDeclarations(target: any): boolean {
    if (!target) {
        return false;
    }

    if (Array.isArray(target._retain) && target._retain.length > 0) {
        return true;
    }

    const names = retainCollectionNames(target);
    for (let nameIndex = 0; nameIndex < names.length; nameIndex++) {
        const rows = target[names[nameIndex]];
        for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
            if (hasRetainDeclarations(rows[rowIndex])) {
                return true;
            }
        }
    }

    return false;
}

/**
 * Copies retained scalars from the snapshot, recursing into collections matched by natural key. A
 * row with no snapshot counterpart is left alone, so a newly shipped row gets the product default.
 * A "_retain" entry naming a collection instead appends the snapshot rows the payload does not
 * declare, so rows the customer added survive.
 */
function retainInto(target: any, snapshot: any): void {
    if (!target || !snapshot) {
        return;
    }

    const declared = Array.isArray(target._retain) ? target._retain : [];
    const retainedCollections: string[] = [];

    for (let index = 0; index < declared.length; index++) {
        const name = declared[index];
        if (retainIsCollection(target[name])) {
            retainedCollections.push(name);
        } else if (Object.prototype.hasOwnProperty.call(snapshot, name)) {
            target[name] = snapshot[name];
        }
    }

    retainCollectionNames(target).forEach(function (name: string): void {
        const targetRows = target[name];
        const snapshotRows = Array.isArray(snapshot[name]) ? snapshot[name] : [];
        const keys = retainKeysOf(targetRows);
        const snapshotIndex = retainIndexRows(snapshotRows, keys);

        targetRows.forEach(function (row: any): void {
            const key = retainKeyOf(row, keys);
            retainInto(row, snapshotIndex[key]);
            delete snapshotIndex[key];
        });

        if (retainedCollections.indexOf(name) === -1) {
            return;
        }

        for (const key in snapshotIndex) {
            targetRows.push(snapshotIndex[key]);
        }
    });
}

/**
 * Merges the snapshot into target and returns target rebuilt through its model constructor. Appended
 * snapshot rows hold only what extract returned; the rebuild gives them every property the model
 * defaults, which the apply layer expects to find. target itself is modified as well.
 */
export function applyRetainedValues(target: any, snapshot: any): any {
    retainInto(target, snapshot);

    if (!target || !target.constructor) {
        return target;
    }

    return new target.constructor(target);
}

/** The record's natural key values joined into one string, used as the snapshot identity. */
export function retainIdentityOf(target: any): string {
    const keys = target && target.constructor ? (target.constructor as any)._keys : null;
    if (!Array.isArray(keys) || keys.length === 0) {
        throw Error('Cannot identify this record for retention because its model declares no _keys.');
    }

    const values: string[] = [];
    for (let index = 0; index < keys.length; index++) {
        values.push(String(target[keys[index]]));
    }

    return values.join(':');
}
