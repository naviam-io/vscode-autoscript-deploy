import { parseJdomDocument, serializeJdomDocument } from '../core/jdom-adapter';
import { deleteConditionalProperties, loadConditionalProperties } from '../config/conditional-properties';
import { deployPresentationXml } from '../core/presentation-writer';
import { applyOptionalValues, applyValues, newStringMap, withMboSet } from '../core/util';
import { HttpRequest, isCreateOnly, Route, ScriptError } from '../http/router';

export interface ScreenSummary {
    label: string;
    description: string;
}

function disableLargeFetchWarning(mboSet: any): void {
    if (mboSet && typeof mboSet.setLogLargFetchResultDisabled === 'function') {
        mboSet.setLogLargFetchResultDisabled(true);
    }
}

function jdomChildrenByName(element: any, name: string): any[] {
    if (!element) {
        return [];
    }
    const list = element.getChildren(name);
    if (!list) {
        return [];
    }
    if (Array.isArray(list)) {
        return list;
    }
    const children: any[] = [];
    for (let i = 0; i < list.size(); i++) {
        children.push(list.get(i));
    }
    return children;
}

function attrValue(element: any, name: string): string | null {
    const val = element.getAttributeValue(name);
    return val === null || typeof val === 'undefined' ? null : String(val);
}

export function presentationExists(app: string): boolean {
    const SqlFormat = Java.type('psdi.mbo.SqlFormat');
    return withMboSet('MAXPRESENTATION', function (presentationSet: any): boolean {
        const sqlf = new SqlFormat('app = :1');
        sqlf.setObject(1, 'MAXPRESENTATION', 'APP', app);
        presentationSet.setWhere(sqlf.format());
        return !presentationSet.isEmpty();
    });
}

export function scTemplateExists(templateId: string | null | undefined): boolean {
    if (!templateId || String(templateId).trim() === '') {
        return false;
    }
    const SqlFormat = Java.type('psdi.mbo.SqlFormat');
    return withMboSet('SCTEMPLATE', function (sctemplateSet: any): boolean {
        const sqlf = new SqlFormat('sctemplateid = :1');
        sqlf.setObject(1, 'SCTEMPLATE', 'SCTEMPLATEID', String(templateId));
        sctemplateSet.setWhere(sqlf.format());
        return !sctemplateSet.isEmpty();
    });
}

export function listScreens(): ScreenSummary[] {
    const descriptions = newStringMap<string>();
    withMboSet('MAXAPPS', function (appsSet: any): void {
        disableLargeFetchWarning(appsSet);
        let appMbo = appsSet.moveFirst();
        while (appMbo) {
            const appName = String(appMbo.getString('APP') || '').toUpperCase();
            if (appName) {
                descriptions.set(appName, String(appMbo.getString('DESCRIPTION') || ''));
            }
            appMbo = appsSet.moveNext();
        }
    });

    return withMboSet('MAXPRESENTATION', function (presentationSet: any): ScreenSummary[] {
        disableLargeFetchWarning(presentationSet);
        const presentations: ScreenSummary[] = [];
        let presentation = presentationSet.moveFirst();
        while (presentation) {
            const label = String(presentation.getString('APP') || '');
            presentations.push({
                label: label,
                description: descriptions.get(label.toUpperCase()) || ''
            });
            presentation = presentationSet.moveNext();
        }
        return presentations;
    });
}

export function extractScreen(screenName: string): string {
    const SqlFormat = Java.type('psdi.mbo.SqlFormat');
    return withMboSet('MAXPRESENTATION', function (maxpresentationSet: any): string {
        const sqlf = new SqlFormat('app = :1');
        sqlf.setObject(1, 'MAXPRESENTATION', 'APP', screenName);
        maxpresentationSet.setWhere(sqlf.format());
        if (maxpresentationSet.isEmpty()) {
            throw new ScriptError('screen_not_found', 'The screen definition for ' + screenName + ' was not found.');
        }
        const maxpresentation = maxpresentationSet.moveFirst();
        return String(maxpresentation.getString('PRESENTATION'));
    });
}

