import { mat4, vec3 } from '@tlaukkan/tsm';
import { CanvasKeyBoardEvent } from '../common/Application';
import { EAxisType } from '../common/math/MathHelper';
import { mat4Adapter } from '../common/math/tsmAdapter';
import { CameraApplication } from '../lib/CameraApplication';
import { DrawHelper } from '../lib/DrawHelper';
import { GLAttribState } from '../webgl/WebGLAttribState';
import { GLCoordSystem } from '../webgl/WebGLCoordSystem';
import { EVertexLayout, GLMeshBuilder } from '../webgl/WebGLMesh';
import { GLProgram } from '../webgl/WebGLProgram';
import { GLProgramCache } from '../webgl/WebGLProgramCache';
import { GLTexture } from '../webgl/WebGLTexture';
import { GLTextureCache } from '../webgl/WebGLTextureCache';

export class MeshBuilderApplication extends CameraApplication {
    /** 颜色着色器 */
    colorShader: GLProgram;
    /** 纹理着色器 */
    textureShader: GLProgram;
    /** 纹理着色器所使用的纹理对象 */
    texture: GLTexture;

    /** 使用`EVertexLayout.INTERLEAVED`存储顶点数据的基于颜色着色器的`GLMeshBuilder`对象 */
    builder0: GLMeshBuilder;
    /** 使用`EVertexLayout.SEQUENCED`存储顶点数据的基于颜色着色器的`GLMeshBuilder`对象 */
    builder1: GLMeshBuilder;
    /** 使用EVertexLayout.SEPARATED存储顶点数据的基于颜色着色器的`GLMeshBuilder`对象 */
    builder2: GLMeshBuilder;

    /**
     * 使用`EVertexLayout.INTERLEAVED`存储顶点数据的基于纹理着色器的`GLMeshBuilder`对象。
     * 纹理构建器在首次按 2 进入纹理场景时才创建，之后在 1/2 反复切换中复用，离开场景时不销毁。
     */
    tbuilder0: GLMeshBuilder | null = null;
    /** 使用`EVertexLayout.SEQUENCED`存储顶点数据的基于纹理着色器的`GLMeshBuilder`对象 */
    tbuilder1: GLMeshBuilder | null = null;
    /** 使用`EVertexLayout.SEPARATED`存储顶点数据的基于纹理着色器的`GLMeshBuilder`对象 */
    tbuilder2: GLMeshBuilder | null = null;
    /**
     * 纹理视口中绘制 RGB 坐标轴辅助线专用的颜色构建器。
     * 坐标轴是带顶点颜色的线段，必须由颜色着色器 + POSITION|COLOR 布局的构建器绘制；
     * 它属于纹理模式自己的资源集合，绝不复用颜色场景的 builder0/1/2，
     * 从而保证每次绘制时构建器的顶点属性布局与当前绑定的着色器一致。
     */
    taxisBuilder: GLMeshBuilder | null = null;

    /** 用来更新旋转角度 */
    angle: number = 0;
    /** 用于多视口渲染使用的`GLCoordSystem`对象 */
    coords: GLCoordSystem[];

    /** 用于切换页面1和页面2的绘制函数，类型是一个函数 */
    currentDrawMethod: () => void;

    private cubeTexCoords: number[] = [
        ...[0, 0.5, 0.5, 0.5, 0.5, 1, 0, 1], // 0区映射到立方体的前面
        ...[0.5, 0.5, 1, 0.5, 1, 1, 0.5, 1], // 1区映射到立方体的右面
        ...[0, 0, 0.5, 0, 0.5, 0.5, 0, 0.5], // 2区映射到立方体的后面
        ...[0.5, 0, 1, 0, 1, 0.5, 0.5, 0.5], // 3区映射到立方体的左面
        ...[0.25, 0.25, 0.75, 0.25, 0.75, 0.75, 0.25, 0.75], // 4区映射到立方体的上面
        ...[0, 0, 1, 0, 1, 1, 0, 1], // 整个贴图映射到立方体的下面
    ];

