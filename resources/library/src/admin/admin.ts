import { close, currentUserInfo } from '../core/util';
import { checkPermission } from '../http/permissions';
import { HttpRequest, parseJsonBody, Route, ScriptError } from '../http/router';

function getAdminModeSigOptionSet(): any {
    const MXServer = Java.type('psdi.server.MXServer');
    const mxServer = MXServer.getMXServer();
    const sigOptionSet = mxServer.getMboSet('SIGOPTION', mxServer.getSystemUserInfo());
    sigOptionSet.setWhere("app = 'CONFIGUR' and optionname in ('ADMINMODE', 'CONFIGURE')");
    return sigOptionSet;
}

export function isDbConfigRequired(): boolean {
    const MXServer = Java.type('psdi.server.MXServer');
    const ConfigureServiceRemote = Java.type('psdi.app.configure.ConfigureServiceRemote');
    const configureService = MXServer.getMXServer().lookup('CONFIGURE');
    return configureService.getConfigLevel(currentUserInfo()) !== ConfigureServiceRemote.CONFIGDB_NONE;
}

export function dbConfigRequiresAdminMode(): boolean {
    const MXServer = Java.type('psdi.server.MXServer');
    const ConfigureServiceRemote = Java.type('psdi.app.configure.ConfigureServiceRemote');
    const configureService = MXServer.getMXServer().lookup('CONFIGURE');
    return configureService.getConfigLevel(currentUserInfo()) === ConfigureServiceRemote.CONFIGDB_STRUCT;
}

function configDbLevel(): number {
    const MXServer = Java.type('psdi.server.MXServer');
    const configureService = MXServer.getMXServer().lookup('CONFIGURE');
    return configureService.getConfigLevel(currentUserInfo());
}

export function isAdminModeOn(): boolean {
    const MXServer = Java.type('psdi.server.MXServer');
    return Boolean(MXServer.getMXServer().isAdminModeOn(true));
}

export function setAdminMode(enabled: boolean): void {
    const MXServer = Java.type('psdi.server.MXServer');
    const AdminModeManager = Java.type('psdi.security.AdminModeManager');
    const mxServer = MXServer.getMXServer();

    if (enabled) {
        if (mxServer.isAdminModeOff(true)) {
            mxServer.reloadAdminModeByThread(AdminModeManager.ADMIN_ON, null);
        }
    } else if (mxServer.isAdminModeOn(true)) {
        mxServer.reloadAdminModeByThread(AdminModeManager.ADMIN_OFF, null);
    }
}

export function getEsigStatus(): Record<string, boolean> {
    const esig: Record<string, boolean> = {};
    let sigOptionSet: any = null;
    try {
        sigOptionSet = getAdminModeSigOptionSet();
        let sigOption = sigOptionSet.moveFirst();
        while (sigOption !== null) {
            esig[String(sigOption.getString('OPTIONNAME'))] = Boolean(sigOption.getBoolean('ESIGENABLED'));
            sigOption = sigOptionSet.moveNext();
        }
    } finally {
        close(sigOptionSet);
    }
    return esig;
}

export function setEsigStatus(values: Record<string, boolean | number>): void {
    if (!values) {
        return;
    }

    const MXServer = Java.type('psdi.server.MXServer');
    let sigOptionSet: any = null;
    try {
        sigOptionSet = getAdminModeSigOptionSet();
        let changed = false;
        let sigOption = sigOptionSet.moveFirst();
        while (sigOption !== null) {
            const optionName = String(sigOption.getString('OPTIONNAME'));
            if (typeof values[optionName] !== 'undefined' && values[optionName] !== null) {
                const enabled = Boolean(values[optionName]);
                if (Boolean(sigOption.getBoolean('ESIGENABLED')) !== enabled) {
                    sigOption.setValue('ESIGENABLED', enabled);
                    changed = true;
                }
            }
            sigOption = sigOptionSet.moveNext();
        }

        if (changed) {
            sigOptionSet.save();
            MXServer.getMXServer().reloadMaximoCache('SIGNATURE', true);
        }
    } finally {
        close(sigOptionSet);
    }
}

export function isConfiguring(): boolean {
    const MXServer = Java.type('psdi.server.MXServer');
    const mxServer = MXServer.getMXServer();
    const maxVarsService = mxServer.lookup('MAXVARS');
    const configureService = mxServer.lookup('CONFIGURE');
    return Boolean(maxVarsService.getBoolean('CONFIGURING', null) || configureService.configIsRunning());
}

export function getConfigMessages(): string {
    const MXServer = Java.type('psdi.server.MXServer');
    const mxServer = MXServer.getMXServer();
    const configureService = mxServer.lookup('CONFIGURE');
    let listenerSet: any = null;
    try {
        listenerSet = mxServer.getMboSet('PROCESSMONITOR', currentUserInfo());
        const listener = listenerSet.add();
        configureService.listenToConfigDB(listener, true);
        return String(listener.getString('STATUS') || '');
    } finally {
        close(listenerSet);
    }
}

export function applyDbConfig(): void {
    const MXServer = Java.type('psdi.server.MXServer');
    const mxServer = MXServer.getMXServer();
    const configureService = mxServer.lookup('CONFIGURE');
    let monitorSet: any = null;
    try {
        monitorSet = mxServer.getMboSet('PROCESSMONITOR', currentUserInfo());
        const monitor = monitorSet.add();
        configureService.runConfigDB(monitor);
    } finally {
        close(monitorSet);
    }
}

export function adminStatus(): {
    adminModeOn: boolean;
    configuring: boolean;
    configDBRequired: boolean;
    configDBRequiresAdminMode: boolean;
    configDBLevel: number;
    esig: Record<string, boolean>;
} {
    const ConfigureServiceRemote = Java.type('psdi.app.configure.ConfigureServiceRemote');
    const level = configDbLevel();
    return {
        adminModeOn: isAdminModeOn(),
        configuring: isConfiguring(),
        configDBRequired: level !== ConfigureServiceRemote.CONFIGDB_NONE,
        configDBRequiresAdminMode: level === ConfigureServiceRemote.CONFIGDB_STRUCT,
        configDBLevel: level,
        esig: getEsigStatus()
    };
}

export const adminRoutes: Route[] = [
    {
        method: 'GET',
        path: '/admin',
        handle: function () {
            return adminStatus();
        }
    },
    {
        method: 'GET',
        path: '/admin/dbconfig/messages',
        handle: function () {
            return { messages: getConfigMessages() };
        }
    },
    {
        method: 'POST',
        path: '/admin/mode',
        handle: function (req: HttpRequest) {
            checkPermission('CONFIGUR', 'ADMINMODE', { allowAdminGroup: false });
            const body = parseJsonBody(req);
            if (typeof body.enabled !== 'boolean') {
                throw new ScriptError('invalid_request', 'Request body must specify boolean "enabled".');
            }
            setAdminMode(body.enabled);
            return {};
        }
    },
    {
        method: 'POST',
        path: '/admin/dbconfig/apply',
        handle: function () {
            checkPermission('CONFIGUR', 'CONFIGURE', { allowAdminGroup: false });
            applyDbConfig();
            return {};
        }
    },
    {
        method: 'POST',
        path: '/admin/esig',
        handle: function (req: HttpRequest) {
            checkPermission('CONFIGUR', 'ADMINMODE', { allowAdminGroup: false });
            setEsigStatus(parseJsonBody(req));
            return {};
        }
    }
];
