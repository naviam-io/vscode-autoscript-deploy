import { toExternalSynonymValue } from '../core/util';
import { HttpRequest, isCreateOnly, Route, ScriptError } from '../http/router';
import { applyLaunchPoints, setValueIfAvailable } from './launch-points';
import {
    extractScriptConfig,
    isPythonLanguage,
    LaunchPointVarConfig,
    ScriptConfig,
    ScriptLaunchPointConfig,
    ScriptVariableConfig,
    validateScriptConfig
} from './script-config';

export interface DeployScriptOptions {
    isPython?: boolean | string;
    createOnly?: boolean;
    compatibilityMode?: boolean;
    userInfo?: psdi.security.UserInfo;
}

export interface RunDeployScriptOptions {
    isPython?: boolean | string;
    scriptName?: string;
    bindings?: Record<string, unknown>;
    compatibilityMode?: boolean;
    userInfo?: psdi.security.UserInfo;
}

export interface DeployScriptResult {
    scriptName: string;
    outcome?: string;
    warnings?: string[];
    deleted?: boolean;
    deploying?: boolean;
    deployid?: number;
    description?: string;
    progress?: unknown[];
    [key: string]: unknown;
}

export interface RunDeployScriptResult {
    scriptName: string;
    executed: boolean;
}

const LEGACY_SCRIPT = 'NAVIAM.AUTOSCRIPT.LEGACY';
const LEGACY_KEYS = ['onDeploy', 'onDeployScript', 'deleteDeployScript', 'messages', 'maxvars', 'properties'];

export function legacyFeatures(config: ScriptConfig): string[] {
    const found: string[] = [];
    for (let i = 0; i < LEGACY_KEYS.length; i++) {
        const key = LEGACY_KEYS[i];
        if (typeof config[key] !== 'undefined' && config[key] !== null) {
            found.push(key);
        }
    }
    const vars = config.autoScriptVars || [];
    for (let i = 0; i < vars.length; i++) {
        if (vars[i].varname) {
            found.push('autoScriptVars.varname');
            break;
        }
    }
    return found;
}

function withAutoScriptSet<T>(scriptName: string, effectiveUserInfo: any, fn: (autoScriptSet: any) => T): T {
    const MXServer = Java.type('psdi.server.MXServer');
    const SqlFormat = Java.type('psdi.mbo.SqlFormat');
    const autoScriptSet = MXServer.getMXServer().getMboSet('AUTOSCRIPT', effectiveUserInfo);
    try {
        const sqlf = new SqlFormat('autoscript = :1');
        sqlf.setObject(1, 'AUTOSCRIPT', 'AUTOSCRIPT', scriptName);
        autoScriptSet.setWhere(sqlf.format());
        return fn(autoScriptSet);
    } finally {
        try {
            autoScriptSet.cleanup();
        } catch (_ignored) {}
        try {
            autoScriptSet.close();
        } catch (_ignored) {}
    }
}

export function deleteAutoScript(scriptName: string, effectiveUserInfo?: any): boolean {
    return withAutoScriptSet(scriptName, effectiveUserInfo || userInfo, function (autoScriptSet: any): boolean {
        if (autoScriptSet.isEmpty()) {
            return false;
        }
        autoScriptSet.getMbo(0).delete();
        autoScriptSet.save();
        return true;
    });
}

export function getServerScriptSource(
    scriptSource: string,
    isPython?: boolean | string,
    customUserInfo?: psdi.security.UserInfo
): string {
    const scriptConfig = extractScriptConfig(scriptSource, isPython);
    validateScriptConfig(scriptConfig);
    return withAutoScriptSet(scriptConfig.autoscript, customUserInfo || userInfo, function (autoScriptSet: any): string {
        return autoScriptSet.isEmpty() ? '' : String(autoScriptSet.getMbo(0).getString('SOURCE'));
    });
}

