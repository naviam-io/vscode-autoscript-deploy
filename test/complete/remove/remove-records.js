/* global Java */
/* eslint-disable no-unused-vars */
/*
 * Removes what the complete manifest test created that the deployment formats cannot delete: the
 * inspection form and the object application authorization the object structure added. Every deletion is idempotent, so the
 * removal manifest can be run again after a partial deployment or a partial removal.
 *
 * Runs once through the "deployScript" manifest kind and is removed again afterwards.
 */
var MXServer = Java.type('psdi.server.MXServer');
var SqlFormat = Java.type('psdi.mbo.SqlFormat');
var MboConstants = Java.type('psdi.mbo.MboConstants');

main();

function main() {
    deleteWhere('INSPECTIONFORM', 'name', 'TEST Complete Inspection');

    // OBJECTAPPAUTH records are shared, so deleting the object structure deliberately leaves them.
    deleteWhere('OBJECTAPPAUTH', 'context', '/testcomplete');
}

function deleteWhere(objectName, attribute, value) {
    var set = MXServer.getMXServer().getMboSet(objectName, MXServer.getMXServer().getSystemUserInfo());
    try {
        var sqlf = new SqlFormat(attribute + ' = :1');
        sqlf.setObject(1, objectName, attribute.toUpperCase(), value);
        set.setWhere(sqlf.format());

        if (!set.isEmpty()) {
            if (objectName === 'INSPECTIONFORM') {
                set.deleteAll(MboConstants.NOACCESSCHECK);
            } else {
                set.deleteAll();
            }
            set.save();
        }
    } finally {
        set.close();
    }
}

var scriptConfig = {
    autoscript: 'TEST.COMPLETE.REMOVE',
    description: 'Complete manifest test: remove the records the deployment formats cannot delete',
    version: '1.0.0',
    active: true,
    logLevel: 'ERROR'
};
