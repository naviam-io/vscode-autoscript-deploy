/* eslint-disable no-redeclare */
/* eslint-disable indent */
/* eslint-disable no-undef */
// @ts-nocheck

var ScriptBinding = Java.type('com.ibm.tivoli.maximo.script.ScriptBinding');
var ScriptCache = Java.type('com.ibm.tivoli.maximo.script.ScriptCache');
var ScriptDriverFactory = Java.type('com.ibm.tivoli.maximo.script.ScriptDriverFactory');

var NoSuchMethodException = Java.type('java.lang.NoSuchMethodException');
var Runnable = Java.type('java.lang.Runnable');
var RuntimeException = Java.type('java.lang.RuntimeException');
var JavaString = Java.type('java.lang.String');
var StringBuilder = Java.type('java.lang.StringBuilder');
var System = Java.type('java.lang.System');
var Thread = Java.type('java.lang.Thread');

var MessageDigest = Java.type('java.security.MessageDigest');
var ZonedDateTime = Java.type('java.time.ZonedDateTime');
var DateTimeFormatter = Java.type('java.time.format.DateTimeFormatter');
var Calendar = Java.type('java.util.Calendar');
var HashMap = Java.type('java.util.HashMap');

var ScriptContext = Java.type('javax.script.ScriptContext');
var ScriptEngineManager = Java.type('javax.script.ScriptEngineManager');
var ScriptException = Java.type('javax.script.ScriptException');

var MboConstants = Java.type('psdi.mbo.MboConstants');
var SqlFormat = Java.type('psdi.mbo.SqlFormat');
var MXServer = Java.type('psdi.server.MXServer');
var MXApplicationException = Java.type('psdi.util.MXApplicationException');
var MXException = Java.type('psdi.util.MXException');
var MXLoggerFactory = Java.type('psdi.util.logging.MXLoggerFactory');

var logger = MXLoggerFactory.getLogger('maximo.naviam.devtools');
var HISTORY_SCRIPT = 'NAVIAM.AUTOSCRIPT.DEPLOY.HISTORY';

main();

function main() {
    if (typeof httpMethod !== 'undefined' && httpMethod) {
        handleHttp();
        return;
    }

    if (typeof config !== 'undefined' && config) {
        handleLegacyDeploy();
    }
}

function handleHttp() {
    try {
        checkPermissions('NAVIAM_UTILS', 'DEPLOYSCRIPT');

        if (typeof request !== 'undefined' && request) {
            var deployId = request.getQueryParam('deployId');
            if (httpMethod === 'GET' && deployId) {
                responseBody = JSON.stringify(getDeploymentResult(deployId));
                return;
            }
            if (httpMethod === 'PUT' && deployId && String(request.getQueryParam('cancel')) === 'true') {
                var bulletinBoardSet = MXServer.getMXServer().getMboSet('BULLETINBOARD', userInfo);
                try {
                    var bulletinBoard = bulletinBoardSet.getMboForUniqueId(deployId);
                    if (bulletinBoard) {
                        bulletinBoard.delete();
                        bulletinBoardSet.save();
                    }
                    responseBody = JSON.stringify({
                        deploying: false,
                        status: 'success'
                    });
                    return;
                } finally {
                    _close(bulletinBoardSet);
                }
            }
        }

        throw new ScriptError(
            'invalid_request',
            'NAVIAM.AUTOSCRIPT.LEGACY only serves background deployment status (GET ?deployId=...) and cancellation (PUT ?deployId=...&cancel=true).'
        );
    } catch (error) {
        responseBody = JSON.stringify(formatHttpError(error));
        if (typeof service !== 'undefined' && service && typeof service.log_error === 'function') {
            service.log_error(error);
        }
    }
}