export function extractScript(scriptName: string): { script: string; scriptLanguage: string } {
    return withAutoScriptSet(scriptName, userInfo, function (autoScriptSet: any) {
        if (autoScriptSet.isEmpty()) {
            throw new ScriptError('script_not_found', 'The automation script ' + scriptName + ' was not found.');
        }
        const autoScript = autoScriptSet.getMbo(0);
        const scriptLanguage = String(autoScript.getString('SCRIPTLANGUAGE'));
        if (scriptLanguage === 'MBR') {
            throw new ScriptError('mbr_not_supported', 'MBR language support is not available.');
        }
        const isPython = isPythonLanguage(scriptLanguage);
        const source = removeScriptConfigFromSource(String(autoScript.getString('SOURCE')), isPython);
        const config = JSON.stringify(extractScriptConfiguration(autoScript), null, 4);
        return {
            script: isPython ? source + '\n\nscriptConfig="""' + config + '"""' : source + '\n\nvar scriptConfig=' + config + ';',
            scriptLanguage: scriptLanguage
        };
    });
}

function removeScriptConfigFromSource(source: string, isPython: boolean): string {
    let braces = 0;
    let inBrace = false;
    let inQuote = false;
    let quoteChar = '';
    let ignoreNext = false;
    let startIndex = -1;
    let endIndex = -1;
    let lineComment = false;
    let blockComment = false;
    let word = '';
    let inScriptConfig = false;
    let lineStart = 0;

    if (isPython) {
        let tripleQuoteCount = 0;
        for (let i = 0; i < source.length; i++) {
            const c = source.charAt(i);
            if (c === ' ' || c === '\t' || c === '\n') {
                if (c === '\n') {
                    lineStart = i;
                }
                word = '';
            } else {
                word += c;
            }
            if (!inScriptConfig) {
                if (word === '#') {
                    lineComment = true;
                }
                if (!lineComment) {
                    if (word === 'scriptConfig') {
                        inScriptConfig = true;
                        startIndex = lineStart;
                    }
                } else if (c === '\n') {
                    lineComment = false;
                }
            } else if (word.indexOf('"""') > -1) {
                tripleQuoteCount++;
                word = '';
            }
            if (tripleQuoteCount === 2) {
                endIndex = i + 1;
                break;
            }
        }
    } else {
        for (let i = 0; i < source.length; i++) {
            const c = source.charAt(i);
            if (c === ' ' || c === '\t' || c === '\n') {
                if (c === '\n') {
                    lineStart = i;
                }
                word = '';
            } else {
                word += c;
            }
            if (!inScriptConfig) {
                if (word === '//') {
                    lineComment = true;
                }
                if (word === '/*') {
                    blockComment = true;
                }
                if (!lineComment && !blockComment) {
                    if (word === 'scriptConfig') {
                        inScriptConfig = true;
                        startIndex = lineStart;
                    }
                } else {
                    if (lineComment && c === '\n') {
                        lineComment = false;
                    }
                    if (blockComment && word === '*/') {
                        blockComment = false;
                    }
                }
            } else if (!inBrace) {
                if (c === '{') {
                    inBrace = true;
                    braces = 1;
                }
            } else if (braces === 0) {
                if (c === ';' || (c !== '\n' && c !== ' ')) {
                    endIndex = i + 1;
                    break;
                }
            } else if (!inQuote) {
                if (c === '{') {
                    braces++;
                } else if (c === '}') {
                    braces--;
                } else if (c === '"' || c === "'") {
                    inQuote = true;
                    quoteChar = c;
                }
            } else if (c === '\\') {
                ignoreNext = true;
            } else if (!ignoreNext && c === quoteChar) {
                inQuote = false;
            } else {
                ignoreNext = false;
            }
        }
    }

    if (endIndex <= 0) {
        return source;
    }
    return startIndex > 0 ? source.substring(0, startIndex) + source.substring(endIndex) : source.substring(endIndex);
}

const OBJECT_EVENTS = ['initializeValue', 'validateApplication', 'allowObjectCreation', 'allowObjectDeletion'];
const SAVE_CONTEXTS = ['beforeSave', 'afterSave', 'afterCommit'];
const ATTRIBUTE_EVENTS = ['initializeValue', 'initializeAccessRestriction', 'validate', 'retrieveList', 'runAction'];

