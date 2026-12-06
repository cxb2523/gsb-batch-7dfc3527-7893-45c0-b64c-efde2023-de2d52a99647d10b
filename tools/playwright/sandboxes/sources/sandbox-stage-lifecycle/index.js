import {Engine, FACTORIES, Mask, Sprite, Vector2} from '@theatrejs/theatrejs';

import maskA from './assets/mask-a.png';
import textureA from './assets/texture-a.png';
import textureB from './assets/texture-b.png';
import textureShared from './assets/texture-shared.png';

/**
 * Stores the native fetch method.
 * @type {typeof fetch}
 */
const fetchNative = window.fetch.bind(window);

/**
 * Stores the waiting handlers of the held requests (grouped by url).
 * @type {Map<string, Array<() => void>>}
 */
const $hold = new Map();

/**
 * Stores the number of network requests per url.
 * @type {Record<string, number>}
 */
const $requests = {};

/**
 * Stores the holding status of the fetch requests.
 * @type {boolean}
 */
let $holding = false;

/**
 * Stores the captured textures (kept in-page as real WebGLTexture references).
 * @type {Map<string, WebGLTexture>}
 */
const $capturedTextures = new Map();

/**
 * Stores the current engine.
 * @type {Engine}
 */
let engine;

window.fetch = ($url) => {

    const url = String($url);

    $requests[url] = ($requests[url] || 0) + 1;

    if ($holding === false) {

        return fetchNative(url);
    }

    return new Promise(($resolve) => {

        if ($hold.has(url) === false) {

            $hold.set(url, []);
        }

        $hold.get(url).push(() => {

            $resolve(fetchNative(url));
        });
    });
};

class ActorA extends FACTORIES.ActorWithPreloadables([FACTORIES.PreloadableTexture(textureA)]) {

    onCreate() {

        this.setSprite(new Sprite({

            $sizeTarget: new Vector2(16, 16),
            $texture: textureA
        }));
    }
}

class ActorB extends FACTORIES.ActorWithPreloadables([FACTORIES.PreloadableTexture(textureB)]) {

    onCreate() {

        this.setSprite(new Sprite({

            $sizeTarget: new Vector2(16, 16),
            $texture: textureB
        }));
    }
}

class ActorShared extends FACTORIES.ActorWithPreloadables([]) {

    onCreate() {

        this.setSprite(new Sprite({

            $sizeTarget: new Vector2(16, 16),
            $texture: textureShared
        }));
    }
}

class StageA extends FACTORIES.StageWithPreloadables([ActorA, FACTORIES.PreloadableTexture(maskA)]) {

    onCreate() {

        this.setMask('mask-a', new Mask(new Sprite({

            $sizeTarget: new Vector2(16, 16),
            $texture: maskA
        })));

        const actor = this.createActor(ActorA);
        actor.attachMask('mask-a');
    }
}

class StageB extends FACTORIES.StageWithPreloadables([ActorB]) {

    onCreate() {

        this.createActor(ActorB);
    }
}

class StageShared extends FACTORIES.StageWithPreloadables([]) {

    onCreate() {

        this.createActor(ActorShared);
        this.createActor(ActorShared);
        this.createActor(ActorShared);
    }
}

window.$assets = {

    maskA,
    textureA,
    textureB,
    textureShared
};

window.$stages = {

    StageA,
    StageB,
    StageShared
};

window.$clearRequests = () => {

    Object.keys($requests).forEach(($url) => {

        delete $requests[$url];
    });
};

window.$createEngine = () => {

    engine = new Engine({$framing: new Vector2(64, 48)});
    engine.initiate(60);

    return engine;
};

window.$fetchCount = ($url) => ($requests[$url] || 0);

window.$captureTexture = ($url) => {

    const entry = engine.$systemRender.$cacheTextures.get($url);

    if (typeof entry === 'undefined' || entry.$status !== 'ready') {

        return false;
    }

    $capturedTextures.set($url, entry.$texture);

    try {

        return engine.$systemRender.$context.isTexture(entry.$texture) === true;
    }
    catch {

        return false;
    }
};

window.$compareCapturedTexture = ($url) => {

    const captured = $capturedTextures.get($url);
    const entry = engine.$systemRender.$cacheTextures.get($url);

    if (typeof captured === 'undefined' || typeof entry === 'undefined') {

        return false;
    }

    return entry.$texture === captured;
};

window.$getEntry = ($url) => {

    const entry = engine.$systemRender.$cacheTextures.get($url);

    if (typeof entry === 'undefined') {

        return undefined;
    }

    return {

        $status: entry.$status
    };
};

window.$go = ($stage) => {

    engine.createStage($stage);
};

window.$isCapturedTextureAlive = ($url) => {

    const captured = $capturedTextures.get($url);

    if (typeof captured === 'undefined') {

        return false;
    }

    try {

        return engine.$systemRender.$context.isTexture(captured) === true;
    }
    catch {

        return false;
    }
};

window.$isTextureAlive = ($url) => {

    const entry = engine.$systemRender.$cacheTextures.get($url);

    if (typeof entry === 'undefined' || entry.$status !== 'ready') {

        return false;
    }

    try {

        return engine.$systemRender.$context.isTexture(entry.$texture) === true;
    }
    catch {

        return false;
    }
};

window.$preload = ($preloadable) => (engine.preload($preloadable));

window.$readCenter = () => {

    engine.tick(16);

    const context = engine.$systemRender.$context;
    const pixel = new Uint8Array(4);

    context.readPixels(

        Math.floor(engine.$systemRender.$canvas.width / 2),
        Math.floor(engine.$systemRender.$canvas.height / 2),
        1,
        1,
        context.RGBA,
        context.UNSIGNED_BYTE,
        pixel
    );

    return Array.from(pixel);
};

window.$release = ($url) => {

    const handlers = $hold.get($url) || [];

    handlers.forEach(($handler) => {

        $handler();
    });

    $hold.delete($url);
};

window.$releaseAll = () => {

    Array.from($hold.keys()).forEach(($url) => {

        window.$release($url);
    });
};

window.$setHolding = ($value) => {

    $holding = $value === true;
};

window.$tick = () => {

    engine.tick(16);
};

window.addEventListener('start-lifecycle', () => {

    window.$createEngine();
}, {'once': true});