function formatHttpError(error) {
    var response = { status: 'error' };
    if (error instanceof ScriptError) {
        response.reason = error.reason;
        response.message = error.message;
    } else if (error instanceof MXException) {
        response.reason = error.getErrorGroup() + '_' + error.getErrorKey();
        response.message = error.getMessage();
    } else if (error instanceof RuntimeException) {
        if (error.getCause() instanceof MXException) {
            response.reason = error.getCause().getErrorGroup() + '_' + error.getCause().getErrorKey();
            response.message = error.getCause().getMessage();
        } else {
            response.reason = 'runtime_exception';
            response.message = error.getMessage();
        }
    } else if (error instanceof Error) {
        response.message = error.message;
    } else {
        response.message = String(error);
    }
    return response;
}

function handleLegacyDeploy() {
    try {
        saveScriptHistory(config, scriptSource);
        applyLegacyConfiguration(config);

        var backgroundResult = runPostDeploy(config, scriptSource, typeof language !== 'undefined' ? language : 'javascript');
        if (backgroundResult && typeof legacyOutcome !== 'undefined' && legacyOutcome) {
            legacyOutcome.put('result', backgroundResult);
        }
    } catch (error) {
        if (error instanceof ScriptError && typeof legacyOutcome !== 'undefined' && legacyOutcome) {
            legacyOutcome.put('errorReason', error.reason);
            legacyOutcome.put('errorMessage', error.message);
            return;
        }
        throw error;
    }
}

function activeService() {
    if (typeof callerService !== 'undefined' && callerService) {
        return callerService;
    }
    return typeof service !== 'undefined' ? service : undefined;
}

function activeRequest() {
    if (typeof callerRequest !== 'undefined' && callerRequest) {
        return callerRequest;
    }
    return typeof request !== 'undefined' ? request : undefined;
}

function deployContext() {
    var ctx = new HashMap();
    var svc = activeService();
    var req = activeRequest();
    if (typeof svc !== 'undefined') {
        ctx.put('service', svc);
    }
    if (typeof req !== 'undefined') {
        ctx.put('request', req);
    }
    ctx.put('userInfo', userInfo);
    ctx.put('onDeploy', true);
    return ctx;
}

function runAutoScript(name, ctx) {
    ScriptDriverFactory.getInstance().getScriptDriver(name).runScript(name, ctx);
}

function deleteAutoScript(name, withUserInfo) {
    var autoScriptSet;
    try {
        autoScriptSet = MXServer.getMXServer().getMboSet('AUTOSCRIPT', withUserInfo);
        var sqlf = new SqlFormat('autoscript = :1');
        sqlf.setObject(1, 'AUTOSCRIPT', 'AUTOSCRIPT', name);
        autoScriptSet.setWhere(sqlf.format());
        var autoScript = autoScriptSet.moveFirst();
        if (autoScript) {
            autoScript.delete();
            autoScriptSet.save();
        }
    } finally {
        _close(autoScriptSet);
    }
}

function applyLegacyConfiguration(scriptConfig) {
    if (Array.isArray(scriptConfig.messages)) {
        scriptConfig.messages.forEach(function (message) {
            createOrUpdateMessage(message);
        });
    }

    if (Array.isArray(scriptConfig.maxvars)) {
        scriptConfig.maxvars.forEach(function (maxvar) {
            createOrUpdateMaxVar(maxvar);
        });
    }

    if (Array.isArray(scriptConfig.properties)) {
        scriptConfig.properties.forEach(function (property) {
            createOrUpdateProperty(property);
        });
    }
}

function resolveSynonymValue(domainId, value, mbo) {
    try {
        return toExternalSynonymValue(domainId, value, mbo);
    } catch (error) {
        var message = error && error.message ? String(error.message) : String(error);
        throw new ScriptError('invalid_synonym_value', message.replace(/^Error: /, ''));
    }
}