    constructor(canvas: HTMLCanvasElement) {
        super(canvas);
        // 使用default纹理和着色器
        this.texture = GLTextureCache.instance.getMust('default');
        this.colorShader = GLProgramCache.instance.getMust('color');
        this.textureShader = GLProgramCache.instance.getMust('texture');
        // 创建不同EVertexLayout的颜色着色器（颜色场景启动时就需要，因此在构造函数中创建）
        this.builder0 = new GLMeshBuilder(
            this.gl,
            GLAttribState.POSITION_BIT | GLAttribState.COLOR_BIT,
            this.colorShader,
            null,
            EVertexLayout.INTERLEAVED,
        );
        this.builder1 = new GLMeshBuilder(
            this.gl,
            GLAttribState.POSITION_BIT | GLAttribState.COLOR_BIT,
            this.colorShader,
            null,
            EVertexLayout.SEQUENCED,
        );
        this.builder2 = new GLMeshBuilder(
            this.gl,
            GLAttribState.POSITION_BIT | GLAttribState.COLOR_BIT,
            this.colorShader,
            null,
            EVertexLayout.SEPARATED,
        );
        // 可以随便该行列数量，用于多视口渲染使用
        this.coords = GLCoordSystem.makeViewportCoordSystems(
            this.canvas.width,
            this.canvas.height,
            2,
            3,
        );
        this.camera.z = 4; // 调整摄像机位置
        // 初始化时指向页面1的绘图函数
        this.currentDrawMethod = this.drawByMatrixWithColorShader;
    }

    /**
     * 首次进入多视口纹理场景时才创建纹理模式的全部构建器，创建后一直复用。
     * 离开纹理场景（按 1）时不销毁任何对象，切回颜色场景后颜色构建器仍可正常绘制。
     */
    private ensureTextureBuilders(): void {
        if (this.tbuilder0 !== null) {
            return;
        }
        // 创建不同EVertexLayout的纹理着色器构建器
        this.tbuilder0 = new GLMeshBuilder(
            this.gl,
            GLAttribState.POSITION_BIT | GLAttribState.TEXCOORD_BIT,
            this.textureShader,
            this.texture.texture,
            EVertexLayout.INTERLEAVED,
        );
        this.tbuilder1 = new GLMeshBuilder(
            this.gl,
            GLAttribState.POSITION_BIT | GLAttribState.TEXCOORD_BIT,
            this.textureShader,
            this.texture.texture,
            EVertexLayout.SEQUENCED,
        );
        this.tbuilder2 = new GLMeshBuilder(
            this.gl,
            GLAttribState.POSITION_BIT | GLAttribState.TEXCOORD_BIT,
            this.textureShader,
            this.texture.texture,
            EVertexLayout.SEPARATED,
        );
        // 纹理视口内的坐标轴辅助线使用纹理模式私有的颜色构建器绘制
        this.taxisBuilder = new GLMeshBuilder(
            this.gl,
            GLAttribState.POSITION_BIT | GLAttribState.COLOR_BIT,
            this.colorShader,
            null,
            EVertexLayout.INTERLEAVED,
        );
    }

    /**
     * 将`GLCoordSystem`中的视口数据同时设置到 `gl.viewport` 与 `gl.scissor`。
     * `GLHelper.setDefaultState` 已经开启了 `SCISSOR_TEST`，因此每个视口的清屏与绘制
     * 都会被裁剪在自己的矩形范围内，不会再出现某个视口的 clear 清掉其它视口内容的问题。
     */
    private applyCoordViewport(coord: GLCoordSystem): void {
        const v: number[] = coord.viewport;
        this.camera.setViewport(v[0], v[1], v[2], v[3]);
        this.gl.scissor(v[0], v[1], v[2], v[3]);
    }

    /** 恢复覆盖整个 canvas 的 viewport 与 scissor，避免沿用上一场景最后一个视口的裁剪范围 */
    private applyFullViewport(): void {
        this.camera.setViewport(0, 0, this.canvas.width, this.canvas.height);
        this.gl.scissor(0, 0, this.canvas.width, this.canvas.height);
    }

    /** 切换渲染模式前清理上一模式残留的矩阵栈与裁剪状态 */
    private resetModeState(): void {
        this.matStack.reset();
        this.applyFullViewport();
    }

    /** @override */
    update(elapsedMsec: number, intervalSec: number): void {
        // 每帧旋转1度
        this.angle += 1;
        // 调用基类方法，这样就能让摄像机进行更新
        super.update(elapsedMsec, intervalSec);
    }

    /** @override */
    render(): void {
        // 调用的的currentDrawMethod这个回调函数，该函数指向当前要渲染的页面方法
        this.currentDrawMethod();
    }

