import { configureSse, updateError } from '../core/util';
import { hasRetainDeclarations, retainIdentityOf } from '../core/retained-values';
import { deleteSnapshot, describeSnapshot, isSnapshotKey, snapshotKey } from '../core/snapshot-store';
import { errorResponse, HttpRequest, logHttpError, parseJsonBody, Route } from '../http/router';
import { DeployHandler, deployHandlers, extractConfigObject, listConfigObjects, snapshotProbes } from './registry';

type HandlerRegistry = Record<string, DeployHandler>;
type RequestPayload = Record<string, unknown>;

function errorMessageForSse(error: any): string {
    const formatted = errorResponse(error);
    const candidate = formatted && typeof formatted.message === 'string' ? formatted.message.trim() : '';
    return candidate || 'Configuration deployment failed.';
}

function isJavaException(error: any): boolean {
    const JavaException = Java.type('java.lang.Exception');
    return Boolean(JavaException && error instanceof JavaException);
}

/**
 * Builds every entry, then prepares every type, before applying any, so an entry its model or its
 * type's prepare rejects fails the deployment before Maximo is changed. See docs/modules/nashorn-library.md.
 */
function processPayload(payload: RequestPayload, registry: HandlerRegistry): void {
    const built: { handler: DeployHandler; records: any[] }[] = [];
    Object.keys(payload).forEach(function (type: string): void {
        const handler = registry[type];
        if (!handler) {
            return;
        }

        const items = payload[type];
        if (!Array.isArray(items)) {
            throw Error('The request body type "' + type + '" must be an array.');
        }

        built.push({
            handler: handler,
            records: items.map(function (item: any): any {
                return new handler.model(item);
            })
        });
    });

    built.forEach(function (entry): void {
        if (entry.handler.prepare) {
            entry.handler.prepare(entry.records);
        }
    });

    built.forEach(function (entry): void {
        entry.records.forEach(entry.handler.process);
    });
}

export function deployConfig(config?: RequestPayload, requestContext?: any): void {
    if (!config) {
        return;
    }

    configureSse(requestContext);

    try {
        processPayload(config, deployHandlers());
    } catch (error: any) {
        updateError(errorMessageForSse(error));
        if (isJavaException(error)) {
            error.printStackTrace();
        }
        throw error;
    } finally {
        configureSse();
    }
}

/**
 * The leftover snapshots the given payload would silently prefer over the live records.
 * See docs/modules/nashorn-library.md.
 */
export function listSnapshots(payload: RequestPayload): any[] {
    const found: any[] = [];
    if (!payload) {
        return found;
    }

    const probes = snapshotProbes();
    Object.keys(payload).forEach(function (type: string): void {
        const probe = Object.prototype.hasOwnProperty.call(probes, type) ? probes[type] : null;
        const items = payload[type];
        if (!probe || !Array.isArray(items)) {
            return;
        }

        items.forEach(function (item: any): void {
            if (!item || item._delete) {
                return;
            }

            let record: any;
            try {
                record = new probe.model(item);
            } catch (_error) {
                return;
            }
            if (!hasRetainDeclarations(record)) {
                return;
            }

            const identity = retainIdentityOf(record);
            const described = describeSnapshot(snapshotKey(probe.objectName, identity));
            if (described) {
                found.push({
                    key: described.key,
                    type: type,
                    object: probe.objectName,
                    identity: identity,
                    capturedOn: described.capturedOn
                });
            }
        });
    });

    return found;
}

export function discardSnapshots(keys: any): number {
    if (!Array.isArray(keys)) {
        throw Error('A snapshot discard request must carry a "keys" array.');
    }

    keys.forEach(function (key: any): void {
        if (!isSnapshotKey(String(key))) {
            throw Error('"' + String(key) + '" does not name a retained values snapshot.');
        }

        deleteSnapshot(String(key));
    });

    return keys.length;
}

export const configRoutes: Route[] = [
    {
        method: 'GET',
        path: '/config/:type',
        handle: function (_req: HttpRequest, params: Record<string, string>) {
            return { data: listConfigObjects(params.type) };
        }
    },
    {
        method: 'GET',
        path: '/config/:type/:id',
        handle: function (_req: HttpRequest, params: Record<string, string>) {
            return { data: extractConfigObject(params.type, params.id) };
        }
    },
    {
        method: 'POST',
        path: '/config',
        handle: function (req: HttpRequest) {
            const parsed = parseJsonBody(req, 'A configuration deployment requires a JSON request body.');
            const requestContext = typeof request !== 'undefined' ? request : undefined;
            const sseStream = Boolean(
                requestContext &&
                typeof requestContext.getHttpServletResponse === 'function' &&
                requestContext.getHttpServletResponse()
            );
            try {
                deployConfig(parsed, requestContext);
            } catch (error: any) {
                if (sseStream) {
                    logHttpError(error);
                    return undefined;
                }
                throw error;
            }
            return undefined;
        }
    },
    {
        method: 'POST',
        path: '/config/snapshots/list',
        handle: function (req: HttpRequest) {
            return { snapshots: listSnapshots(parseJsonBody(req)) };
        }
    },
    {
        method: 'POST',
        path: '/config/snapshots/discard',
        handle: function (req: HttpRequest) {
            return { discarded: discardSnapshots(parseJsonBody(req).keys) };
        }
    }
];