function createOrUpdateProperty(property) {
    if (typeof property.propName === 'undefined' || !property.propName) {
        throw new ScriptError('property_missing_propname', 'The property record is missing the required property "propName"');
    }

    var maxPropSet;
    try {
        maxPropSet = MXServer.getMXServer().getMboSet('MAXPROP', MXServer.getMXServer().getSystemUserInfo());
        var sqlf = new SqlFormat('propname = :1');
        sqlf.setObject(1, 'MAXPROP', 'PROPNAME', property.propName);
        maxPropSet.setWhere(sqlf.format());

        if (property.delete) {
            if (!maxPropSet.isEmpty()) {
                maxPropSet.moveFirst().delete();
            }
        } else {
            var maxProp;
            var isNewProperty = maxPropSet.isEmpty();

            if (isNewProperty) {
                maxProp = maxPropSet.add();
                maxProp.setValue('PROPNAME', property.propName);
            } else {
                maxProp = maxPropSet.moveFirst();
            }

            if (typeof property.secureLevel !== 'undefined') {
                maxProp.setValue('SECURELEVEL', resolveSynonymValue('PROPSECURELEVEL', property.secureLevel, maxProp));
            }

            if (typeof property.maxType !== 'undefined') {
                maxProp.setValue('MAXTYPE', property.maxType);
            }

            if (typeof property.description !== 'undefined' && property.description) {
                maxProp.setValue('DESCRIPTION', property.description);
            }

            if (typeof property.encrypted !== 'undefined') {
                maxProp.setValue('ENCRYPTED', property.encrypted);
            }

            if (typeof property.masked !== 'undefined') {
                maxProp.setValue('MASKED', property.masked);
            }

            if (typeof property.globalOnly !== 'undefined') {
                maxProp.setValue('GLOBALONLY', property.globalOnly);
            }

            if (typeof property.onlineChanges !== 'undefined') {
                maxProp.setValue('ONLINECHANGES', property.onlineChanges);
            }

            if (typeof property.liveRefresh !== 'undefined') {
                maxProp.setValue('LIVEREFRESH', property.liveRefresh);
            }

            if (typeof property.domainId !== 'undefined') {
                maxProp.setValue('DOMAINID', property.domainId);
            } else {
                maxProp.setValueNull('DOMAINID');
            }

            if (typeof property.nullsAllowed !== 'undefined') {
                maxProp.setValue('NULLSALLOWED', property.nullsAllowed);
            }

            var propertyValue = null;

            if (typeof property.propValue !== 'undefined' && property.propValue) {
                propertyValue = property.propValue;
            } else if (isNewProperty && typeof property.initialPropValue !== 'undefined' && property.initialPropValue) {
                propertyValue = property.initialPropValue;
            }

            if (propertyValue !== null) {
                maxProp.setValue('DISPPROPVALUE', propertyValue, MboConstants.NOACCESSCHECK);
            }
        }

        maxPropSet.save();

        MXServer.getMXServer().reloadMaximoCache('MAXPROP', property.propName, true);
    } finally {
        _close(maxPropSet);
    }
}

