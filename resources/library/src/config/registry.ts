import { SummaryItem } from '../core/util';
import { ScriptError } from '../http/router';
import * as actions from './actions';
import * as applications from './applications';
import * as conditions from './conditions';
import * as cronTasks from './cron-tasks';
import * as domains from './domains';
import * as endPoints from './end-points';
import * as enterpriseServices from './enterprise-services';
import * as escalations from './escalations';
import * as externalSystems from './external-systems';
import * as integrationObjects from './integration-objects';
import * as loggers from './loggers';
import * as messages from './messages';
import * as objects from './objects';
import * as presentations from './presentations';
import * as properties from './properties';
import * as publishChannels from './publish-channels';
import * as queries from './queries';
import * as securityGroups from './security-groups';
import * as serviceAuthorizations from './service-authorizations';
import * as variables from './variables';

export type DeployHandler = {
    model: new (input: any) => any;
    process: (record: any) => void;
    prepare?: (records: any[]) => void;
};

export type SnapshotProbe = {
    objectName: string;
    model: new (input: any) => any;
};

export type ConfigExtractor = {
    list: () => SummaryItem[];
    extract?: (id: string | number) => Record<string, any> | null;
};

type ConfigModule = {
    SNAPSHOT_OBJECT?: string;
    process: (record: any) => void;
    prepare?: (records: any[]) => void;
    list: () => SummaryItem[];
    extract?: (id: string | number) => Record<string, any> | null;
};

type ConfigRegistryEntry = DeployHandler & {
    key: string;
    snapshotObject?: string;
    list: () => SummaryItem[];
    extract?: (id: string | number) => Record<string, any> | null;
};

function entry(key: string, mod: ConfigModule, model: new (input: any) => any): ConfigRegistryEntry {
    return { key: key, snapshotObject: mod.SNAPSHOT_OBJECT, model: model, process: mod.process, prepare: mod.prepare, list: mod.list, extract: mod.extract };
}

const CONFIG_TYPES: ConfigRegistryEntry[] = [
    entry('properties', properties, properties.MaximoProperty),
    entry('messages', messages, messages.MaximoMessage),
    entry('loggers', loggers, loggers.MaximoLogger),
    entry('domains', domains, domains.MaximoDomain),
    entry('cronTasks', cronTasks, cronTasks.MaximoCronTask),
    entry('integrationObjects', integrationObjects, integrationObjects.MaximoIntegrationObject),
    entry('applications', applications, applications.MaximoApplication),
    entry('serviceAuthorizations', serviceAuthorizations, serviceAuthorizations.MaximoServiceAuthorization),
    entry('securityGroups', securityGroups, securityGroups.MaximoSecurityGroup),
    entry('actions', actions, actions.MaximoAction),
    entry('escalations', escalations, escalations.MaximoEscalation),
    entry('queries', queries, queries.MaximoQuery),
    entry('variables', variables, variables.MaximoVariable),
    entry('conditions', conditions, conditions.MaximoCondition),
    entry('endPoints', endPoints, endPoints.MaximoEndPoint),
    entry('publishChannels', publishChannels, publishChannels.MaximoPublishChannel),
    entry('enterpriseServices', enterpriseServices, enterpriseServices.MaximoEnterpriseService),
    entry('externalSystems', externalSystems, externalSystems.MaximoExternalSystem),
    entry('objects', objects, objects.MaximoObject),
    entry('presentations', presentations, presentations.MaximoPresentation)
];

const deployHandlersByKey: Record<string, DeployHandler> = {};
const snapshotProbesByKey: Record<string, SnapshotProbe> = {};
const extractorsByLowerKey: Record<string, ConfigExtractor> = {};

CONFIG_TYPES.forEach(function (entry: ConfigRegistryEntry): void {
    deployHandlersByKey[entry.key] = {
        model: entry.model,
        process: entry.process,
        prepare: entry.prepare
    };
    if (entry.snapshotObject) {
        snapshotProbesByKey[entry.key] = {
            objectName: entry.snapshotObject,
            model: entry.model
        };
    }
    extractorsByLowerKey[entry.key.toLowerCase()] = {
        list: entry.list,
        extract: entry.extract
    };
});

export function deployHandlers(): Record<string, DeployHandler> {
    return deployHandlersByKey;
}

export function snapshotProbes(): Record<string, SnapshotProbe> {
    return snapshotProbesByKey;
}

export function configExtractor(type: string): ConfigExtractor {
    const key = String(type || '').toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(extractorsByLowerKey, key)) {
        throw new ScriptError('unknown_type', 'Unsupported configuration object type: ' + String(type));
    }
    return extractorsByLowerKey[key];
}

export function listConfigObjects(type: string): SummaryItem[] {
    return configExtractor(type).list();
}

export function extractConfigObject(type: string, id: string | number): Record<string, any> | null {
    const extract = configExtractor(type).extract;
    if (!extract) {
        throw new ScriptError('unknown_type', 'Unsupported configuration object type: ' + String(type));
    }
    const found = extract(id);
    return typeof found === 'undefined' ? null : found;
}