function forEachMbo(mboSet: any, fn: (mbo: any) => void): void {
    if (mboSet.isEmpty()) {
        return;
    }
    for (let mbo = mboSet.moveFirst(); mbo; mbo = mboSet.moveNext()) {
        fn(mbo);
    }
}

function setIfNotNull(target: any, key: string, mbo: any, attribute: string, isBoolean?: boolean): void {
    if (!mbo.isNull(attribute)) {
        target[key] = isBoolean ? mbo.getBoolean(attribute) : String(mbo.getString(attribute));
    }
}

function extractScriptConfiguration(autoScript: any): ScriptConfig {
    const scriptConfig: ScriptConfig = {
        autoscript: String(autoScript.getString('AUTOSCRIPT')),
        description: String(autoScript.getString('DESCRIPTION')),
        version: String(autoScript.getString('VERSION')),
        active: autoScript.getBoolean('ACTIVE'),
        logLevel: String(autoScript.getString('LOGLEVEL')),
        allowInvokingScriptFunctions: autoScript.getBoolean('INTERFACE')
    };

    const scriptVars: ScriptVariableConfig[] = [];
    forEachMbo(autoScript.getMboSet('AUTOSCRIPTVARS'), function (autoScriptVar: any) {
        const scriptVar: ScriptVariableConfig = { varName: String(autoScriptVar.getString('VARNAME')) };
        setIfNotNull(scriptVar, 'description', autoScriptVar, 'DESCRIPTION');
        setIfNotNull(scriptVar, 'varBindingType', autoScriptVar, 'VARBINDINGTYPE');
        setIfNotNull(scriptVar, 'varType', autoScriptVar, 'VARTYPE');
        setIfNotNull(scriptVar, 'allowOverride', autoScriptVar, 'ALLOWOVERRIDE', true);
        setIfNotNull(scriptVar, 'noValidation', autoScriptVar, 'NOVALIDATION', true);
        setIfNotNull(scriptVar, 'noAccessCheck', autoScriptVar, 'NOACCESSCHECK', true);
        setIfNotNull(scriptVar, 'noAction', autoScriptVar, 'NOACTION', true);
        setIfNotNull(scriptVar, 'literalDataType', autoScriptVar, 'LITERALDATATYPE');
        setIfNotNull(scriptVar, 'varBindingValue', autoScriptVar, 'VARBINDINGVALUE');
        scriptVars.push(scriptVar);
    });
    if (scriptVars.length > 0) {
        scriptConfig.autoScriptVars = scriptVars;
    }

    const launchPoints: ScriptLaunchPointConfig[] = [];
    forEachMbo(autoScript.getMboSet('SCRIPTLAUNCHPOINT'), function (lp: any) {
        const launchPoint: ScriptLaunchPointConfig = {
            launchPointName: String(lp.getString('LAUNCHPOINTNAME')),
            launchPointType: String(lp.getString('LAUNCHPOINTTYPE')),
            active: lp.getBoolean('ACTIVE')
        };
        setIfNotNull(launchPoint, 'description', lp, 'DESCRIPTION');

        const type = String(launchPoint.launchPointType).toUpperCase();
        if (type === 'OBJECT') {
            launchPoint.objectName = String(lp.getString('OBJECTNAME'));
            setIfNotNull(launchPoint, 'condition', lp, 'CONDITION');
            const eventType = lp.getInt('EVENTTYPE');
            if (eventType === 4) {
                launchPoint.save = true;
                launchPoint.add = lp.getBoolean('ADD');
                launchPoint.update = lp.getBoolean('UPDATE');
                launchPoint.delete = lp.getBoolean('DELETE');
                if (!lp.isNull('EVCONTEXT') && SAVE_CONTEXTS[lp.getInt('EVCONTEXT')]) {
                    launchPoint[SAVE_CONTEXTS[lp.getInt('EVCONTEXT')]] = true;
                }
            } else if (OBJECT_EVENTS[eventType]) {
                launchPoint[OBJECT_EVENTS[eventType]] = true;
            }
        } else if (type === 'ATTRIBUTE') {
            launchPoint.objectName = String(lp.getString('OBJECTNAME'));
            launchPoint.attributeName = String(lp.getString('ATTRIBUTENAME'));
            if (ATTRIBUTE_EVENTS[lp.getInt('ATTRIBUTEEVENT')]) {
                launchPoint[ATTRIBUTE_EVENTS[lp.getInt('ATTRIBUTEEVENT')]] = true;
            }
        } else if (type === 'ACTION') {
            launchPoint.actionName = String(lp.getString(lp.isNull('ACTIONNAME') ? 'LAUNCHPOINTNAME' : 'ACTIONNAME'));
            setIfNotNull(launchPoint, 'objectName', lp, 'OBJECTNAME');
        } else if (type === 'CUSTOMCONDITION') {
            setIfNotNull(launchPoint, 'objectName', lp, 'OBJECTNAME');
        }

        const pointVars: LaunchPointVarConfig[] = [];
        forEachMbo(lp.getMboSet('LAUNCHPOINTVARS'), function (launchPointVar: any) {
            const pointVar: LaunchPointVarConfig = {};
            setIfNotNull(pointVar, 'varName', launchPointVar, 'VARNAME');
            setIfNotNull(pointVar, 'varBindingValue', launchPointVar, 'VARBINDINGVALUE');
            pointVars.push(pointVar);
        });
        if (pointVars.length > 0) {
            launchPoint.launchPointVars = pointVars;
        }
        launchPoints.push(launchPoint);
    });
    if (launchPoints.length > 0) {
        scriptConfig.scriptLaunchPoints = launchPoints;
    }

    return scriptConfig;
}