function createOrUpdateMaxVar(maxvar) {
    if (typeof maxvar.varName === 'undefined' || !maxvar.varName) {
        throw new ScriptError('message_missing_varname', 'The maxvar record is missing the required property "varName"');
    } else {
        maxvar.varName = maxvar.varName.toUpperCase();
    }

    if (typeof maxvar.varType === 'undefined' || !maxvar.varType) {
        throw new ScriptError('message_missing_vartype', 'The maxvar record is missing the required property "varType"');
    } else {
        maxvar.varType = maxvar.varType.toUpperCase();
    }

    var maxvarTypeSet;
    try {
        maxvarTypeSet = MXServer.getMXServer().getMboSet('MAXVARTYPE', MXServer.getMXServer().getSystemUserInfo());

        var sqlf = new SqlFormat('varname = :1');
        sqlf.setObject(1, 'MAXVARTYPE', 'VARNAME', maxvar.varName);

        maxvarTypeSet.setWhere(sqlf.format());
        var maxvarType;

        if (typeof maxvar.delete !== 'undefined' && maxvar.delete) {
            if (!maxvarTypeSet.isEmpty()) {
                maxvarType = maxvarTypeSet.moveFirst();
                maxvarType.getMboSet('MAXVARS').deleteAll();
                maxvarType.delete();
            }
        } else {
            if (maxvarTypeSet.isEmpty()) {
                maxvarType = maxvarTypeSet.add();
                maxvarType.setValue('VARNAME', maxvar.varName);
                maxvarType.setValue('VARTYPE', maxvar.varType);
                var id = maxvarType.getUniqueIDValue();
                maxvarTypeSet.save();
                maxvarTypeSet.reset();
                maxvarType = maxvarTypeSet.getMboForUniqueId(id);
            } else {
                maxvarType = maxvarTypeSet.moveFirst();
            }

            if (typeof maxvar.defaultValue !== 'undefined' && maxvar.defaultValue) {
                maxvarType.setValue('DEFAULTVALUE', maxvar.defaultValue);
            } else {
                maxvarType.setValueNull('DEFAULTVALUE');
            }

            if (typeof maxvar.description !== 'undefined' && maxvar.description) {
                maxvarType.setValue('DESCRIPTION', maxvar.description);
            } else {
                maxvarType.setValueNull('DESCRIPTION');
            }

            var maxvarsValueSet = maxvarType.getMboSet('MAXVARS');
            var maxvarsValue;
            if (maxvarsValueSet.isEmpty()) {
                maxvarsValue = maxvarsValueSet.add();
                maxvarsValue.setValue('VARNAME', maxvar.varName);
                maxvarsValue.setValue('VARTYPE', maxvar.varType);

                if (typeof maxvar.orgId !== 'undefined' && maxvar.orgId) {
                    maxvarsValue.setValue('ORGID', maxvar.orgId);
                }

                if (typeof maxvar.siteId !== 'undefined' && maxvar.siteId) {
                    maxvarsValue.setValue('SITEID', maxvar.siteId);
                }
            } else {
                maxvarsValue = maxvarsValueSet.moveFirst();
            }

            if (typeof maxvar.varValue !== 'undefined') {
                maxvarsValue.setValue('VARVALUE', maxvar.varValue);
            } else {
                maxvarsValue.setValueNull('VARVALUE');
            }
        }

        maxvarTypeSet.save();
    } finally {
        _close(maxvarTypeSet);
    }
}

function createOrUpdateMessage(message) {
    if (typeof message.msgGroup === 'undefined' || !message.msgGroup || typeof message.msgKey === 'undefined' || !message.msgKey) {
        throw new ScriptError(
            'message_missing_group_or_key',
            'The message: \n' + JSON.stringify(message, null, 4) + '\nis missing either a msgKey or msgGroupp value.'
        );
    }

    if (typeof message.value === 'undefined' || !message.value) {
        throw new ScriptError('message_missing_value', 'The message: ' + message.msgGroup + ':' + message.msgKey + '\nis missing a message value.');
    }

    if (typeof message.prefix === 'undefined' || !message.prefix) {
        message.prefix = 'BMXZZ';
    }

    if (typeof message.suffix === 'undefined' || !message.suffix) {
        message.suffix = 'E';
    }

    if (typeof message.displayMethod === 'undefined' || !message.displayMethod) {
        message.displayMethod = 'MSGBOX';
    }

    var maxMessagesSet;
    try {
        maxMessagesSet = MXServer.getMXServer().getMboSet('MAXMESSAGES', MXServer.getMXServer().getSystemUserInfo());

        var sqlf = new SqlFormat('msggroup = :1 and msgkey = :2');
        sqlf.setObject(1, 'MAXMESSAGES', 'MSGGROUP', message.msgGroup);
        sqlf.setObject(2, 'MAXMESSAGES', 'MSGKEY', message.msgKey);

        maxMessagesSet.setWhere(sqlf.format());
        var maxMessage;

        if (typeof message.delete !== 'undefined' && message.delete) {
            if (!maxMessagesSet.isEmpty()) {
                maxMessagesSet.moveFirst().delete();
            }
        } else {
            if (maxMessagesSet.isEmpty()) {
                maxMessage = maxMessagesSet.add();
                maxMessage.setValue('MSGGROUP', message.msgGroup);
                maxMessage.setValue('MSGKEY', message.msgKey);
                maxMessage.setValue('MSGIDPREFIX', message.prefix);
            } else {
                maxMessage = maxMessagesSet.moveFirst();
            }
            maxMessage.setValue('MSGIDSUFFIX', message.suffix);
            maxMessage.setValue('DISPLAYMETHOD', message.displayMethod);
            if (message.value) {
                maxMessage.setValue('VALUE', message.value);
            } else {
                maxMessage.setValueNull('VALUE', ' ');
            }
        }

        maxMessagesSet.save();
    } finally {
        _close(maxMessagesSet);
    }
}

