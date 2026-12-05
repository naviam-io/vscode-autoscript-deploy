export interface ScriptError extends Error {
    reason: string;
}

export class ScriptError {
    name: string;
    reason: string;
    message: string;

    constructor(reason: string, message: string) {
        this.name = 'ScriptError';
        this.reason = reason;
        this.message = message;
    }
}
ScriptError.prototype = Object.create(Error.prototype);
ScriptError.prototype.constructor = ScriptError;

export type HttpRequest = {
    method: string;
    path: string[];
    query: (name: string) => string | null;
    body: string;
};

export type Route = {
    method: string;
    path: string;
    handle: (req: HttpRequest, params: Record<string, string>) => unknown;
};

export function isCreateOnly(req: HttpRequest): boolean {
    return String(req.query('createOnly')) === 'true';
}

export function parseJsonBody<T = any>(req: HttpRequest, requiredMessage?: string): T {
    const trimmed = String(req.body || '').trim();
    if (!trimmed) {
        if (requiredMessage) {
            throw new ScriptError('missing_body', requiredMessage);
        }
        return {} as T;
    }
    const parsed = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new ScriptError('invalid_request', 'Request body must be a JSON object.');
    }
    return parsed as T;
}

export function routePath(requestUri: string, contextPath: string, scriptName: string): string[] {
    let uri = String(requestUri || '');
    const ctx = String(contextPath || '');
    const name = String(scriptName || '').toLowerCase();

    if (ctx && uri.toLowerCase().indexOf(ctx.toLowerCase()) === 0) {
        uri = uri.substring(ctx.length);
    }
    if (uri.charAt(0) !== '/') {
        uri = '/' + uri;
    }

    const lower = uri.toLowerCase();
    const oslcPrefix = '/oslc/script/' + name;
    const apiPrefix = '/api/script/' + name;
    let rest: string | null = null;

    if (lower === oslcPrefix || lower.indexOf(oslcPrefix + '/') === 0) {
        rest = uri.substring(oslcPrefix.length);
    } else if (lower === apiPrefix || lower.indexOf(apiPrefix + '/') === 0) {
        rest = uri.substring(apiPrefix.length);
    } else {
        return [];
    }

    return rest
        .split('/')
        .filter(function (segment: string): boolean {
            return segment.length > 0;
        })
        .map(function (segment: string): string {
            return decodeURIComponent(segment);
        });
}

function matchPattern(pattern: string, pathSegments: string[]): Record<string, string> | null {
    const patternSegments = pattern.split('/').filter(function (segment: string): boolean {
        return segment.length > 0;
    });
    if (patternSegments.length !== pathSegments.length) {
        return null;
    }
    const params: Record<string, string> = {};
    for (let i = 0; i < patternSegments.length; i++) {
        const expected = patternSegments[i];
        const actual = pathSegments[i];
        if (expected.charAt(0) === ':') {
            params[expected.substring(1)] = actual;
        } else if (expected.toLowerCase() !== actual.toLowerCase()) {
            return null;
        }
    }
    return params;
}

export function logHttpError(error: any): void {
    if (typeof service !== 'undefined' && service && typeof service.log_error === 'function') {
        service.log_error(error);
    }
}

export function errorResponse(error: any): Record<string, unknown> {
    if (error instanceof ScriptError) {
        return { status: 'error', reason: error.reason, message: error.message };
    }
    if (error instanceof SyntaxError) {
        return { status: 'error', reason: 'syntax_error', message: error.message };
    }

    const MXException = Java.type('psdi.util.MXException');
    const RuntimeException = Java.type('java.lang.RuntimeException');
    if (MXException && error instanceof MXException) {
        return {
            status: 'error',
            reason: String(error.getErrorGroup()) + '_' + String(error.getErrorKey()),
            message: String(error.getMessage())
        };
    }
    if (RuntimeException && error instanceof RuntimeException) {
        const cause = typeof error.getCause === 'function' ? error.getCause() : null;
        if (MXException && cause && cause instanceof MXException) {
            return {
                status: 'error',
                reason: String(cause.getErrorGroup()) + '_' + String(cause.getErrorKey()),
                message: String(cause.getMessage())
            };
        }
        return { status: 'error', reason: 'runtime_exception', message: String(error.getMessage()) };
    }
    if (error instanceof Error || (error && typeof error.message === 'string')) {
        const out: Record<string, unknown> = { status: 'error', message: String(error.message) };
        if (typeof error.reason === 'string') {
            out.reason = error.reason;
        }
        return out;
    }
    return { status: 'error', message: String(error) };
}

export function dispatch(routes: Route[], req: HttpRequest): string | undefined {
    let pathMatched = false;

    for (let i = 0; i < routes.length; i++) {
        const route = routes[i];
        const params = matchPattern(route.path, req.path);
        if (params !== null) {
            pathMatched = true;
            if (route.method.toUpperCase() === req.method.toUpperCase()) {
                try {
                    const result = route.handle(req, params);
                    if (typeof result === 'undefined') {
                        return undefined;
                    }
                    const payload: Record<string, unknown> =
                        result && typeof result === 'object' ? (result as Record<string, unknown>) : { result: result };
                    if (typeof payload.status === 'undefined' || payload.status === null) {
                        payload.status = 'success';
                    }
                    return JSON.stringify(payload);
                } catch (error) {
                    logHttpError(error);
                    return JSON.stringify(errorResponse(error));
                }
            }
        }
    }

    if (pathMatched) {
        return JSON.stringify({
            status: 'error',
            reason: 'method_not_allowed',
            message: 'Method ' + req.method + ' is not allowed for /' + req.path.join('/') + '.'
        });
    }
    return JSON.stringify({
        status: 'error',
        reason: 'not_found',
        message: 'Unknown route /' + req.path.join('/') + '.'
    });
}
