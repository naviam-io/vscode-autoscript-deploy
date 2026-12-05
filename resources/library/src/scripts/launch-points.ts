import { ScriptError } from '../http/router';
import { LaunchPointVarConfig, ScriptConfig, ScriptLaunchPointConfig } from './script-config';

interface FlagMapping {
    flag: string;
    value: string;
}

function firstFlagSet(element: Record<string, unknown>, flags: FlagMapping[]): string | null {
    for (let index = 0; index < flags.length; index++) {
        if (element[flags[index].flag]) {
            return flags[index].value;
        }
    }
    return null;
}

export function objectLaunchPointEventType(element: ScriptLaunchPointConfig): string {
    const eventType = firstFlagSet(element, [
        { flag: 'initializeValue', value: '0' },
        { flag: 'validateApplication', value: '1' },
        { flag: 'allowObjectCreation', value: '2' },
        { flag: 'allowObjectDeletion', value: '3' },
        { flag: 'save', value: '4' }
    ]);

    if (eventType === null) {
        throw new ScriptError(
            'missing_attribute',
            'One of the following attributes is required when defining an Object launch point: initializeValue, validateApplication, allowObjectCreation, allowObjectDeletion, or save.'
        );
    }

    return eventType;
}

export function objectSaveActions(element: ScriptLaunchPointConfig): string[] {
    const candidates = [
        { flag: 'add', attribute: 'ADD' },
        { flag: 'update', attribute: 'UPDATE' },
        { flag: 'delete', attribute: 'DELETE' }
    ];

    const actions: string[] = [];
    for (let index = 0; index < candidates.length; index++) {
        if (element[candidates[index].flag]) {
            actions.push(candidates[index].attribute);
        }
    }

    if (actions.length === 0) {
        throw new ScriptError('missing_save_action', 'At least one object save action of either add, update, or delete must be provided.');
    }

    return actions;
}

export function objectSaveEventContext(element: ScriptLaunchPointConfig): string {
    const eventContext = firstFlagSet(element, [
        { flag: 'beforeSave', value: '0' },
        { flag: 'afterSave', value: '1' },
        { flag: 'afterCommit', value: '2' }
    ]);

    if (eventContext === null) {
        throw new ScriptError('missing_action_type', 'A save action type of beforeSave, afterSave, or afterCommit must be provided.');
    }

    return eventContext;
}

export function attributeLaunchPointEvent(element: ScriptLaunchPointConfig): string {
    const attributeEvent = firstFlagSet(element, [
        { flag: 'initializeAccessRestriction', value: '1' },
        { flag: 'initializeValue', value: '0' },
        { flag: 'validate', value: '2' },
        { flag: 'retrieveList', value: '3' },
        { flag: 'runAction', value: '4' }
    ]);

    if (attributeEvent === null) {
        throw new ScriptError(
            'missing_attribute',
            'One of the following attributes is required when defining an Attribute launch point: initializeAccessRestriction, initializeValue, validate, retrieveList or runAction.'
        );
    }

    return attributeEvent;
}

export function setValueIfAvailable(mbo: any, attribute: string, value: unknown, accessModifier?: number): void {
    const MboConstants = Java.type('psdi.mbo.MboConstants');
    if (typeof value !== 'undefined' && mbo.getMboValue(attribute).isFlagSet(MboConstants.READONLY) === false) {
        if (typeof accessModifier !== 'undefined') {
            mbo.setValue(attribute, value, accessModifier);
        } else {
            mbo.setValue(attribute, value);
        }
    }
}

export function applyLaunchPoints(scriptLaunchPointSet: any, scriptConfig: ScriptConfig): void {
    if (!scriptConfig.scriptLaunchPoints) {
        return;
    }

    const MboConstants = Java.type('psdi.mbo.MboConstants');
    scriptConfig.scriptLaunchPoints.forEach(function (element: ScriptLaunchPointConfig): void {
        if (typeof element.launchPointName === 'undefined' || typeof element.launchPointType === 'undefined') {
            throw new ScriptError(
                'missing_attribute',
                'The launchPointName and launchPointType are required attributes when defining a script launch point.'
            );
        }

        const scriptLaunchPoint = scriptLaunchPointSet.add();
        scriptLaunchPoint.setValue('LAUNCHPOINTNAME', element.launchPointName);
        scriptLaunchPoint.setValue('LAUNCHPOINTTYPE', element.launchPointType, MboConstants.NOACCESSCHECK);

        if (typeof element.active !== 'undefined') {
            scriptLaunchPoint.setValue('ACTIVE', element.active);
        } else {
            scriptLaunchPoint.setValue('ACTIVE', true);
        }

        setValueIfAvailable(scriptLaunchPoint, 'DESCRIPTION', element.description);

        const launchPointType = String(element.launchPointType).toUpperCase();
        if (launchPointType === 'OBJECT') {
            applyObjectLaunchPoint(scriptLaunchPoint, element);
        } else if (launchPointType === 'ATTRIBUTE') {
            applyAttributeLaunchPoint(scriptLaunchPoint, element);
        } else if (launchPointType === 'ACTION') {
            applyActionLaunchPoint(scriptLaunchPoint, element);
        } else if (launchPointType === 'CUSTOMCONDITION') {
            setValueIfAvailable(scriptLaunchPoint, 'OBJECTNAME', element.objectName);
        } else {
            throw new ScriptError('unknown_launchpoint_type', 'The launch point type ' + String(element.launchPointType) + ' is not supported.');
        }

        applyLaunchPointVars(scriptLaunchPoint, element);
    });
}