function runPostDeploy(scriptConfig, source, lang) {
    if (scriptConfig.onDeploy) {
        runOnDeployFunction(scriptConfig, source, lang);
        return undefined;
    }

    if (scriptConfig.onDeployScript) {
        runOnDeployScript(scriptConfig);
        return undefined;
    }

    var sidecarName = String(scriptConfig.autoscript).toUpperCase() + '.DEPLOY';
    var companionScript = ScriptCache.getInstance().getScriptInfo(sidecarName);

    if (!companionScript) {
        return undefined;
    }

    return startBackgroundDeploy(scriptConfig, companionScript);
}

function runOnDeployFunction(scriptConfig, source, lang) {
    var engine = new ScriptEngineManager().getEngineByName(lang ? lang : 'javascript');
    var bindings = engine.createBindings();

    if (!bindings.put) {
        bindings = new ScriptBinding(deployContext());
    } else {
        var svc = activeService();
        var req = activeRequest();
        if (typeof svc !== 'undefined') {
            bindings.put('service', svc);
        }
        if (typeof req !== 'undefined') {
            bindings.put('request', req);
        }
        bindings.put('userInfo', userInfo);
        bindings.put('onDeploy', true);
    }

    engine.getContext().setBindings(bindings, ScriptContext.GLOBAL_SCOPE);
    engine.eval(source);

    try {
        engine.invokeFunction(scriptConfig.onDeploy);
    } catch (error) {
        if (error instanceof NoSuchMethodException) {
            throw new ScriptError('ondeploy_function_notfound', 'The onDeploy function "' + scriptConfig.onDeploy + '" was not found.');
        } else if (error instanceof ScriptException) {
            throw new ScriptError('error_ondeploy', 'Error calling onDeploy function "' + scriptConfig.onDeploy + '" :' + error.message);
        }
        throw error;
    }
}

function runOnDeployScript(scriptConfig) {
    var targetName = String(scriptConfig.onDeployScript).toUpperCase();
    var companionScript = ScriptCache.getInstance().getScriptInfo(targetName);

    if (!companionScript) {
        return;
    }

    runAutoScript(companionScript.getName(), deployContext());

    if (shouldDeleteDeployScript(scriptConfig)) {
        deleteAutoScript(companionScript.getName(), userInfo);
    }
}

function shouldDeleteDeployScript(scriptConfig) {
    if (typeof scriptConfig.deleteDeployScript === 'undefined' || scriptConfig.deleteDeployScript === null) {
        return true;
    }
    return Boolean(scriptConfig.deleteDeployScript);
}

