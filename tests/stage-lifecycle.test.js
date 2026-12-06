import {expect, test} from '@playwright/test';

import {send} from './sources/events.js';

/**
 * Waits until the cache entry of the given texture reaches the given status.
 * @param {import('@playwright/test').Page} $page The page context.
 * @param {string} $url The texture source.
 * @param {string} $status The expected status.
 * @returns {Promise<void>}
 */
async function waitForEntry($page, $url, $status) {

    await expect.poll(

        () => ($page.evaluate(

            ($parameters) => (window.$getEntry($parameters.$url)?.$status),
            {$url}
        )),
        {

            'intervals': [50],
            'timeout': 10000
        }
    ).toBe($status);
}

/**
 * Waits for one animation frame in the page.
 * @param {import('@playwright/test').Page} $page The page context.
 * @returns {Promise<void>}
 */
async function frame($page) {

    await $page.evaluate(() => (new Promise(($resolve) => {

        window.requestAnimationFrame(() => {

            $resolve();
        });
    })));
}

/**
 * Waits until the engine has rendered at least one frame with a ready texture.
 * @param {import('@playwright/test').Page} $page The page context.
 * @param {string} $url The texture source.
 * @returns {Promise<void>}
 */
async function waitForReady($page, $url) {

    await waitForEntry($page, $url, 'ready');
    await frame($page);
    await frame($page);
}

test.beforeEach(async ({page}) => {

    await page.goto('/sandbox-stage-lifecycle.html');
    await send(page, 'start-lifecycle');
});

test('stage switch releases the previous textures and reloads the new stage textures', async ({page}) => {

    const urlA = await page.evaluate(() => (window.$assets.textureA));
    const urlB = await page.evaluate(() => (window.$assets.textureB));
    const urlMaskA = await page.evaluate(() => (window.$assets.maskA));

    await page.evaluate(($stages) => (window.$preload(window.$stages[$stages])), 'StageA');

    await waitForReady(page, urlA);
    await waitForReady(page, urlMaskA);

    expect(await page.evaluate(($url) => (window.$captureTexture($url)), urlA)).toBe(true);
    expect(await page.evaluate(($url) => (window.$captureTexture($url)), urlMaskA)).toBe(true);

    await page.evaluate(() => {

        window.$go(window.$stages.StageA);
        window.$tick();
    });

    expect(await page.evaluate(($url) => (window.$isCapturedTextureAlive($url)), urlA)).toBe(true);

    await page.evaluate(() => {

        window.$clearRequests();
        window.$go(window.$stages.StageB);
        window.$tick();
    });

    expect(await page.evaluate(($url) => (window.$getEntry($url)), urlA)).toBeUndefined();
    expect(await page.evaluate(($url) => (window.$getEntry($url)), urlMaskA)).toBeUndefined();
    expect(await page.evaluate(($url) => (window.$isCapturedTextureAlive($url)), urlA)).toBe(false);
    expect(await page.evaluate(($url) => (window.$isCapturedTextureAlive($url)), urlMaskA)).toBe(false);

    expect(await page.evaluate(($url) => (window.$fetchCount($url)), urlB)).toBe(1);

    await waitForReady(page, urlB);

    const pixelB = await page.evaluate(() => (window.$readCenter()));
    expect(pixelB).toEqual([40, 90, 230, 255]);

    await page.evaluate(() => {

        window.$clearRequests();
        window.$go(window.$stages.StageA);
        window.$tick();
    });

    expect(await page.evaluate(($url) => (window.$fetchCount($url)), urlA)).toBe(1);

    await waitForReady(page, urlA);

    expect(await page.evaluate(($url) => (window.$isTextureAlive($url)), urlA)).toBe(true);
    expect(await page.evaluate(($url) => (window.$compareCapturedTexture($url)), urlA)).toBe(false);

    const pixelA = await page.evaluate(() => (window.$readCenter()));
    expect(pixelA).toEqual([220, 40, 40, 255]);
});

test('a texture requested several times before completion sends a single network request', async ({page}) => {

    await page.evaluate(() => {

        window.$setHolding(true);
        window.$go(window.$stages.StageShared);
        window.$tick();
    });

    const urlShared = await page.evaluate(() => (window.$assets.textureShared));

    expect(await page.evaluate(($url) => (window.$fetchCount($url)), urlShared)).toBe(1);
    expect(await page.evaluate(($url) => (window.$getEntry($url)?.$status), urlShared)).toBe('loading');

    await page.evaluate(() => {

        window.$tick();
        window.$tick();
        window.$tick();
    });

    expect(await page.evaluate(($url) => (window.$fetchCount($url)), urlShared)).toBe(1);

    await page.evaluate(($url) => (window.$release($url)), urlShared);

    await waitForReady(page, urlShared);

    expect(await page.evaluate(($url) => (window.$fetchCount($url)), urlShared)).toBe(1);

    const pixelShared = await page.evaluate(() => (window.$readCenter()));
    expect(pixelShared).toEqual([30, 200, 90, 255]);
});

test('a loading completed during a stage switch is not written back to the cleared cache', async ({page}) => {

    await page.evaluate(() => {

        window.$setHolding(true);
        window.$go(window.$stages.StageShared);
        window.$tick();
    });

    const urlShared = await page.evaluate(() => (window.$assets.textureShared));

    expect(await page.evaluate(($url) => (window.$getEntry($url)?.$status), urlShared)).toBe('loading');

    await page.evaluate(() => {

        window.$go(window.$stages.StageB);
        window.$tick();
    });

    expect(await page.evaluate(($url) => (window.$getEntry($url)), urlShared)).toBeUndefined();

    await page.evaluate(($url) => (window.$release($url)), urlShared);

    await page.evaluate(() => (new Promise(($resolve) => {

        window.setTimeout($resolve, 250);
    })));

    expect(await page.evaluate(($url) => (window.$getEntry($url)), urlShared)).toBeUndefined();

    await page.evaluate(() => {

        window.$setHolding(false);
        window.$go(window.$stages.StageShared);
        window.$tick();
    });

    expect(await page.evaluate(($url) => (window.$fetchCount($url)), urlShared)).toBe(2);

    await waitForReady(page, urlShared);
    expect(await page.evaluate(($url) => (window.$getEntry($url)?.$status), urlShared)).toBe('ready');

    const pixelShared = await page.evaluate(() => (window.$readCenter()));
    expect(pixelShared).toEqual([30, 200, 90, 255]);
});

test('a preload requested several times before completion sends a single network request', async ({page}) => {

    await page.evaluate(() => {

        window.$setHolding(true);
    });

    const urlA = await page.evaluate(() => (window.$assets.textureA));

    await page.evaluate(() => {

        window.$preload(window.$stages.StageA);
        window.$preload(window.$stages.StageA);
        window.$preload(window.$stages.StageA);
    });

    expect(await page.evaluate(($url) => (window.$fetchCount($url)), urlA)).toBe(1);

    await page.evaluate(() => (window.$releaseAll()));

    await waitForReady(page, urlA);
    expect(await page.evaluate(($url) => (window.$fetchCount($url)), urlA)).toBe(1);
    expect(await page.evaluate(($url) => (window.$getEntry($url)?.$status), urlA)).toBe('ready');
});