export function deployScript(scriptSource: string, opts?: DeployScriptOptions): DeployScriptResult {
    const scriptConfig = extractScriptConfig(scriptSource, opts && opts.isPython);
    validateScriptConfig(scriptConfig);
    const language = isPythonLanguage(opts && opts.isPython) ? 'python' : 'javascript';
    return deployParsedScript(scriptConfig, scriptSource, language, opts);
}

export function deployParsedScript(
    scriptConfig: ScriptConfig,
    scriptSource: string,
    language?: string,
    opts?: DeployScriptOptions
): DeployScriptResult {
    const createOnly = Boolean(opts && opts.createOnly);
    const compatibilityMode = Boolean(opts && opts.compatibilityMode);
    const effectiveUserInfo = (opts && opts.userInfo) || userInfo;

    const detectedLegacy = legacyFeatures(scriptConfig);
    if (!compatibilityMode && detectedLegacy.length > 0) {
        throw new ScriptError(
            'legacy_feature',
            'The script configuration declares deprecated legacy properties (' +
                detectedLegacy.join(', ') +
                '). Move configuration to companion <name>.json files or deployment manifests, rename "varname" to "varName", or enable "naviam.maximo.compatibilityMode".'
        );
    }

    if (compatibilityMode) {
        const ScriptCache = Java.type('com.ibm.tivoli.maximo.script.ScriptCache');
        if (!ScriptCache.getInstance().getScriptInfo(LEGACY_SCRIPT)) {
            throw new ScriptError(
                'no_legacy_script',
                'The ' + LEGACY_SCRIPT + ' script is required when compatibilityMode is enabled, and was not found on the server.'
            );
        }
    }

    return withAutoScriptSet(scriptConfig.autoscript, effectiveUserInfo, function (autoScriptSet: any): DeployScriptResult {
        const result: DeployScriptResult = { scriptName: scriptConfig.autoscript };

        if (scriptConfig._delete === true) {
            if (!autoScriptSet.isEmpty()) {
                autoScriptSet.getMbo(0).delete();
                autoScriptSet.save();
            }
            result.deploying = false;
            result.deleted = true;
            result.outcome = 'deleted';
            return result;
        }

        if (createOnly && !autoScriptSet.isEmpty()) {
            result.deploying = false;
            result.outcome = 'skipped';
            return result;
        }

        const outcome = autoScriptSet.isEmpty() ? 'created' : 'updated';
        const warnings: string[] = [];
        let autoscript: any;

        if (autoScriptSet.isEmpty()) {
            autoscript = autoScriptSet.add();
            autoscript.setValue('AUTOSCRIPT', scriptConfig.autoscript);
            autoscript.setValue('SCRIPTLANGUAGE', language ? language : 'javascript');
            autoscript.setValue('ACTIVE', true);
        } else {
            autoscript = autoScriptSet.getMbo(0);
        }

        autoscript.setValue('SOURCE', scriptSource);

        const children = resetScriptChildren(autoScriptSet, autoscript);
        applyScriptAttributes(children.autoscript, scriptConfig);
        applyScriptVariables(children.autoScriptVarsSet, scriptConfig, warnings);
        applyLaunchPoints(children.scriptLaunchPointSet, scriptConfig);

        autoScriptSet.save();

        if (compatibilityMode) {
            const legacyResult = invokeLegacyRuntime(scriptConfig, scriptSource, language || 'javascript', effectiveUserInfo);
            if (legacyResult) {
                legacyResult.warnings = warnings;
                legacyResult.outcome = outcome;
                return legacyResult;
            }
        } else {
            const ScriptCache = Java.type('com.ibm.tivoli.maximo.script.ScriptCache');
            const sidecarName = String(scriptConfig.autoscript).toUpperCase() + '.DEPLOY';
            if (ScriptCache.getInstance().getScriptInfo(sidecarName)) {
                warnings.push(
                    'Companion deploy script ' +
                        sidecarName +
                        ' was not executed because compatibility mode is disabled. Enable "naviam.maximo.compatibilityMode" to run legacy companion deploy scripts.'
                );
                result.deploying = false;
            }
        }

        result.warnings = warnings;
        result.outcome = outcome;
        return result;
    });
}