function createGroupIfNotExists(groupInfo: any): void {
    if (!groupInfo) {
        return;
    }
    const SqlFormat = Java.type('psdi.mbo.SqlFormat');
    withMboSet('MAXGROUP', function (groupSet: any): void {
        const sqlf = new SqlFormat('groupname = :1');
        sqlf.setObject(1, 'MAXGROUP', 'GROUPNAME', attrValue(groupInfo, 'groupname'));
        groupSet.setWhere(sqlf.format());
        if (!groupSet.isEmpty()) {
            return;
        }
        const group = groupSet.add();
        const templateId = attrValue(groupInfo, 'sctemplateid');
        applyValues(group, [
            ['GROUPNAME', attrValue(groupInfo, 'groupname')],
            ['DESCRIPTION', attrValue(groupInfo, 'description')],
            ['PASSWORDDURATION', attrValue(groupInfo, 'passwordduration')],
            ['PASSWORDWARNING', attrValue(groupInfo, 'passwordwarning')],
            ['SCTEMPLATEID', scTemplateExists(templateId) ? templateId : ''],
            ['MAXSCHEDREPORT', attrValue(groupInfo, 'maxschedreport')],
            ['DFLTAPP', attrValue(groupInfo, 'dfltapp')],
            ['ADHOCCREATELIMIT', attrValue(groupInfo, 'adhoccreatelimit')],
            ['REPORTSTOPLIMIT', attrValue(groupInfo, 'reportstoplimit')],
            ['WORKCENTER', attrValue(groupInfo, 'workcenter')]
        ]);
        applyOptionalValues(group, [
            ['INDEPENDENT', attrValue(groupInfo, 'independent')],
            ['AUTHALLSITES', attrValue(groupInfo, 'authallsites')],
            ['AUTHALLGLS', attrValue(groupInfo, 'authallgls')],
            ['AUTHALLSTOREROOMS', attrValue(groupInfo, 'authallstorerooms')],
            ['AUTHLABORALL', attrValue(groupInfo, 'authlaborall')],
            ['AUTHLABORCREW', attrValue(groupInfo, 'authlaborcrew')],
            ['AUTHLABORSELF', attrValue(groupInfo, 'authlaborself')],
            ['AUTHLABORSUPER', attrValue(groupInfo, 'authlaborsuper')],
            ['LANGCODE', attrValue(groupInfo, 'langcode')],
            ['AUTHPERSONGROUP', attrValue(groupInfo, 'authpersongroup')],
            ['NULLREPFAC', attrValue(groupInfo, 'nullrepfac')],
            ['AUTHALLREPFACS', attrValue(groupInfo, 'authallrepfacs')],
            ['SIDENAV', attrValue(groupInfo, 'sidenav')]
        ]);
        groupSet.save();
    });
}

