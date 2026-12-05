/* eslint-disable no-undef */
/*
 * Proves that lookup maps are installed, extracted, retained, deleted, and removed with their
 * attribute and their object. Extraction only shows maps of an existing attribute, so removal with
 * the object is proven by recreating the object without maps and finding none. An attribute deleted
 * in an earlier deploy cannot be re-added until the database is configured, so that case only proves
 * the attribute delete succeeds.
 */
import assert from 'node:assert';
import { assertEquals } from '../harness.js';
import { loadFixture } from '../round-trip.js';

const OBJECT = 'NVTEST_LKPOBJ';
const ATTRIBUTE = 'NVTEST_ASSETNUM';
const DELETE = { objects: [{ _delete: true, object: OBJECT }] };

async function findAttribute(client) {
    const extracted = await client.extract('objects', OBJECT);
    if (!extracted) {
        throw new Error('Object ' + OBJECT + ' was not found');
    }

    return (extracted.attributes || []).find((candidate) => candidate.attribute === ATTRIBUTE);
}

async function lookupMaps(client) {
    const attribute = await findAttribute(client);
    if (!attribute) {
        throw new Error('Extracted object has no attribute ' + ATTRIBUTE);
    }

    return attribute.lookupMaps;
}

export default {
    name: 'object-lookup-maps',
    run: async (client) => {
        const fixture = loadFixture('object-lookup-maps');

        await client.deployConfig(DELETE);
        assertEquals(await client.extract('objects', OBJECT), null, 'Object ' + OBJECT + ' left over from an earlier run');

        try {
            await client.deployConfig(fixture.productV1);
            assert.deepStrictEqual(await lookupMaps(client), fixture.productV1.objects[0].attributes[2].lookupMaps, 'First deploy installs the lookup maps');

            await client.deployConfig(fixture.customerEdit);
            await client.deployConfig(fixture.productV2);
            assert.deepStrictEqual(
                await lookupMaps(client),
                [{ targetAttribute: 'NVTEST_ASSETNUM', sourceObject: 'ASSET', sourceKey: 'ASSETNUM', sequence: 5, allowNull: true }],
                'Redeploy keeps the customer allowNull, follows the product sequence and deletes the removed lookup map'
            );

            await client.deployConfig(fixture.deleteAttribute);
            assertEquals(await findAttribute(client), undefined, 'Deleting an attribute with lookup maps succeeds');

            await client.deployConfig(DELETE);
            await client.deployConfig(fixture.productV1);
            await client.deployConfig(DELETE);
            await client.deployConfig(fixture.withoutLookupMaps);
            assertEquals(await lookupMaps(client), undefined, 'Deleting the object deletes its lookup maps');
        } finally {
            await client.deployConfig(DELETE);
        }

        assertEquals(await client.extract('objects', OBJECT), null, 'Extract of object "' + OBJECT + '" after delete');
    }
};
