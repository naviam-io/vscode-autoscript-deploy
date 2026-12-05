import { adminRoutes } from '../admin/admin';
import { configRoutes } from '../config/config';
import { formRoutes } from '../forms/forms';
import { reportRoutes } from '../reports/reports';
import { screenRoutes } from '../screens/screens';
import { scriptRoutes } from '../scripts/scripts';
import { checkPermission } from './permissions';
import { dispatch, errorResponse, HttpRequest, logHttpError, Route, routePath } from './router';

const routes: Route[] = configRoutes.concat(adminRoutes, formRoutes, reportRoutes, screenRoutes, scriptRoutes);

export function handleHttpRequest(): string | undefined {
    try {
        checkPermission('NAVIAM_UTILS', 'DEPLOYSCRIPT');
    } catch (error) {
        logHttpError(error);
        return JSON.stringify(errorResponse(error));
    }

    const servletRequest =
        typeof request !== 'undefined' && request && typeof request.getHttpServletRequest === 'function'
            ? request.getHttpServletRequest()
            : null;
    const requestUri = servletRequest ? String(servletRequest.getRequestURI() || '') : '';
    const contextPath = servletRequest ? String(servletRequest.getContextPath() || '') : '';
    const activeScript =
        typeof service !== 'undefined' && service && service.scriptName ? String(service.scriptName) : 'NAVIAM.AUTOSCRIPT.LIBRARY';
    const method =
        typeof httpMethod !== 'undefined' && httpMethod
            ? String(httpMethod)
            : typeof request !== 'undefined' && request && typeof request.getHttpMethod === 'function'
              ? String(request.getHttpMethod() || 'GET')
              : 'GET';
    const body = typeof requestBody !== 'undefined' && requestBody !== null ? String(requestBody) : '';

    const req: HttpRequest = {
        method: method,
        path: routePath(requestUri, contextPath, activeScript),
        query: function (name: string): string | null {
            if (typeof request === 'undefined' || !request || typeof request.getQueryParam !== 'function') {
                return null;
            }
            const value = request.getQueryParam(name);
            return value === null || typeof value === 'undefined' ? null : String(value);
        },
        body: body
    };

    return dispatch(routes, req);
}