function startBackgroundDeploy(scriptConfig, companionScript) {
    var deployId = createDeploymentTracker(scriptConfig);

    var updateProgress = function (progress) {
        var bulletinBoardSet;

        try {
            bulletinBoardSet = MXServer.getMXServer().getMboSet('BULLETINBOARD', MXServer.getMXServer().getSystemUserInfo());

            var bulletinBoard = bulletinBoardSet.getMboForUniqueId(deployId);

            if (!bulletinBoard) {
                throw Error('The script deployment bulletin board record with id ' + deployId + ' was not found. Cancelling deployment.');
            }

            var message = JSON.parse(bulletinBoard.getString('COMMLOG.MESSAGE'));
            message.progress.push({
                message: progress,
                timestamp: Java.type('psdi.util.MXFormat').dateTimeToString(MXServer.getMXServer().getDate())
            });

            bulletinBoard.setValue('COMMLOG.MESSAGE', JSON.stringify(message, null, 4));
            bulletinBoardSet.save();
        } catch (error) {
            System.out.println('Error updating progress: ' + error);
            throw error;
        } finally {
            _close(bulletinBoardSet);
        }
    };

    var ctx = deployContext();
    ctx.put('updateProgress', updateProgress);

    var backgroundUserInfo = userInfo;
    var ScriptDeployRunner = Java.extend(Runnable, {
        run: function () {
            var bulletinBoardSet = MXServer.getMXServer().getMboSet('BULLETINBOARD', backgroundUserInfo);

            try {
                runAutoScript(companionScript.getName(), ctx);

                var bulletinBoard = bulletinBoardSet.getMboForUniqueId(deployId);
                if (bulletinBoard) {
                    bulletinBoard.delete();
                    bulletinBoardSet.save();
                }
            } catch (error) {
                recordDeploymentFailure(bulletinBoardSet, deployId, error);
            } finally {
                _close(bulletinBoardSet);

                if (shouldDeleteDeployScript(scriptConfig)) {
                    deleteAutoScript(companionScript.getName(), MXServer.getMXServer().getSystemUserInfo());
                }
            }
        }
    });

    new Thread(new ScriptDeployRunner()).start();

    var result = getDeploymentResult(deployId);

    if (result.deploying) {
        result.deployid = deployId;
    }

    result.scriptName = scriptConfig.autoscript;
    return result;
}

function createDeploymentTracker(scriptConfig) {
    var bulletinBoardSet = MXServer.getMXServer().getMboSet('BULLETINBOARD', userInfo);

    try {
        var bulletinBoard = bulletinBoardSet.add();
        bulletinBoard.setValue('SUBJECT', 'Deploy script configuration ' + scriptConfig.autoscript);
        bulletinBoard.setValue('MESSAGE', 'Deployment progress is being tracked in the associated Communication Log.');

        var progress = {
            description: 'Deploying script configuration ' + scriptConfig.autoscript,
            progress: []
        };

        var svc = activeService();
        var adminEmail = svc && typeof svc.getProperty === 'function' ? svc.getProperty('mxe.adminEmail') : MXServer.getMXServer().getProperty('mxe.adminEmail');

        var commlog = bulletinBoard.getMboSet('COMMLOG').add();
        commlog.setValue('SENDFROM', adminEmail);
        commlog.setValue('MESSAGE', JSON.stringify(progress, null, 4));

        var calendar = Calendar.getInstance();
        calendar.setTime(bulletinBoard.getDate('POSTDATE'));
        calendar.add(Calendar.MINUTE, 30);
        bulletinBoard.setValue('EXPIREDATE', calendar.getTime());

        bulletinBoardSet.save();
        return bulletinBoard.getUniqueIDValue();
    } finally {
        _close(bulletinBoardSet);
    }
}

function recordDeploymentFailure(bulletinBoardSet, deployId, error) {
    var bulletinBoard = bulletinBoardSet.getMboForUniqueId(deployId);

    if (bulletinBoard) {
        var progress = JSON.parse(bulletinBoard.getString('COMMLOG.MESSAGE'));

        if (typeof error.getErrorGroup !== 'undefined' && error.getErrorGroup() == 'script' && error.getErrorKey() == 'errorrunningscript') {
            progress.error =
                Java.type('psdi.util.MXExceptionMediator').getMessage(error.getDetail(), MXServer.getMXServer().getBaseLang()) +
                ' of script ' +
                error.getParameters()[0];
        } else {
            if (typeof error.printStackTrace === 'function') {
                error.printStackTrace();
            }
            progress.error = error.getMessage();
        }

        bulletinBoard.setValue('STATUS', 'REJECTED');
        bulletinBoard.setValue('COMMLOG.MESSAGE', JSON.stringify(progress, null, 4));
        bulletinBoardSet.save();
    }

    System.out.println(error);
    var svc = activeService();
    if (svc && typeof svc.log_error === 'function') {
        svc.log_error('Script Deployment Error', error);
    }
}