    drawByMatrixWithColorShader(): void {
        // 颜色场景独占整个 canvas：同时重置 viewport 与 scissor 为全屏，
        // 保证从纹理多视口场景切回时不会残留最后一个视口的裁剪范围
        this.applyFullViewport();
        // 使用cleartColor方法设置当前颜色缓冲区背景色是什么颜色
        this.gl.clearColor(0.8, 0.8, 0.8, 1);
        // 调用clear清屏操作
        this.gl.clear(this.gl.COLOR_BUFFER_BIT | this.gl.DEPTH_BUFFER_BIT);
        // 关闭三角形背面剔除功能，这是因为在初始化是，我们是开启了该功能
        // 但是由于我们下面会渲染三角形和四边形这两个2d形体，所以要关闭，否则不会显示三角形或四边形的背面部分
        this.gl.disable(this.gl.CULL_FACE);

        // EVertexLayout.INTERLEAVED 顶点存储格式绘制绕z轴旋转的三角形
        this.matStack.pushMatrix();
        {
            this.matStack.translate(new vec3([-1.5, 0, 0])); // 将坐标系左移1.5个单位（右移为正，左移负为负)
            this.matStack.rotate(this.angle, vec3.forward); // 绕着Z轴每帧旋转this.angle数量，单位为度而不是弧度
            // 合成model-view-projection矩阵，存储到mat4的静态变量中，减少内存的重新分配
            mat4.product(
                this.camera.viewProjectionMatrix,
                this.matStack.modelViewMatrix,
                mat4Adapter.m0,
            );
            this.builder0.begin(this.gl.TRIANGLES); // 在使用GLMeshBuilder时，必须要调用beging方法
            this.builder0.color(1, 0, 0).vertex(-0.5, 0, 0); // 顶点0为红色  左
            this.builder0.color(0, 1, 0).vertex(0.5, 0, 0); // 顶点1为绿色  右
            this.builder0.color(0, 0, 1).vertex(0, 0.5, 0); // 顶点2为蓝色  上
            this.builder0.end(mat4Adapter.m0); // 在使用GLMeshBuilder时，必须要调用end方法进行真正的绘制提交命令
            this.matStack.popMatrix(); // 矩阵出堆栈
            DrawHelper.drawCoordSystem(
                this.builder0,
                mat4Adapter.m0,
                EAxisType.NONE,
                0.8,
            );
        }

        // EVertexLayout.SEQUENCED 顶点存储格式绘制绘制绕y轴旋转的四边形
        this.matStack.pushMatrix(); // 矩阵堆栈进栈
        {
            this.matStack.rotate(this.angle, vec3.up); // 在窗口中心绘制，因此不需要平移，只需要旋转
            // 合成model-view-projection矩阵，存储到mat4的静态变量中，减少内存的重新分配
            mat4.product(
                this.camera.viewProjectionMatrix,
                this.matStack.modelViewMatrix,
                mat4Adapter.m0,
            );
            this.builder1.begin(this.gl.TRIANGLE_FAN); // 注意这里我们使用TRIANGLE_FAN图元而不是TRIANGLES图元绘制
            this.builder1.color(1, 0, 0).vertex(-0.5, 0, 0); // 顶点0为红色  左下
            this.builder1.color(0, 1, 0).vertex(0.5, 0, 0); // 顶点1为绿色  右下
            this.builder1.color(0, 0, 1).vertex(0.5, 0.5, 0); // 顶点2为蓝色  右上
            this.builder1.color(1, 1, 0).vertex(-0.5, 0.5, 0); // 顶点3为黄色 左上
            this.builder1.end(mat4Adapter.m0); // 向GPU提交绘制命令
            this.matStack.popMatrix(); // 矩阵出堆栈
            DrawHelper.drawCoordSystem(
                this.builder1,
                mat4Adapter.m0,
                EAxisType.NONE,
                0.8,
            );
        }

        // EVertexLayout.SEPARATED 顶点存储格式绘制绘制绕[1, 1, 1]轴转转的立方体
        this.matStack.pushMatrix(); // 矩阵堆栈进栈
        {
            this.matStack.translate(new vec3([1.5, 0, 0])); // 将坐标系右移1.5个单位（右移为正，左移为负)
            this.matStack.rotate(-this.angle, new vec3([1, 1, 1]).normalize()); // 绕[1, 1, 1]轴旋转，主要轴调用normalize方法进行单位化
            // 合成model-view-projection矩阵，存储到mat4的静态变量中，减少内存的重新分配
            mat4.product(
                this.camera.viewProjectionMatrix,
                this.matStack.modelViewMatrix,
                mat4Adapter.m0,
            );
            DrawHelper.drawWireFrameCubeBox(this.builder2, mat4Adapter.m0, 0.2); // 调用DrawHelper类的静态drawWireFrameCubeBox方法
            this.matStack.popMatrix(); // 矩阵出堆栈
            DrawHelper.drawCoordSystem(
                this.builder2,
                mat4Adapter.m0,
                EAxisType.NONE,
                0.8,
            );
        }
        // 恢复三角形背面剔除功能
        this.gl.enable(this.gl.CULL_FACE);
    }

