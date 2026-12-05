/*
 * Extracts presentation changes against a baseline and deploys them back: changing ACTION with the
 * presentations fixture, extracting the difference from the screen before, removing the change and
 * deploying what was extracted must give the same screen again.
 */
import { assertEquals } from '../harness.js';
import { loadFixture } from '../round-trip.js';
import { CONFIGURATION_TYPES } from '../../../src/core/extract/extract-configuration.js';
import { diffPresentation, parsePresentation } from '../../../src/core/extract/presentation-diff.js';

const APP = 'ACTION';
const TYPE = CONFIGURATION_TYPES.find((type) => type.group === 'presentations');

export default {
    name: 'presentation-extract',
    run: async (client) => {
        const fixture = loadFixture('presentations');
        const screen = async () => parsePresentation(await client.extractScreen(APP));
        const extract = (baseline) => TYPE.fetch({ getScreen: async (app) => ({ presentation: await client.extractScreen(app) }) }, { label: APP }, baseline);

        await client.deployConfig(fixture.removeDialog);
        const baseline = await screen();
        assertEquals(await extract(baseline), null, 'An unchanged screen has no changes');

        try {
            client.log('  step: extract');
            await client.deployConfig(fixture.add);
            await client.deployConfig(fixture.modifyAndMove);
            const changed = await screen();
            const extracted = await extract(baseline);
            assertEquals(extracted.app, APP, 'The changes are for the application');

            client.log('  step: deploy what was extracted');
            await client.deployConfig(fixture.removeDialog);
            assertEquals(diffPresentation(baseline, await screen()).length, 0, 'Removing the dialog restores the baseline');
            await client.deployConfig({ presentations: [extracted] });
            assertEquals(JSON.stringify(diffPresentation(changed, await screen())), '[]', 'Deploying the extracted changes gives the changed screen');
        } finally {
            await client.deployConfig(fixture.removeDialog);
        }

        assertEquals(diffPresentation(baseline, await screen()).length, 0, 'The screen is back to the baseline');
    }
};