function createOrUpdateSigOption(sigOptionInfo: any): void {
    if (!sigOptionInfo) {
        return;
    }
    const SqlFormat = Java.type('psdi.mbo.SqlFormat');
    withMboSet('SIGOPTION', function (sigOptionSet: any): void {
        const sqlf = new SqlFormat('optionname = :1 and app = :2');
        sqlf.setObject(1, 'SIGOPTION', 'OPTIONNAME', attrValue(sigOptionInfo, 'optionname'));
        sqlf.setObject(2, 'SIGOPTION', 'APP', attrValue(sigOptionInfo, 'app'));
        sigOptionSet.setWhere(sqlf.format());

        const sigoptFlagInfo = sigOptionInfo.getChild('sigoptflag');
        if (sigOptionSet.isEmpty()) {
            const sigOption = sigOptionSet.add();
            applyValues(sigOption, [
                ['APP', attrValue(sigOptionInfo, 'app')],
                ['OPTIONNAME', attrValue(sigOptionInfo, 'optionname')],
                ['DESCRIPTION', attrValue(sigOptionInfo, 'description')],
                ['ESIGENABLED', attrValue(sigOptionInfo, 'esigenabled')],
                ['ALSOGRANTS', attrValue(sigOptionInfo, 'alsogrants')],
                ['ALSOREVOKES', attrValue(sigOptionInfo, 'alsorevokes')],
                ['PREREQUISITE', attrValue(sigOptionInfo, 'prerequisite')]
            ]);
            applyOptionalValues(sigOption, [
                ['VISIBLE', attrValue(sigOptionInfo, 'visible')],
                ['LANGCODE', attrValue(sigOptionInfo, 'langcode')]
            ]);
            if (sigoptFlagInfo) {
                const sigOptFlag = sigOption.getMboSet('SIGOPTFLAG').add();
                applyValues(sigOptFlag, [
                    ['APP', attrValue(sigoptFlagInfo, 'app')],
                    ['OPTIONNAME', attrValue(sigoptFlagInfo, 'optionname')],
                    ['FLAGNAME', attrValue(sigoptFlagInfo, 'flagname')],
                    ['VALUE', attrValue(sigoptFlagInfo, 'value')]
                ]);
            }
            sigOptionSet.save();
        } else {
            const sigOption = sigOptionSet.moveFirst();
            applyValues(sigOption, [
                ['DESCRIPTION', attrValue(sigOptionInfo, 'description')],
                ['ESIGENABLED', attrValue(sigOptionInfo, 'esigenabled')],
                ['ALSOGRANTS', attrValue(sigOptionInfo, 'alsogrants')],
                ['ALSOREVOKES', attrValue(sigOptionInfo, 'alsorevokes')],
                ['PREREQUISITE', attrValue(sigOptionInfo, 'prerequisite')]
            ]);
            applyOptionalValues(sigOption, [['VISIBLE', attrValue(sigOptionInfo, 'visible')]]);

            const sigOptFlagSet = sigOption.getMboSet('SIGOPTFLAG');
            if (sigoptFlagInfo) {
                if (!sigOptFlagSet.isEmpty()) {
                    const sigOptFlag = sigOptFlagSet.moveFirst();
                    applyValues(sigOptFlag, [
                        ['FLAGNAME', attrValue(sigoptFlagInfo, 'flagname')],
                        ['VALUE', attrValue(sigoptFlagInfo, 'value')]
                    ]);
                } else {
                    const sigOptFlag = sigOptFlagSet.add();
                    applyValues(sigOptFlag, [
                        ['APP', attrValue(sigoptFlagInfo, 'app')],
                        ['OPTIONNAME', attrValue(sigoptFlagInfo, 'optionname')],
                        ['FLAGNAME', attrValue(sigoptFlagInfo, 'flagname')],
                        ['VALUE', attrValue(sigoptFlagInfo, 'value')]
                    ]);
                }
            } else if (!sigOptFlagSet.isEmpty()) {
                sigOptFlagSet.deleteAll();
            }
            sigOptionSet.save();
        }
    });
}

function createOrUpdateCondition(conditionInfo: any): void {
    if (!conditionInfo) {
        return;
    }
    const MboConstants = Java.type('psdi.mbo.MboConstants');
    const SqlFormat = Java.type('psdi.mbo.SqlFormat');
    withMboSet('CONDITION', function (conditionSet: any): void {
        const sqlf = new SqlFormat('conditionnum = :1');
        sqlf.setObject(1, 'CONDITION', 'CONDITIONNUM', attrValue(conditionInfo, 'conditionnum'));
        conditionSet.setWhere(sqlf.format());

        let condition: any;
        if (conditionSet.isEmpty()) {
            condition = conditionSet.add();
            applyValues(condition, [['CONDITIONNUM', attrValue(conditionInfo, 'conditionnum')]]);
        } else {
            condition = conditionSet.moveFirst();
        }
        applyOptionalValues(condition, [['TYPE', attrValue(conditionInfo, 'type')]]);
        applyValues(condition, [
            ['DESCRIPTION', attrValue(conditionInfo, 'description')],
            ['EXPRESSION', attrValue(conditionInfo, 'expression')],
            ['CLASSNAME', attrValue(conditionInfo, 'classname'), MboConstants.NOACCESSCHECK],
            ['NOCACHING', attrValue(conditionInfo, 'nocaching')]
        ]);
        conditionSet.save();
    });
}

