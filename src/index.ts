import { Application } from './common/Application';
import { AsyncLoadTestApplication } from './demo/AsyncLoadTestApplication';
import { BasicWebGLApplication } from './demo/BasicWebGLApplication';
import { CoordSystemApplication } from './demo/CoordSystemApplication';
import { Doom3Application } from './demo/Doom3Application';
import { MD5SkinedMeshApplication } from './demo/MD5SkinedMeshApplication';
import { MeshBuilderApplication } from './demo/MeshBuilderApplication';
import { Q3BspApplication } from './demo/Q3BspApplication';
import { RotatingCubeApplication } from './demo/RotatingCubeApplication';

// 获得HTMLSelectElement对象，用来切换要运行的Application
const select: HTMLSelectElement = document.getElementById('select') as HTMLSelectElement;

// 获取用于获得webgl上下文对象的HTMLCanvasElement元素
const canvas: HTMLCanvasElement | null = document.getElementById(
    'webgl',
) as HTMLCanvasElement;

const demoApplicationsMapper = {
    '第3章: RotatingCubeApplication': RotatingCubeApplication,
    '第3章: AsyncLoadTestApplication': AsyncLoadTestApplication,
    '第4章: BasicWebGLApplication': BasicWebGLApplication,
    '第7章: MeshBuilderApplication': MeshBuilderApplication,
    '第7章: CoordSystemApplication': CoordSystemApplication,
    '第8章: Q3BspApplication': Q3BspApplication,
    '第9章: Doom3Application': Doom3Application,
    '第10章: MD5SkinedMeshApplication': MD5SkinedMeshApplication,
} as const;

function createText(tagName: string): Text {
    const elem: HTMLSpanElement = document.getElementById(tagName) as HTMLSpanElement;
    const text: Text = document.createTextNode('');
    elem.appendChild(text);
    return text;
}

const [fps, tris, verts]: Text[] = ['fps', 'tris', 'verts'].map((value) =>
    createText(value),
);

function frameCallback(app: Application): void {
    fps.nodeValue = String(app.fps.toFixed(0));
    tris.nodeValue = '0';
    verts.nodeValue = '0';
}

type demoApplicationNameType = keyof typeof demoApplicationsMapper;

Object.keys(demoApplicationsMapper).forEach((key) =>
    select.options.add(new Option(key, key)),
);

/** 当前正在运行的 Application，切换下拉框时先停止旧实例的动画循环，避免两个渲染循环同时操作同一个 canvas */
let activeApp: Application | null = null;

select.onchange = () => {
    const appName = select.value as demoApplicationNameType;
    activeApp?.stop();
    // need2d 的演示（如 CoordSystemApplication）会在 canvas 父容器中追加一个 2D 覆盖画布，
    // 切换演示时将其移除，避免上一个演示最后一帧的 2D 文字残留在新演示画面上
    const container = canvas.parentElement;
    container
        ?.querySelectorAll('canvas:not(#webgl)')
        .forEach((overlay) => overlay.remove());
    const app: Application = new demoApplicationsMapper[appName](canvas);
    runApplication(app);
};

const runApplication = (
    app: Application | (new (canvas: HTMLCanvasElement) => Application),
) => {
    if (typeof app === 'function') {
        app = new app(canvas);
    }
    activeApp = app;
    app.frameCallback = frameCallback;
    app.run();
};

// 本任务的目标演示为第7章 MeshBuilderApplication（颜色场景 / 多视口纹理场景切换）
select.value = '第7章: MeshBuilderApplication';
runApplication(MeshBuilderApplication);
// runApplication(RotatingCubeApplication);
// runApplication(AsyncLoadTestApplication);
// runApplication(BasicWebGLApplication);
// runApplication(CoordSystemApplication);
// runApplication(Q3BspApplication);
// runApplication(Doom3Application);
// runApplication(MD5SkinedMeshApplication);