function applyObjectLaunchPoint(scriptLaunchPoint: any, element: ScriptLaunchPointConfig): void {
    if (typeof element.objectName === 'undefined') {
        throw new ScriptError('missing_attribute', 'The objectName is a required attribute when defining an Object launch point.');
    }

    scriptLaunchPoint.setValue('OBJECTNAME', element.objectName);
    setValueIfAvailable(scriptLaunchPoint, 'CONDITION', element.condition);

    const eventType = objectLaunchPointEventType(element);
    scriptLaunchPoint.setValue('EVENTTYPE', eventType);

    if (eventType !== '4') {
        return;
    }

    objectSaveActions(element).forEach(function (attribute: string): void {
        scriptLaunchPoint.setValue(attribute, true);
    });

    scriptLaunchPoint.setValue('EVCONTEXT', objectSaveEventContext(element));
}

function applyAttributeLaunchPoint(scriptLaunchPoint: any, element: ScriptLaunchPointConfig): void {
    if (typeof element.objectName === 'undefined') {
        throw new ScriptError('missing_attribute', 'The objectName is a required attribute when defining an Attribute launch point.');
    }
    if (typeof element.attributeName === 'undefined') {
        throw new ScriptError('missing_attribute', 'The attributeName is a required attribute when defining an Attribute launch point.');
    }

    scriptLaunchPoint.setValue('OBJECTNAME', element.objectName);
    scriptLaunchPoint.setValue('ATTRIBUTENAME', element.attributeName);
    scriptLaunchPoint.setValue('ATTRIBUTEEVENT', attributeLaunchPointEvent(element));
}

function applyActionLaunchPoint(scriptLaunchPoint: any, element: ScriptLaunchPointConfig): void {
    if (typeof element.actionName === 'undefined') {
        throw new ScriptError('missing_attribute', 'The actionName is required when defining an Action launch point');
    }

    scriptLaunchPoint.setValue('ACTIONNAME', element.actionName);
    setValueIfAvailable(scriptLaunchPoint, 'OBJECTNAME', element.objectName);
}

function applyLaunchPointVars(scriptLaunchPoint: any, element: ScriptLaunchPointConfig): void {
    if (typeof element.launchPointVars === 'undefined') {
        return;
    }

    const MboConstants = Java.type('psdi.mbo.MboConstants');
    const launchPointVarsSet = scriptLaunchPoint.getMboSet('LAUNCHPOINTVARS');
    if (launchPointVarsSet.isEmpty()) {
        throw new ScriptError('no_variable_defined', 'A launch point variable has been defined, but there are no script variables defined.');
    }

    element.launchPointVars.forEach(function (elementChild: LaunchPointVarConfig): void {
        if (typeof elementChild.varName === 'undefined' || typeof elementChild.varBindingValue === 'undefined') {
            throw new ScriptError('missing_attribute', 'A varName and varBindingValue are required when defining a launch point variable.');
        }

        let launchPointVars = launchPointVarsSet.moveFirst();
        let found = false;

        while (launchPointVars && !found) {
            if (launchPointVars.getString('VARNAME').equalsIgnoreCase(elementChild.varName)) {
                launchPointVars.setValue('OVERRIDDEN', true, MboConstants.NOACCESSCHECK);
                launchPointVars.setValue('VARBINDINGVALUE', elementChild.varBindingValue, MboConstants.NOACCESSCHECK);
                found = true;
            }
            launchPointVars = launchPointVarsSet.moveNext();
        }

        if (!found) {
            throw new ScriptError(
                'no_variable_defined',
                'The launch point variable ' + elementChild.varName + ' has been defined, but there is no corresponding script variable.'
            );
        }
    });
}