    drawByMultiViewportsWithTextureShader(): void {
        // 纹理构建器在首次进入本场景时创建，之后复用
        this.ensureTextureBuilders();
        const tb0: GLMeshBuilder = this.tbuilder0!;
        const tb1: GLMeshBuilder = this.tbuilder1!;
        const axisBuilder: GLMeshBuilder = this.taxisBuilder!;

        // 纹理场景同样会绘制三角形/四边形等2D形体，关闭背面剔除避免朝向翻转时被裁剪
        this.gl.disable(this.gl.CULL_FACE);

        // viewport0（左下）：INTERLEAVED 纹理构建器绘制绕 Z 轴旋转的纹理三角形
        this.applyCoordViewport(this.coords[0]);
        this.gl.clearColor(0.0, 0.0, 0.0, 1);
        this.gl.clear(this.gl.COLOR_BUFFER_BIT | this.gl.DEPTH_BUFFER_BIT);
        this.matStack.pushMatrix();
        {
            this.matStack.rotate(this.angle, vec3.forward);
            mat4.product(
                this.camera.viewProjectionMatrix,
                this.matStack.modelViewMatrix,
                mat4Adapter.m0,
            );
            tb0.begin(this.gl.TRIANGLES);
            tb0.texcoord(0, 0).vertex(-1, 0, 0);
            tb0.texcoord(1, 0).vertex(1, 0, 0);
            tb0.texcoord(0.5, 0.5).vertex(0, 1, 0);
            tb0.end(mat4Adapter.m0);
            this.matStack.popMatrix();
            // 坐标轴使用纹理模式私有的颜色构建器，保证 RGB 轴色且属性布局与颜色着色器匹配
            DrawHelper.drawCoordSystem(axisBuilder, mat4Adapter.m0, EAxisType.NONE, 1.5);
        }

        // viewport1（左上）：SEQUENCED 纹理构建器绘制绕 Z 轴反向旋转的纹理四边形
        this.applyCoordViewport(this.coords[1]);
        this.gl.clearColor(0.18, 0.18, 0.18, 1);
        this.gl.clear(this.gl.COLOR_BUFFER_BIT | this.gl.DEPTH_BUFFER_BIT);
        this.matStack.pushMatrix();
        {
            tb1.begin(this.gl.TRIANGLE_FAN);
            this.matStack.rotate(-this.angle, vec3.forward);
            mat4.product(
                this.camera.viewProjectionMatrix,
                this.matStack.modelViewMatrix,
                mat4Adapter.m0,
            );
            tb1.texcoord(0, 0).vertex(-1, -0.5, 0);
            tb1.texcoord(1, 0).vertex(1, -0.5, 0);
            tb1.texcoord(1, 1).vertex(1, 0.5, 0);
            tb1.texcoord(0, 1).vertex(-1, 0.5, 0);
            tb1.end(mat4Adapter.m0);
            this.matStack.popMatrix();
            DrawHelper.drawCoordSystem(axisBuilder, mat4Adapter.m0, EAxisType.NONE, 1.5);
        }

        // viewport2（中下）：绕 Y 轴旋转、使用 cubeTexCoords 的纹理立方体
        this.applyCoordViewport(this.coords[2]);
        this.gl.clearColor(0.12, 0.12, 0.12, 1);
        this.gl.clear(this.gl.COLOR_BUFFER_BIT | this.gl.DEPTH_BUFFER_BIT);
        this.matStack.pushMatrix();
        {
            this.matStack.rotate(this.angle, vec3.up);
            mat4.product(
                this.camera.viewProjectionMatrix,
                this.matStack.modelViewMatrix,
                mat4Adapter.m0,
            );
            DrawHelper.drawTextureCubeBox(tb0, mat4Adapter.m0, 0.5, this.cubeTexCoords);
            this.matStack.popMatrix();
            DrawHelper.drawCoordSystem(axisBuilder, mat4Adapter.m0, EAxisType.NONE, 1.5);
        }

        // viewport3（中上）：绕 X 轴旋转、使用 cubeTexCoords 的纹理立方体（白色背景）
        this.applyCoordViewport(this.coords[3]);
        this.gl.clearColor(1.0, 1.0, 1.0, 1);
        this.gl.clear(this.gl.COLOR_BUFFER_BIT | this.gl.DEPTH_BUFFER_BIT);
        this.matStack.pushMatrix();
        {
            this.matStack.rotate(this.angle, vec3.right);
            mat4.product(
                this.camera.viewProjectionMatrix,
                this.matStack.modelViewMatrix,
                mat4Adapter.m0,
            );
            DrawHelper.drawTextureCubeBox(tb1, mat4Adapter.m0, 0.5, this.cubeTexCoords);
            this.matStack.popMatrix();
            DrawHelper.drawCoordSystem(axisBuilder, mat4Adapter.m0, EAxisType.NONE, 1.5);
        }

        // viewport4（右下）：绕 Z 轴旋转、使用 cubeTexCoords 的纹理立方体（黑色背景）
        this.applyCoordViewport(this.coords[4]);
        this.gl.clearColor(0.0, 0.0, 0.0, 1);
        this.gl.clear(this.gl.COLOR_BUFFER_BIT | this.gl.DEPTH_BUFFER_BIT);
        this.matStack.pushMatrix();
        {
            this.matStack.rotate(this.angle, vec3.forward);
            mat4.product(
                this.camera.viewProjectionMatrix,
                this.matStack.modelViewMatrix,
                mat4Adapter.m0,
            );
            DrawHelper.drawTextureCubeBox(tb0, mat4Adapter.m0, 0.5, this.cubeTexCoords);
            this.matStack.popMatrix();
            DrawHelper.drawCoordSystem(axisBuilder, mat4Adapter.m0, EAxisType.NONE, 1.5);
        }

        // viewport5（右上）：绕 [1,1,1] 轴旋转、使用默认贴图坐标的纹理立方体
        this.applyCoordViewport(this.coords[5]);
        this.gl.clearColor(0.18, 0.18, 0.18, 1);
        this.gl.clear(this.gl.COLOR_BUFFER_BIT | this.gl.DEPTH_BUFFER_BIT);
        this.matStack.pushMatrix();
        {
            this.matStack.rotate(this.angle, new vec3([1, 1, 1]).normalize());
            mat4.product(
                this.camera.viewProjectionMatrix,
                this.matStack.modelViewMatrix,
                mat4Adapter.m0,
            );
            DrawHelper.drawTextureCubeBox(tb0, mat4Adapter.m0, 0.8);
            this.matStack.popMatrix();
            DrawHelper.drawCoordSystem(axisBuilder, mat4Adapter.m0, EAxisType.NONE, 1.5);
        }

        // 恢复三角形背面剔除功能
        this.gl.enable(this.gl.CULL_FACE);
    }

    onKeyPress(evt: CanvasKeyBoardEvent): void {
        super.onKeyPress(evt); // 调用基类方法，这样摄像机键盘事件全部有效了
        if (evt.key === '1') {
            // 切换回颜色场景前，清空纹理模式可能残留的矩阵栈，并把 viewport/scissor 恢复全屏
            this.resetModeState();
            // 将currentDrawMethod函数指针指向drawByMatrixWithColorShader方法
            this.currentDrawMethod = this.drawByMatrixWithColorShader;
        } else if (evt.key === '2') {
            // 首次进入纹理场景时创建纹理构建器（已创建则直接复用）
            this.ensureTextureBuilders();
            // 切换前清空颜色场景残留的矩阵栈，并把 viewport/scissor 恢复全屏，
            // 随后纹理绘制会为六个视口逐一重新设置各自的 viewport 与 scissor
            this.resetModeState();
            // 将currentDrawMethod函数指针指向drawByMultiViewportsWithTextureShader方法
            this.currentDrawMethod = this.drawByMultiViewportsWithTextureShader;
        }
    }
}
