import { close } from '../core/util';
import { ScriptError } from './router';

function isInAdminGroup(caller: psdi.security.UserInfo): boolean {
    const MXServer = Java.type('psdi.server.MXServer');
    const SqlFormat = Java.type('psdi.mbo.SqlFormat');
    const mxServer = MXServer.getMXServer();
    const userName = String(caller.getUserName());
    let groupUserSet: any = null;

    try {
        groupUserSet = mxServer.getMboSet('GROUPUSER', mxServer.getSystemUserInfo());
        const adminGroup = mxServer.lookup('MAXVARS').getString('ADMINGROUP', null);
        const sqlFormat = new SqlFormat('userid = :1 and groupname = :2');
        sqlFormat.setObject(1, 'GROUPUSER', 'USERID', userName);
        sqlFormat.setObject(2, 'GROUPUSER', 'GROUPNAME', adminGroup);
        groupUserSet.setWhere(sqlFormat.format());
        return !groupUserSet.isEmpty();
    } finally {
        close(groupUserSet);
    }
}

export interface CheckPermissionOptions {
    allowAdminGroup?: boolean;
    userInfo?: psdi.security.UserInfo;
}

export function checkPermission(app: string, option: string, opts?: psdi.security.UserInfo | CheckPermissionOptions): void {
    const isOptionsObject = Boolean(opts && typeof (opts as psdi.security.UserInfo).getUserName !== 'function');
    const explicitUser = isOptionsObject ? (opts as CheckPermissionOptions).userInfo : (opts as psdi.security.UserInfo | undefined);
    const allowAdminGroup = isOptionsObject && typeof (opts as CheckPermissionOptions).allowAdminGroup === 'boolean'
        ? Boolean((opts as CheckPermissionOptions).allowAdminGroup)
        : true;
    const caller = explicitUser || (typeof userInfo !== 'undefined' ? userInfo : null);
    if (!caller) {
        throw new ScriptError(
            'no_user_info',
            'The userInfo global variable has not been set, therefore the user permissions cannot be verified.'
        );
    }

    const MXServer = Java.type('psdi.server.MXServer');
    const profile = MXServer.getMXServer().lookup('SECURITY').getProfile(caller);
    if (!profile.hasAppOption(app, option) && (!allowAdminGroup || !isInAdminGroup(caller))) {
        throw new ScriptError(
            'no_permission',
            'The user ' + String(caller.getUserName()) + ' does not have access to the ' + option + ' option in the ' + app + ' application.'
        );
    }
}
