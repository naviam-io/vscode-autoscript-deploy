var MXServerType = Java.type('psdi.server.MXServer');

export function close(mboSet: any): void {
    if (mboSet) {
        try {
            mboSet.cleanup();
            mboSet.close();
        } catch (ignored) {}
    }
}

export function currentUserInfo(): psdi.security.UserInfo {
    if (typeof userInfo !== 'undefined' && userInfo) {
        return userInfo;
    }
    if (typeof request !== 'undefined' && request && typeof request.getUserInfo === 'function') {
        const reqUser = request.getUserInfo();
        if (reqUser) {
            return reqUser;
        }
    }
    return MXServerType.getMXServer().getSystemUserInfo();
}

/**
 * Opens an MboSet, runs `fn` outside the `try / finally` frame so OpenJ9 Nashorn optimistic
 * `RewriteException` deoptimizations inside loops or object literals never collide with a
 * `finally` stackmap frame (`JVMVRFY021`), and closes the set in `finally`.
 */
export function withMboSet<T>(objectName: string, fn: (mboSet: any) => T): T {
    const MXServer = Java.type('psdi.server.MXServer');
    let mboSet: any = null;
    try {
        mboSet = MXServer.getMXServer().getMboSet(objectName, currentUserInfo());
        return fn(mboSet);
    } finally {
        close(mboSet);
    }
}

/** Deletes the rows of `objectName` whose `attribute` equals `value`, and saves. */
export function deleteRows(objectName: string, attribute: string, value: string): void {
    const SqlFormat = Java.type('psdi.mbo.SqlFormat');
    withMboSet(objectName, function (mboSet: any): void {
        const sqlf = new SqlFormat(attribute + ' = :1');
        sqlf.setObject(1, objectName, attribute, value);
        mboSet.setWhere(sqlf.format());
        mboSet.deleteAll();
        mboSet.save();
    });
}

export type StringSet = { add: (key: string) => boolean; has: (key: string) => boolean };

/** String set backed by `java.util.HashSet` on Maximo (avoiding Nashorn's >500-key object dictionary bug). */
export function newStringSet(): StringSet {
    const HashSet = Java.type('java.util.HashSet');
    const candidate = HashSet ? new HashSet() : null;
    if (candidate && typeof candidate.add === 'function' && typeof candidate.contains === 'function') {
        return {
            add: function (key: string): boolean {
                return Boolean(candidate.add(key));
            },
            has: function (key: string): boolean {
                return Boolean(candidate.contains(key));
            }
        };
    }
    const fallback: Record<string, boolean> = {};
    return {
        add: function (key: string): boolean {
            if (fallback[key]) return false;
            fallback[key] = true;
            return true;
        },
        has: function (key: string): boolean {
            return Boolean(fallback[key]);
        }
    };
}

export type StringMap<V> = {
    set: (key: string, value: V) => void;
    get: (key: string) => V | undefined;
    delete: (key: string) => void;
    forEach: (fn: (value: V) => void) => void;
};

/** String-keyed map backed by `java.util.HashMap` on Maximo (avoiding Nashorn's >500-key object dictionary bug). */
export function newStringMap<V>(): StringMap<V> {
    const HashMap = Java.type('java.util.HashMap');
    const candidate = HashMap ? new HashMap() : null;
    if (candidate && typeof candidate.put === 'function' && typeof candidate.get === 'function') {
        return {
            set: function (key: string, value: V): void {
                candidate.put(key, value);
            },
            get: function (key: string): V | undefined {
                const found = candidate.containsKey(key) ? candidate.get(key) : undefined;
                return found === null ? undefined : found;
            },
            delete: function (key: string): void {
                candidate.remove(key);
            },
            forEach: function (fn: (value: V) => void): void {
                const values = candidate.values().iterator();
                while (values.hasNext()) {
                    fn(values.next());
                }
            }
        };
    }
    const fallback: Record<string, V> = {};
    return {
        set: function (key: string, value: V): void {
            fallback[key] = value;
        },
        get: function (key: string): V | undefined {
            return Object.prototype.hasOwnProperty.call(fallback, key) ? fallback[key] : undefined;
        },
        delete: function (key: string): void {
            delete fallback[key];
        },
        forEach: function (fn: (value: V) => void): void {
            Object.keys(fallback).forEach(function (key: string): void {
                fn(fallback[key]);
            });
        }
    };
}