function getDeploymentResult(deployId) {
    var bulletinBoardSet;
    try {
        bulletinBoardSet = MXServer.getMXServer().getMboSet('BULLETINBOARD', userInfo);
        var entry = bulletinBoardSet.getMboForUniqueId(deployId);

        if (entry) {
            var message = JSON.parse(entry.getString('COMMLOG.MESSAGE'));
            if (entry.getString('STATUS') == 'REJECTED') {
                message.status = 'error';
                message.deploying = false;
                return message;
            }
            message.deploying = true;
            message.status = 'success';
            return message;
        }
        return { deploying: false };
    } finally {
        _close(bulletinBoardSet);
    }
}

function saveScriptHistory(scriptConfig, source) {
    try {
        initHistoryScript();
        var userName = userInfo && typeof userInfo.getUserName === 'function' ? userInfo.getUserName() : '';
        createOrUpdateHistoryEntry(String(scriptConfig.autoscript).toUpperCase(), source, userName);
    } catch (error) {
        logger.error('Error saving script configuration history: ' + error);
    }
}

function initHistoryScript() {
    var autoScriptSet;
    try {
        autoScriptSet = MXServer.getMXServer().getMboSet('AUTOSCRIPT', MXServer.getMXServer().getSystemUserInfo());
        var sqlf = new SqlFormat('autoscript = :1');
        sqlf.setObject(1, 'AUTOSCRIPT', 'AUTOSCRIPT', HISTORY_SCRIPT);
        autoScriptSet.setWhere(sqlf.format());

        if (autoScriptSet.isEmpty()) {
            var autoscript = autoScriptSet.add();
            autoscript.setValue('AUTOSCRIPT', HISTORY_SCRIPT);
            autoscript.setValue('DESCRIPTION', 'Automation Script Deploy History');
            autoscript.setValue('SCRIPTLANGUAGE', 'javascript');
            autoscript.setValue('SOURCE', 'config={};');
            autoScriptSet.save();
        }
    } finally {
        _close(autoScriptSet);
    }
}

function loadHistoryConfig() {
    var scriptInfo = ScriptCache.getInstance().getScriptInfo(HISTORY_SCRIPT);
    if (typeof scriptInfo === 'undefined' || !scriptInfo) {
        throw new MXApplicationException('script', 'nosuchscript', Java.to([HISTORY_SCRIPT], 'java.lang.String[]'));
    }
    var context = new HashMap();
    ScriptDriverFactory.getInstance().getScriptDriver(HISTORY_SCRIPT).runScript(HISTORY_SCRIPT, context);
    return context.get('config') || context.config || {};
}

function saveHistoryConfig(historyConfig) {
    var autoScriptSet;
    try {
        autoScriptSet = MXServer.getMXServer().getMboSet('AUTOSCRIPT', MXServer.getMXServer().getSystemUserInfo());
        var sqlf = new SqlFormat('autoscript = :1');
        sqlf.setObject(1, 'AUTOSCRIPT', 'AUTOSCRIPT', HISTORY_SCRIPT);
        autoScriptSet.setWhere(sqlf.format());

        if (autoScriptSet.isEmpty()) {
            throw new ConfigError('missing_config', 'The configuration automation script ' + HISTORY_SCRIPT + ' does not exist.');
        }

        var autoscript = autoScriptSet.getMbo(0);
        var orderedConfig = Object.keys(historyConfig)
            .sort()
            .reduce(function (obj, key) {
                obj[key] = historyConfig[key];
                return obj;
            }, {});

        autoscript.setValue('SOURCE', 'config=' + JSON.stringify(orderedConfig, null, 4) + ';');
        autoScriptSet.save();
    } finally {
        _close(autoScriptSet);
    }
}

