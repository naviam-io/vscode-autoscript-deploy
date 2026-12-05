import { extractConfigObject } from '../config/registry';

/**
 * Reads the current configuration of one record as a detached, JSON-serialisable object.
 *
 * @param objectType the configuration object type, for example `'crontasks'`
 * @param uniqueId the unique id of the record, from `mbo.getUniqueIDValue()`
 * @returns the captured configuration, or `null` when the record does not exist
 */
export function captureExistingState(objectType: string, uniqueId: any): any {
    if (uniqueId === null || typeof uniqueId === 'undefined') {
        return null;
    }

    const raw = extractConfigObject(objectType, uniqueId);
    return raw == null ? null : JSON.parse(JSON.stringify(raw));
}