/** Indexes the set's records by key in one scan, so each payload item is matched without rescanning the set. */
export function recordsByKey(mboSet: psdi.mbo.MboSetRemote, keyOf: (mbo: psdi.mbo.MboRemote) => string): StringMap<psdi.mbo.MboRemote> {
    const records = newStringMap<psdi.mbo.MboRemote>();
    let mbo = mboSet.moveFirst();
    while (mbo) {
        records.set(keyOf(mbo), mbo);
        mbo = mboSet.moveNext();
    }
    return records;
}

/** A missing or null value takes the default; an empty string is kept, since it clears the attribute in Maximo. */
export function valueOrDefault<T>(value: T | null | undefined, defaultValue: T): T {
    return typeof value === 'undefined' || value === null ? defaultValue : value;
}

export function booleanOrDefault(value: any, defaultValue: boolean): boolean {
    return typeof value === 'undefined' ? defaultValue : value == true;
}

export function arrayOrEmpty<T>(value: T[] | null | undefined): T[] {
    return Array.isArray(value) ? value : [];
}

/** Throws when any of the model's `_keys` is missing or blank on the input, naming the keys present. */
export function requireKeys(model: any, input: any, label: string): void {
    const missing: string[] = [];
    const present: string[] = [];

    (model._keys as string[]).forEach(function (key: string): void {
        const value = input ? input[key] : null;
        if (value === undefined || value === null || String(value).trim() === '') {
            missing.push('"' + key + '"');
        } else {
            present.push(key + ': ' + value);
        }
    });

    if (missing.length > 0) {
        throw new Error(
            'The ' +
                label +
                ' is missing ' +
                (missing.length > 1 ? 'keys ' : 'key ') +
                missing.join(', ') +
                (present.length > 0 ? ' (' + present.join(', ') + ')' : '') +
                '.'
        );
    }
}

/**
 * Throws when two rows share the same values for the keys. Maximo refuses a duplicate row only when it
 * is added, which for a recreated record is after the existing one is deleted and saved.
 */
export function rejectDuplicates(owner: string, label: string, rows: any[], keys: string[]): void {
    const HashSet = Java.type('java.util.HashSet');
    const seen = new HashSet();
    rows.forEach(function (row: any): void {
        const parts = keys.map(function (key: string): string {
            return row[key] === undefined || row[key] === null ? '' : String(row[key]);
        });
        if (!seen.add(parts.join('\u0000'))) {
            const value = parts.filter(function (part: string): boolean {
                return part !== '';
            });
            throw new Error(owner + ' lists the ' + label + ' ' + value.join(' ') + ' more than once.');
        }
    });
}

let sseOutput: any = null;
let reportedMissing: Record<string, boolean> = {};

export function configureSse(requestContext?: any): void {
    reportedMissing = {};
    sseOutput = null;
    if (!requestContext || typeof requestContext.getHttpServletResponse !== 'function') {
        return;
    }

    const response = requestContext.getHttpServletResponse();
    if (!response) {
        return;
    }
    sseOutput = response.getOutputStream();
    response.setBufferSize(0);
    response.setContentType('text/event-stream');
    response.addHeader('Connection', 'keep-alive');
    response.addHeader('Cache-Control', 'no-cache');
    response.addHeader('X-Accel-Buffering', 'no');
    response.setHeader('Content-Encoding', 'none');
    response.flushBuffer();
}

export function updateProgress(message: string): void {
    writeServerSentEvent('progress', message, 500);
}

export function updateError(message: string): void {
    writeServerSentEvent('error', message, 5000);
}

export function updateWarning(message: string): void {
    writeServerSentEvent('warning', message, 5000);
}

export function updateInfo(message: string): void {
    writeServerSentEvent('info', message, 0);
}

function writeServerSentEvent(event: string, message: string, sleepMillis: number): void {
    if (!sseOutput || !message) {
        return;
    }

    const JavaString = Java.type('java.lang.String');
    const System = Java.type('java.lang.System');
    const Thread = Java.type('java.lang.Thread');
    const data = String(message).split(/\r?\n/).join('\ndata: ');
    const payload = 'id: ' + System.currentTimeMillis() + '\nevent: ' + event + '\ndata: ' + data + '\n\n';

    sseOutput.write(new JavaString(payload).getBytes('UTF-8'));
    sseOutput.flush();
    Thread.sleep(sleepMillis);
}

export function hasAttribute(mbo: psdi.mbo.MboRemote, field: string): boolean {
    const objectName = mbo.getName();
    if (MXServerType.getMXServer().getMaximoDD().getMboSetInfo(objectName).getMboValueInfo(field) != null) {
        return true;
    }

    const key = objectName + '.' + field;
    if (!reportedMissing[key]) {
        reportedMissing[key] = true;
        updateInfo('Skipped ' + key + ', the attribute does not exist in this Maximo version.');
    }
    return false;
}