function createOrUpdateHistoryEntry(name, source, userName) {
    var serverConfig = loadHistoryConfig();
    var existing = serverConfig[name];
    var isCreate = typeof existing === 'undefined';
    var preSignature = isCreate ? null : calculateHistorySignature(existing);

    var entry = isCreate ? {} : JSON.parse(JSON.stringify(existing));
    entry.deployed = System.currentTimeMillis();
    entry.deployedBy = userName;
    entry.deployedAsDate = DateTimeFormatter.ISO_OFFSET_DATE_TIME.format(ZonedDateTime.now());
    entry.hash = sha256Hex(source);

    delete serverConfig[name];
    serverConfig[name] = entry;

    try {
        saveHistoryConfig(serverConfig);
    } catch (error) {
        if (error instanceof MXException && error.getErrorGroup() == 'system' && error.getErrorKey() == 'rowupdateexception') {
            if (isCreate) {
                createOrUpdateHistoryEntry(name, source, userName);
                return;
            }
            var refreshed = loadHistoryConfig()[name];
            if (typeof refreshed === 'undefined') {
                throw new ConfigError('missing_config', 'The key name ' + name + ' does not exist in the configuration.');
            }
            if (calculateHistorySignature(refreshed) === preSignature) {
                createOrUpdateHistoryEntry(name, source, userName);
                return;
            }
        }
        throw error;
    }
}

function calculateHistorySignature(entry) {
    var copy = JSON.parse(JSON.stringify(entry));
    delete copy.signature;
    return sha256Hex(JSON.stringify(copy, null, 4));
}

function sha256Hex(value) {
    var digest = MessageDigest.getInstance('SHA-256').digest(new JavaString(String(value)).getBytes('utf8'));
    var sb = new StringBuilder();
    for (var j = 0; j < digest.length; j++) {
        sb.append(JavaString.format('%02x', digest[j]));
    }
    return sb.toString();
}

function checkPermissions(app, optionName) {
    if (!userInfo) {
        throw new ScriptError('no_user_info', 'The userInfo global variable has not been set, therefore the user permissions cannot be verified.');
    }

    if (!MXServer.getMXServer().lookup('SECURITY').getProfile(userInfo).hasAppOption(app, optionName) && !isInAdminGroup()) {
        throw new ScriptError(
            'no_permission',
            'The user ' + userInfo.getUserName() + ' does not have access to the ' + optionName + ' option in the ' + app + ' object structure.'
        );
    }
}

function isInAdminGroup() {
    var user = userInfo.getUserName();
    var groupUserSet;

    try {
        groupUserSet = MXServer.getMXServer().getMboSet('GROUPUSER', MXServer.getMXServer().getSystemUserInfo());
        var adminGroup = MXServer.getMXServer().lookup('MAXVARS').getString('ADMINGROUP', null);

        var sqlFormat = new SqlFormat('userid = :1 and groupname = :2');
        sqlFormat.setObject(1, 'GROUPUSER', 'USERID', user);
        sqlFormat.setObject(2, 'GROUPUSER', 'GROUPNAME', adminGroup);
        groupUserSet.setWhere(sqlFormat.format());

        return !groupUserSet.isEmpty();
    } finally {
        _close(groupUserSet);
    }
}

function _close(set) {
    if (set) {
        try {
            set.cleanup();
            set.close();
        } catch (_ignored) {
            // ignored
        }
    }
}

function ScriptError(reason, message) {
    Error.call(this, message);
    this.reason = reason;
    this.message = message;
}
ScriptError.prototype = Object.create(Error.prototype);
ScriptError.prototype.constructor = ScriptError;

function ConfigError(reason, message) {
    Error.call(this, message);
    this.reason = reason;
    this.message = message;
}
ConfigError.prototype = Object.create(Error.prototype);
ConfigError.prototype.constructor = ConfigError;

// eslint-disable-next-line no-unused-vars
var scriptConfig = {
    autoscript: 'NAVIAM.AUTOSCRIPT.LEGACY',
    description: 'Naviam Automation Script Legacy Compatibility Runtime',
    version: '1.0.0',
    active: true,
    logLevel: 'ERROR'
};
