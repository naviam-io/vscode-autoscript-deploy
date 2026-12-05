import { logHttpError, ScriptError } from '../http/router';

export interface ScriptVariableConfig {
    varName?: string;
    varname?: string;
    description?: string;
    varBindingType?: string;
    varType?: string;
    allowOverride?: boolean;
    noValidation?: boolean;
    noAccessCheck?: boolean;
    noAction?: boolean;
    literalDataType?: string;
    varBindingValue?: string;
}

export interface LaunchPointVarConfig {
    varName?: string;
    varBindingValue?: string;
}

export interface ScriptLaunchPointConfig {
    launchPointName?: string;
    launchPointType?: string;
    active?: boolean;
    description?: string;
    objectName?: string;
    condition?: string;
    attributeName?: string;
    actionName?: string;
    initializeValue?: boolean;
    validateApplication?: boolean;
    allowObjectCreation?: boolean;
    allowObjectDeletion?: boolean;
    save?: boolean;
    add?: boolean;
    update?: boolean;
    delete?: boolean;
    beforeSave?: boolean;
    afterSave?: boolean;
    afterCommit?: boolean;
    initializeAccessRestriction?: boolean;
    validate?: boolean;
    retrieveList?: boolean;
    runAction?: boolean;
    launchPointVars?: LaunchPointVarConfig[];
    [key: string]: unknown;
}

export interface ScriptConfig {
    autoscript: string;
    description?: string;
    version?: string;
    active?: boolean;
    logLevel?: string;
    allowInvokingScriptFunctions?: boolean;
    _delete?: boolean;
    autoScriptVars?: ScriptVariableConfig[];
    scriptLaunchPoints?: ScriptLaunchPointConfig[];
    onDeploy?: string;
    onDeployScript?: string;
    deleteDeployScript?: boolean | null;
    messages?: unknown[];
    maxvars?: unknown[];
    properties?: unknown[];
    [key: string]: unknown;
}

export type ScriptAstParser = (source: string) => any;

function getJsParser(): ScriptAstParser {
    if (typeof parse !== 'function' && typeof load === 'function') {
        load('nashorn:parser.js');
    }
    if (typeof parse === 'function') {
        return parse;
    }
    throw new ScriptError('no_js_parser', 'No JavaScript AST parser is available.');
}

export function isPythonLanguage(hint?: boolean | string): boolean {
    if (typeof hint === 'boolean') {
        return hint;
    }
    if (typeof hint === 'string') {
        const lower = hint.toLowerCase();
        return lower === 'python' || lower === 'jython';
    }
    return false;
}

export function extractScriptConfig(scriptSource: string, isPython?: boolean | string): ScriptConfig {
    if (!scriptSource) {
        throw new ScriptError('no_script_source', 'The script source is required to deploy the script.');
    }

    if (isPythonLanguage(isPython)) {
        return extractPythonScriptConfig(scriptSource);
    }

    let ast: any;
    try {
        ast = getJsParser()(scriptSource);
    } catch (parsingError) {
        // The language hint is not always right, so try Python once before failing.
        try {
            return extractPythonScriptConfig(scriptSource);
        } catch (_ignored) {
            logHttpError(parsingError);
            throw new ScriptError('parsing_error', 'Error parsing script, please see log for details.');
        }
    }

    if (!ast || ast.type !== 'Program' || !ast.body) {
        throw new ScriptError('script_wrong_type', 'The script must be of type Program and have a body to be deployed.');
    }

    const configNode = findScriptConfigNode(ast);
    if (!configNode) {
        throw new ScriptError('config_not_found', 'Configuration variable scriptConfig was not found in the script.');
    }

    return astToJavaScript(configNode) as ScriptConfig;
}

function extractPythonScriptConfig(scriptSource: string): ScriptConfig {
    const regex = /^[ \t]*(?![ \t#]).*scriptConfig.*"""[\s\S]*?"""/gm;
    const found = scriptSource.match(regex);
    if (found && found.length === 1) {
        const trimmed = found[0].trim();
        const braceIndex = trimmed.indexOf('{');
        if (braceIndex < 0) {
            throw new ScriptError('config_not_found', 'Configuration variable scriptConfig was not found in the script.');
        }
        return JSON.parse(trimmed.substring(braceIndex, trimmed.length - 3)) as ScriptConfig;
    }
    throw new ScriptError('config_not_found', 'Configuration variable scriptConfig was not found in the script.');
}

function findScriptConfigNode(node: any): any {
    if (!node || typeof node !== 'object') {
        return null;
    }

    let configNode = scriptConfigObjectOf(node);
    if (configNode) {
        return configNode;
    }

    const keys = Object.keys(node);
    for (let i = 0; i < keys.length; i++) {
        const child = node[keys[i]];
        const children = Array.isArray(child) ? child : [child];
        for (let j = 0; j < children.length; j++) {
            configNode = findScriptConfigNode(children[j]);
            if (configNode) {
                return configNode;
            }
        }
    }

    return null;
}

function scriptConfigObjectOf(node: any): any {
    let value: any = null;
    if (node.type === 'VariableDeclarator' && isScriptConfigName(node.id)) {
        value = node.init;
    } else if (node.type === 'AssignmentExpression' && isScriptConfigName(node.left)) {
        value = node.right;
    }

    // Only a non-empty object literal is a scriptConfig declaration; local variables named scriptConfig are skipped.
    return value && value.type === 'ObjectExpression' && value.properties && value.properties.length > 0 ? value : null;
}

function isScriptConfigName(node: any): boolean {
    if (!node) {
        return false;
    }
    if (node.type === 'Identifier') {
        return node.name === 'scriptConfig';
    }
    if (node.type === 'MemberExpression' && node.property) {
        return (node.computed ? node.property.value : node.property.name) === 'scriptConfig';
    }
    return false;
}

export function validateScriptConfig(scriptConfig: any): void {
    if (!scriptConfig || !scriptConfig.autoscript || String(scriptConfig.autoscript).trim().length === 0) {
        throw new ScriptError('script_name_required', 'The auto script name (autoscript) is required in the script configuration.');
    }
}

export function astToJavaScript(node: any): any {
    if (!node) {
        return undefined;
    }

    if (node.type === 'ObjectExpression') {
        return (node.properties || []).reduce(function (object: Record<string, unknown>, property: any): Record<string, unknown> {
            const key = astPropertyKeyName(property);
            if (key !== null) {
                object[key] = astToJavaScript(property.value);
            }
            return object;
        }, {});
    }

    if (node.type === 'ArrayExpression') {
        return (node.elements || []).map(astToJavaScript);
    }

    if (node.type === 'Literal') {
        return node.value;
    }

    return undefined;
}

export function astPropertyKeyName(property: any): string | null {
    // Nashorn's parser omits "type" on property nodes.
    if (!property || (property.type && property.type !== 'Property') || !property.key || !property.value) {
        return null;
    }

    const key = typeof property.key.name !== 'undefined' ? property.key.name : property.key.value;
    return typeof key === 'undefined' || key === null ? null : String(key);
}