export function setValue(mbo: psdi.mbo.MboRemote, field: string, value: any, accessModifier?: any): void {
    if (typeof value === 'undefined') {
        return;
    }

    if (!hasAttribute(mbo, field)) {
        return;
    }

    if (value === null) {
        if (typeof accessModifier !== 'undefined') {
            mbo.setValueNull(field, accessModifier);
        } else {
            mbo.setValueNull(field);
        }
        return;
    }

    if (typeof accessModifier !== 'undefined') {
        mbo.setValue(field, value, accessModifier);
    } else {
        mbo.setValue(field, value);
    }
}

/** Sets each [field, value, accessModifier?] entry, a null value clearing the field. */
export function applyValues(mbo: psdi.mbo.MboRemote, updates: Array<[string, any, any?]>): void {
    updates.forEach(function (update) {
        setValue(mbo, update[0], update[1], update[2]);
    });
}

export function applyWritableValues(mbo: psdi.mbo.MboRemote, updates: Array<[string, any]>): void {
    updates.forEach(function (update) {
        if (isWritable(mbo, update[0])) {
            setValue(mbo, update[0], update[1]);
        }
    });
}

export function applyOptionalWritableValues(mbo: psdi.mbo.MboRemote, updates: Array<[string, any]>): void {
    updates.forEach(function (update) {
        if (update[1] !== null && typeof update[1] !== 'undefined' && isWritable(mbo, update[0])) {
            setValue(mbo, update[0], update[1]);
        }
    });
}

/** Sets each [field, value, accessModifier?] entry whose value is not null or undefined. */
export function applyOptionalValues(mbo: psdi.mbo.MboRemote, updates: Array<[string, any, any?]>): void {
    updates.forEach(function (update) {
        if (update[1] !== null) {
            setValue(mbo, update[0], update[1], update[2]);
        }
    });
}

export function isWritable(mbo: psdi.mbo.MboRemote, field: string): boolean {
    return hasAttribute(mbo, field) && !(mbo as any).getMboValue(field).isReadOnly();
}

/**
 * The internal value of a synonym domain field written as !VALUE!, or null for a plain localized value.
 * A value that starts with ! is reserved for this syntax. See docs/modules/nashorn-library.md.
 */
export function parseInternalValue(value: any): string | null {
    if (typeof value !== 'string' || value.charAt(0) !== '!') {
        return null;
    }

    const match = /^!([^!]+)!$/.exec(value);
    if (!match) {
        throw new Error(
            'The value "' + value + '" is not valid. A value that starts with ! must be an internal value written as !VALUE!, for example !MAXTABLE!.'
        );
    }

    return match[1];
}

/**
 * The value to set on a synonym domain field: a plain localized value unchanged, an internal value
 * resolved to the target server's default localized value.
 */
export function toExternalSynonymValue(domainId: string, value: any, mbo?: psdi.mbo.MboRemote): any {
    const internalValue = parseInternalValue(value);
    if (internalValue === null) {
        return value;
    }

    let external: any = null;
    try {
        const translator = MXServerType.getMXServer().getMaximoDD().getTranslator();
        external = mbo ? translator.toExternalDefaultValue(domainId, internalValue, mbo) : translator.toExternalDefaultValue(domainId, internalValue);
    } catch (ignored) {
        external = null;
    }

    if (external === null || typeof external === 'undefined' || String(external) === '') {
        throw new Error('The value "' + value + '" is not valid. ' + internalValue + ' is not an internal value of the ' + domainId + ' synonym domain.');
    }

    return String(external);
}

/** The internal value of a synonym domain field, whichever form it is written in, for logic that depends on it. */
export function toInternalSynonymValue(domainId: string, value: any, mbo?: psdi.mbo.MboRemote): any {
    const internalValue = parseInternalValue(value);
    if (internalValue !== null) {
        return internalValue;
    }

    if (value === null || typeof value === 'undefined' || value === '') {
        return value;
    }

    try {
        const translator = MXServerType.getMXServer().getMaximoDD().getTranslator();
        const internal = mbo ? translator.toInternalString(domainId, value, mbo) : translator.toInternalString(domainId, value);
        return internal === null || typeof internal === 'undefined' || String(internal) === '' ? value : String(internal);
    } catch (ignored) {
        return value;
    }
}

export interface SummaryItem {
    id: number;
    label: string;
    description: string;
}