function invokeLegacyRuntime(
    scriptConfig: ScriptConfig,
    scriptSource: string,
    language: string,
    effectiveUserInfo: any
): DeployScriptResult | null {
    const HashMap = Java.type('java.util.HashMap');
    const ScriptDriverFactory = Java.type('com.ibm.tivoli.maximo.script.ScriptDriverFactory');
    const ctx = new HashMap();
    const outcomeMap = new HashMap();
    ctx.put('config', scriptConfig);
    ctx.put('scriptName', scriptConfig.autoscript);
    ctx.put('scriptSource', scriptSource);
    ctx.put('language', language);
    ctx.put('userInfo', effectiveUserInfo);
    ctx.put('toExternalSynonymValue', toExternalSynonymValue);
    ctx.put('legacyOutcome', outcomeMap);
    if (typeof service !== 'undefined') {
        ctx.put('service', service);
        ctx.put('callerService', service);
    }
    if (typeof request !== 'undefined') {
        ctx.put('request', request);
        ctx.put('callerRequest', request);
    }

    ScriptDriverFactory.getInstance().getScriptDriver(LEGACY_SCRIPT).runScript(LEGACY_SCRIPT, ctx);

    const errorReason = outcomeMap.get('errorReason');
    if (errorReason) {
        throw new ScriptError(String(errorReason), String(outcomeMap.get('errorMessage') || ''));
    }

    const legacyResult = outcomeMap.get('result') || ctx.get('legacyResult');
    return legacyResult ? (legacyResult as DeployScriptResult) : null;
}

function resetScriptChildren(autoScriptSet: any, autoscript: any): {
    autoscript: any;
    scriptLaunchPointSet: any;
    autoScriptVarsSet: any;
} {
    const autoScriptId = autoscript.getUniqueIDValue();

    autoscript.getMboSet('SCRIPTLAUNCHPOINT').deleteAll();
    autoScriptSet.save();

    autoScriptSet.reset();
    let refreshed = autoScriptSet.getMboForUniqueId(autoScriptId);

    refreshed.getMboSet('AUTOSCRIPTVARS').deleteAll();
    autoScriptSet.save();

    autoScriptSet.reset();
    refreshed = autoScriptSet.getMboForUniqueId(autoScriptId);

    return {
        autoscript: refreshed,
        scriptLaunchPointSet: refreshed.getMboSet('SCRIPTLAUNCHPOINT'),
        autoScriptVarsSet: refreshed.getMboSet('AUTOSCRIPTVARS')
    };
}