function createControlGroup(ctrlGroupInfo: any): void {
    const MboConstants = Java.type('psdi.mbo.MboConstants');
    withMboSet('CTRLGROUP', function (ctrlGroupSet: any): void {
        const ctrlGroup = ctrlGroupSet.add();
        applyValues(ctrlGroup, [
            ['GROUPNAME', attrValue(ctrlGroupInfo, 'groupname')],
            ['OPTIONNAME', attrValue(ctrlGroupInfo, 'optionname'), MboConstants.NOACCESSCHECK],
            ['APP', attrValue(ctrlGroupInfo, 'app'), MboConstants.NOACCESSCHECK],
            ['GROUPSEQ', attrValue(ctrlGroupInfo, 'groupseq'), MboConstants.NOVALIDATION]
        ]);

        const controlConditions = jdomChildrenByName(ctrlGroupInfo, 'ctrlcondition');
        if (controlConditions.length > 0) {
            const ctrlConditionSet = ctrlGroup.getMboSet('CTRLCONDITION');
            for (let i = 0; i < controlConditions.length; i++) {
                const controlConditionInfo = controlConditions[i];
                const ctrlCondition = ctrlConditionSet.add();
                applyValues(ctrlCondition, [
                    ['CONDITIONNUM', attrValue(controlConditionInfo, 'conditionnum')],
                    ['CONDITIONSEQ', attrValue(controlConditionInfo, 'conditionseq')],
                    ['REEVALUATE', attrValue(controlConditionInfo, 'reevaluate')]
                ]);

                const controlCondProps = jdomChildrenByName(controlConditionInfo, 'ctrlcondprop');
                if (controlCondProps.length > 0) {
                    const ctrlCondPropSet = ctrlCondition.getMboSet('CTRLCONDPROP');
                    for (let j = 0; j < controlCondProps.length; j++) {
                        const controlCondPropInfo = controlCondProps[j];
                        const ctrlCondProp = ctrlCondPropSet.add();
                        applyValues(ctrlCondProp, [
                            ['CONDITIONRESULT', attrValue(controlCondPropInfo, 'conditionresult')],
                            ['PROPERTY', attrValue(controlCondPropInfo, 'property')],
                            ['PROPERTYVALUE', attrValue(controlCondPropInfo, 'propertyvalue')]
                        ]);
                    }
                }
            }
        }

        ctrlGroupSet.save();
    });
}

/** The <metadata> element is deprecated in favour of conditionalProperties on the application's signature options, and still applied. */
export function deployScreen(xmlInput: string, createOnly?: boolean): { outcome: 'created' | 'updated' | 'skipped'; warnings?: string[] } {
    if (!xmlInput || String(xmlInput).trim() === '') {
        throw new ScriptError('missing_screen', 'A screen deployment requires an XML request body.');
    }
    const screen = parseJdomDocument(String(xmlInput));
    const root = screen.getRootElement();
    const app = attrValue(root, 'id');
    if (!app) {
        throw new ScriptError('missing_screen_id', 'The screen XML root element must declare an id attribute.');
    }

    const existed = presentationExists(app);
    if (createOnly && existed) {
        return { outcome: 'skipped' };
    }

    const warnings: string[] = [];
    const metadata = root.getChild('metadata');
    if (metadata) {
        warnings.push('The <metadata> element is deprecated, declare conditionalProperties on the signature options of application ' + app + ' instead.');
        const controlGroups = jdomChildrenByName(metadata, 'ctrlgroup');
        deleteConditionalProperties(app, () => false);
        if (controlGroups.length > 0) {
            loadConditionalProperties();
            for (let i = 0; i < controlGroups.length; i++) {
                const controlGroupInfo = controlGroups[i];
                createGroupIfNotExists(controlGroupInfo.getChild('group'));
                createOrUpdateSigOption(controlGroupInfo.getChild('sigoption'));
                const controlConditions = jdomChildrenByName(controlGroupInfo, 'ctrlcondition');
                for (let j = 0; j < controlConditions.length; j++) {
                    createOrUpdateCondition(controlConditions[j].getChild('condition'));
                }
                createControlGroup(controlGroupInfo);
            }
        }
        root.removeChild('metadata');
    }

    const xml = serializeJdomDocument(screen);
    deployPresentationXml(xml, app);
    return warnings.length > 0 ? { outcome: existed ? 'updated' : 'created', warnings: warnings } : { outcome: existed ? 'updated' : 'created' };
}

export const screenRoutes: Route[] = [
    {
        method: 'GET',
        path: '/screens',
        handle: function () {
            return { screenNames: listScreens() };
        }
    },
    {
        method: 'GET',
        path: '/screens/:app',
        handle: function (_req: HttpRequest, params: Record<string, string>) {
            return { presentation: extractScreen(params.app) };
        }
    },
    {
        method: 'POST',
        path: '/screens',
        handle: function (req: HttpRequest) {
            return deployScreen(req.body, isCreateOnly(req));
        }
    }
];