function collectListRecords(
    resultSet: any,
    columnCount: number,
    toItem?: ((values: string[]) => { label: string; description: string }) | null
): SummaryItem[] {
    const records: SummaryItem[] = [];
    while (resultSet.next()) {
        const values: string[] = [];
        for (let i = 0; i < columnCount; i++) {
            values.push(resultSet.getString(i + 2) || '');
        }
        const item = toItem ? toItem(values) : { label: values[0], description: values[1] };
        records.push({ id: Number(resultSet.getLong(1)), label: item.label, description: item.description });
    }
    return records;
}

/**
 * Lists an object's records as `{ id, label, description }` with plain SQL rather than an MboSet.
 * Row iteration runs outside the `try / finally` frame so OpenJ9 Nashorn never hits `JVMVRFY021`.
 */
export function listRecords(
    objectName: string,
    columns: string[],
    orderBy: string,
    toItem?: ((values: string[]) => { label: string; description: string }) | null,
    whereClause?: string
): SummaryItem[] {
    const DBShortcut = Java.type('psdi.mbo.DBShortcut');
    const MXServer = Java.type('psdi.server.MXServer');
    const maximo = MXServer.getMXServer();
    const uniqueIdName = maximo.getMaximoDD().getMboSetInfo(objectName).getUniqueIDName();
    let sql = 'select ' + uniqueIdName + ', ' + columns.join(', ') + ' from ' + objectName;
    if (whereClause) {
        sql += ' where ' + whereClause;
    }
    sql += ' order by ' + orderBy;

    const db = new DBShortcut();
    let resultSet: any = null;
    try {
        db.connect(maximo.getSystemUserInfo().getConnectionKey());
        resultSet = db.executeQuery(sql);
        return collectListRecords(resultSet, columns.length, toItem);
    } finally {
        if (resultSet != null) {
            resultSet.close();
        }
        db.close();
    }
}

/** Opens `objectName` as the calling user, looks up `id` by unique ID, and returns `null` when missing. */
export function withMboById<T>(
    objectName: string,
    id: string | number,
    fn: (mbo: psdi.mbo.MboRemote) => T | null
): T | null {
    if (id === null || typeof id === 'undefined' || String(id).trim() === '') {
        return null;
    }
    const numericId = Number(id);
    if (!isFinite(numericId)) {
        return null;
    }
    return withMboSet(objectName, function (mboSet: psdi.mbo.MboSetRemote): T | null {
        const mbo = mboSet.getMboForUniqueId(numericId);
        return mbo != null ? fn(mbo) : null;
    });
}

export function attributeExists(objectName: string, attributeName: string): boolean {
    const MXServer = Java.type('psdi.server.MXServer');
    const msi = MXServer.getMXServer().getMaximoDD().getMboSetInfo(objectName);
    return msi != null && msi.getMboValueInfo(attributeName) != null;
}

export function markedForRemoval(mbo: psdi.mbo.MboRemote): boolean {
    return attributeExists(mbo.getName(), 'CHANGED') && mbo.getString('CHANGED') === 'R';
}

/**
 * Copies `[property, attribute, type]` triples from a record during extraction. Booleans are always
 * written, other values only when set, and attributes missing in this Maximo version are skipped silently.
 */
export function putExtractedValues(
    target: Record<string, any>,
    mbo: psdi.mbo.MboRemote,
    mappings: Array<[string, string, ('boolean' | 'int')?]>
): void {
    mappings.forEach(function (mapping): void {
        const attribute = mapping[1];
        if (!attributeExists(mbo.getName(), attribute)) {
            return;
        }
        if (mapping[2] === 'boolean') {
            target[mapping[0]] = mbo.getBoolean(attribute);
        } else if (!mbo.isNull(attribute)) {
            target[mapping[0]] = mapping[2] === 'int' ? mbo.getInt(attribute) : mbo.getString(attribute);
        }
    });
}

/** Extracts non-removed child records from `relationship`, always resetting `where` and `orderBy`. */
export function extractChildren<T>(
    mbo: psdi.mbo.MboRemote,
    relationship: string,
    whereClause: string | null,
    orderBy: string,
    toPayload: (child: psdi.mbo.MboRemote) => T
): T[] {
    const children: T[] = [];
    const childSet = mbo.getMboSet(relationship);
    childSet.setWhere(whereClause || '');
    childSet.setOrderBy(orderBy);
    childSet.reset();
    let child = childSet.moveFirst();
    while (child != null) {
        if (!markedForRemoval(child)) {
            children.push(toPayload(child));
        }
        child = childSet.moveNext();
    }
    return children;
}