export function applyScriptAttributes(autoscript: any, scriptConfig: ScriptConfig): void {
    setValueIfAvailable(autoscript, 'DESCRIPTION', scriptConfig.description);
    setValueIfAvailable(autoscript, 'VERSION', scriptConfig.version);
    setValueIfAvailable(autoscript, 'ACTIVE', scriptConfig.active);
    setValueIfAvailable(autoscript, 'LOGLEVEL', scriptConfig.logLevel);

    if (typeof scriptConfig.allowInvokingScriptFunctions === 'undefined' || scriptConfig.allowInvokingScriptFunctions === null) {
        const upper = String(scriptConfig.autoscript).toUpperCase();
        if (upper.indexOf('APPBEAN') === 0 || upper.indexOf('DATABEAN') === 0) {
            setValueIfAvailable(autoscript, 'INTERFACE', true);
        }
    } else {
        setValueIfAvailable(autoscript, 'INTERFACE', scriptConfig.allowInvokingScriptFunctions);
    }
}

export function applyScriptVariables(autoScriptVarsSet: any, scriptConfig: ScriptConfig, warnings: string[]): void {
    if (typeof scriptConfig.autoScriptVars === 'undefined') {
        return;
    }

    const MboConstants = Java.type('psdi.mbo.MboConstants');
    scriptConfig.autoScriptVars.forEach(function (element: ScriptVariableConfig): void {
        const varName = element.varName || element.varname;

        if (element.varname) {
            warnings.push('The script variable ' + element.varname + ' uses the deprecated property "varname", rename it to "varName".');
        }

        if (!varName) {
            throw new ScriptError('missing_attribute', 'A varName is required when defining a script variable.');
        }

        const varBindingType = element.varBindingType || 'LITERAL';
        const varType = element.varType || 'IN';

        const autoScriptVar = autoScriptVarsSet.add();
        autoScriptVar.setValue('VARNAME', varName);
        setValueIfAvailable(autoScriptVar, 'DESCRIPTION', element.description);
        setValueIfAvailable(autoScriptVar, 'VARBINDINGTYPE', varBindingType);
        setValueIfAvailable(autoScriptVar, 'VARTYPE', varType);
        setValueIfAvailable(autoScriptVar, 'ALLOWOVERRIDE', element.allowOverride);

        if (varBindingType.toUpperCase() !== 'LITERAL' && varType.toUpperCase() !== 'IN') {
            setValueIfAvailable(autoScriptVar, 'NOVALIDATION', element.noValidation);
            setValueIfAvailable(autoScriptVar, 'NOACCESSCHECK', element.noAccessCheck);
            setValueIfAvailable(autoScriptVar, 'NOACTION', element.noAction);
        }

        setValueIfAvailable(autoScriptVar, 'LITERALDATATYPE', element.literalDataType);
        setValueIfAvailable(autoScriptVar, 'VARBINDINGVALUE', element.varBindingValue, MboConstants.NOACCESSCHECK);
    });
}

function buildDeployExecutionContext(effectiveUserInfo: any, bindings?: Record<string, unknown>): any {
    const HashMap = Java.type('java.util.HashMap');
    const ctx = new HashMap();
    if (typeof service !== 'undefined') {
        ctx.put('service', service);
    }
    if (typeof request !== 'undefined') {
        ctx.put('request', request);
    }
    ctx.put('userInfo', effectiveUserInfo);
    ctx.put('onDeploy', true);
    if (bindings) {
        const keys = Object.keys(bindings);
        for (let i = 0; i < keys.length; i++) {
            ctx.put(keys[i], bindings[keys[i]]);
        }
    }
    return ctx;
}

