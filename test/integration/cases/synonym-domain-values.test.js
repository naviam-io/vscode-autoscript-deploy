/* eslint-disable no-undef */
/*
 * Proves that several new values of a synonym domain deploy together, with and without
 * _retain: ["synonymDomain"]. A synonym domain cannot be created or deleted, so the case adds its
 * values to one Maximo ships and restores the domain as extracted before it started.
 */
import { assertEquals } from '../harness.js';

const DOMAIN_ID = 'INSPFIELDTYPE';

function valuesOf(domain) {
    return JSON.stringify(domain.synonymDomain.map((value) => value.value + '=' + (value.description || '')).sort());
}

export default {
    name: 'synonym-domain-values',
    run: async (client) => {
        const label = DOMAIN_ID + ' (' + (await client.synonymMap('DOMTYPE')).SYNONYM + ')';
        const original = await client.extract('domains', label);
        const maxValue = original.synonymDomain[0].maxValue;
        const added = (value, description) => ({ value, maxValue, description, defaults: false });
        const deploy = (values, retain) =>
            client.deployConfig({
                domains: [Object.assign({}, original, { synonymDomain: original.synonymDomain.concat(values) }, retain ? { _retain: ['synonymDomain'] } : {})]
            });
        const expect = async (values, message) =>
            assertEquals(valuesOf(await client.extract('domains', label)), valuesOf({ synonymDomain: original.synonymDomain.concat(values) }), message);

        try {
            const first = [added('TESTSYNA', 'Test A'), added('TESTSYNB', 'Test B')];
            await deploy(first);
            await expect(first, 'Every new value is added');

            // TESTSYNA is not declared and survives only because the collection is retained.
            const second = [added('TESTSYNB', 'Test B renamed'), added('TESTSYNC', 'Test C')];
            await deploy(second, true);
            await expect([first[0]].concat(second), 'Retained, updated and new values are all kept');
        } finally {
            await deploy([]);
        }

        await expect([], 'Undeclared values are removed, restoring the domain');
    }
};
