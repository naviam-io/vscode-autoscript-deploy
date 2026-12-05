/// <reference path="../../globals.d.ts" />
/// <reference path="../../manage-facade.d.ts" />

import {
    applyValues,
    booleanOrDefault,
    extractChildren,
    putExtractedValues,
    recordsByKey,
    requireKeys,
    setValue,
    valueOrDefault
} from '../core/util';

/** Maximo maintains the access option of an application, and removing it locks every user out. */
export const MAINTAINED_OPTIONS = ['READ'];

export function extractSignatureOptions(owner: psdi.mbo.MboRemote): Record<string, any>[] {
    return extractChildren(owner, 'SIGOPTION', null, 'optionname', function (sigOption: psdi.mbo.MboRemote): Record<string, any> {
        const option: Record<string, any> = {
            optionName: sigOption.getString('OPTIONNAME'),
            description: sigOption.getString('DESCRIPTION')
        };
        putExtractedValues(option, sigOption, [
            ['alsoGrants', 'ALSOGRANTS'],
            ['alsoRevokes', 'ALSOREVOKES'],
            ['prerequisite', 'PREREQUISITE']
        ]);
        if (sigOption.getBoolean('ESIGENABLED')) {
            option.esigEnabled = true;
        }
        if (!sigOption.getBoolean('VISIBLE')) {
            option.visible = false;
        }

        const flag = sigOption.getMboSet('SIGOPTFLAG').moveFirst();
        if (flag) {
            option.flagName = flag.getString('FLAGNAME');
            if (!flag.isNull('VALUE')) {
                option.flagValue = flag.getString('VALUE');
            }
        }
        return option;
    });
}

/**
 * Adds or updates the declared options in place by name, so their security grants and conditions
 * survive. With prune, the declared list is the complete set and other options are deleted, except
 * the ones Maximo maintains.
 */
export function applySignatureOptions(owner: psdi.mbo.MboRemote, options: MaximoSignatureOption[], prune: boolean): void {
    const sigOptionSet = owner.getMboSet('SIGOPTION');
    const existing = recordsByKey(sigOptionSet, (sigOption) => sigOption.getString('OPTIONNAME'));

    options.forEach(function (option: MaximoSignatureOption): void {
        let sigOption = existing.get(option.optionName);
        existing.delete(option.optionName);

        if (!sigOption) {
            sigOption = sigOptionSet.add();
            setValue(sigOption, 'OPTIONNAME', option.optionName);
        }

        applyValues(sigOption, [
            ['DESCRIPTION', option.description],
            ['ALSOGRANTS', option.alsoGrants],
            ['ALSOREVOKES', option.alsoRevokes],
            ['PREREQUISITE', option.prerequisite],
            ['ESIGENABLED', option.esigEnabled],
            ['VISIBLE', option.visible]
        ]);
        applyFlag(sigOption, option);
    });

    if (prune) {
        existing.forEach(function (sigOption: psdi.mbo.MboRemote): void {
            if (MAINTAINED_OPTIONS.indexOf(sigOption.getString('OPTIONNAME')) === -1) {
                sigOption.delete();
            }
        });
    }
}

/** A new SIGOPTFLAG row does not inherit its keys, and APP only validates once the application is saved. */
function applyFlag(sigOption: psdi.mbo.MboRemote, option: MaximoSignatureOption): void {
    const flagSet = sigOption.getMboSet('SIGOPTFLAG');
    if (!option.flagName) {
        if (!flagSet.isEmpty()) {
            flagSet.deleteAll();
        }
        return;
    }

    let flag = flagSet.moveFirst();
    if (!flag) {
        flag = flagSet.add();
        applyValues(flag, [
            ['APP', sigOption.getString('APP')],
            ['OPTIONNAME', option.optionName]
        ]);
    }
    applyValues(flag, [
        ['FLAGNAME', option.flagName],
        ['VALUE', option.flagValue]
    ]);
}

export interface MaximoSignatureOptionInput {
    optionName: string;
    description?: string | null;
    esigEnabled?: boolean | null;
    alsoGrants?: string | null;
    alsoRevokes?: string | null;
    prerequisite?: string | null;
    visible?: boolean | null;
    flagName?: string | null;
    flagValue?: string | null;
    _retain?: any;
}

export class MaximoSignatureOption {
    static _keys = ['optionName'];

    optionName: string;
    description: string | null = '';
    esigEnabled: boolean | null = false;
    alsoGrants: string | null = '';
    alsoRevokes: string | null = '';
    prerequisite: string | null = '';
    visible: boolean | null = true;
    flagName: string | null = null;
    flagValue: string | null = null;
    _retain: any = [];

    constructor(input: MaximoSignatureOptionInput) {
        requireKeys(MaximoSignatureOption, input, 'signature option');
        this.optionName = input.optionName;

        this.description = valueOrDefault(input.description, this.description);
        this.esigEnabled = booleanOrDefault(input.esigEnabled, this.esigEnabled);
        this.alsoGrants = valueOrDefault(input.alsoGrants, this.alsoGrants);
        this.alsoRevokes = valueOrDefault(input.alsoRevokes, this.alsoRevokes);
        this.prerequisite = valueOrDefault(input.prerequisite, this.prerequisite);
        this.visible = booleanOrDefault(input.visible, this.visible);
        this.flagName = valueOrDefault(input.flagName, this.flagName);
        this.flagValue = valueOrDefault(input.flagValue, this.flagValue);
        this._retain = valueOrDefault(input._retain, this._retain);
    }
}