export function runDeployScript(scriptSource: string, opts?: RunDeployScriptOptions): RunDeployScriptResult {
    const scriptConfig = extractScriptConfig(scriptSource, opts && opts.isPython);
    if (opts && opts.scriptName && String(opts.scriptName).trim().length > 0) {
        scriptConfig.autoscript = String(opts.scriptName).trim().toUpperCase();
    }
    validateScriptConfig(scriptConfig);

    const scriptName = String(scriptConfig.autoscript).trim().toUpperCase();
    scriptConfig.autoscript = scriptName;

    if (scriptConfig._delete === true) {
        throw new ScriptError(
            'invalid_deploy_script',
            'The deploy script ' + scriptName + ' declares "_delete". A deploy script is removed once it has run, so it cannot also delete itself.'
        );
    }

    const ScriptCache = Java.type('com.ibm.tivoli.maximo.script.ScriptCache');
    if (ScriptCache.getInstance().getScriptInfo(scriptName + '.DEPLOY')) {
        throw new ScriptError(
            'invalid_deploy_script',
            'The deploy script ' + scriptName + ' has a companion deploy script, which is not supported: a deploy script is itself run once and removed.'
        );
    }

    const effectiveUserInfo = (opts && opts.userInfo) || userInfo;
    const language = isPythonLanguage(opts && opts.isPython) ? 'python' : 'javascript';

    return executeTemporaryDeployScript(
        scriptConfig,
        scriptSource,
        language,
        effectiveUserInfo,
        opts && opts.bindings,
        Boolean(opts && opts.compatibilityMode)
    );
}

function executeTemporaryDeployScript(
    scriptConfig: ScriptConfig,
    scriptSource: string,
    language: string,
    effectiveUserInfo: any,
    bindings?: Record<string, unknown>,
    compatibilityMode?: boolean
): RunDeployScriptResult {
    const scriptName = scriptConfig.autoscript;
    try {
        deployParsedScript(scriptConfig, scriptSource, language, {
            createOnly: false,
            compatibilityMode: Boolean(compatibilityMode),
            userInfo: effectiveUserInfo
        });

        const ScriptCache = Java.type('com.ibm.tivoli.maximo.script.ScriptCache');
        const ScriptDriverFactory = Java.type('com.ibm.tivoli.maximo.script.ScriptDriverFactory');
        const scriptInfo = ScriptCache.getInstance().getScriptInfo(scriptName);
        if (!scriptInfo) {
            throw new ScriptError('deploy_script_not_found', 'The deploy script ' + scriptName + ' was not found after it was installed.');
        }

        const resolvedName = scriptInfo.getName();
        ScriptDriverFactory.getInstance()
            .getScriptDriver(resolvedName)
            .runScript(resolvedName, buildDeployExecutionContext(effectiveUserInfo, bindings));

        return { scriptName: scriptName, executed: true };
    } finally {
        deleteAutoScript(scriptName, effectiveUserInfo);
    }
}

function requireScriptSource(req: HttpRequest): string {
    const source = req.body ? String(req.body) : '';
    if (!source) {
        throw new ScriptError('no_script_source', 'The script source is required to deploy the script.');
    }
    return source;
}

export const scriptRoutes: Route[] = [
    {
        method: 'POST',
        path: '/scripts',
        handle: function (req: HttpRequest) {
            return deployScript(requireScriptSource(req), {
                isPython: req.query('language') || undefined,
                createOnly: isCreateOnly(req),
                compatibilityMode: req.query('compatibilityMode') === 'true'
            });
        }
    },
    {
        method: 'POST',
        path: '/scripts/run',
        handle: function (req: HttpRequest) {
            return runDeployScript(requireScriptSource(req), {
                isPython: req.query('language') || undefined,
                compatibilityMode: req.query('compatibilityMode') === 'true'
            });
        }
    },
    {
        method: 'POST',
        path: '/scripts/source',
        handle: function (req: HttpRequest) {
            return {
                source: getServerScriptSource(requireScriptSource(req), req.query('language') || undefined)
            };
        }
    },
    {
        method: 'GET',
        path: '/scripts/:name',
        handle: function (_req: HttpRequest, params: Record<string, string>) {
            return extractScript(params.name);
        }
    }
];
