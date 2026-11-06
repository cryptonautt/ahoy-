// Post-processing + camera feel (game-aa). Installed from world/index.ts by ONE hook call; everything else lives here
// and in camerafx.ts. The hook wraps renderer.render: when the world renders its main scene to the screen, this
// module decides how that frame is produced.
//
// Per quality (store.settings.quality, live, including the adaptive auto-drop in quality.ts):
//   low     direct render, exactly today's path and cost (Neutral tone mapping in each material).
//   medium  still a direct render with no extra passes (the Intel UHD 630 baseline leaves no room for any): the warm/teal
//           grade is folded into the per-material tone-mapping step (renderer.toneMapping = CustomToneMapping →
//           Neutral + grade), so tone mapping still happens exactly once and the context MSAA still works. The vignette is
//           a static CSS overlay, which the browser compositor draws.
//   high    HDR composer: scene → HalfFloat target (MSAA ×4 below 2× pixel ratio, plus depth texture)
//           → GTAO at half resolution, using the scene depth so no extra scene render is needed
//           → dual-filter bloom (5 mips from half resolution, soft threshold, Karis-weighted prefilter)
//           → one combined output pass: AO, bloom, Neutral tone mapping, the same grade, sRGB, vignette, film grain and a
//             slight chromatic fringe at the edges; in the lobby it also applies depth of field focused on the captain
//           → SMAA to the screen.
//           Tone mapping and sRGB conversion happen only in the output pass. Scene materials render linear HDR into the
//           target because three.js skips tone mapping and colour-space output for render targets.
//
// Debug / harness: `window.__ahoyPostOff = true` renders like 'low' (same quality otherwise) for A/B timing.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import type { Quality, Store } from '../state/store';
import { CameraFx } from './camerafx';

// ───────── Colour grade (shared by medium's in-material tone mapping and high's output pass) ─────────

/** Display-referred grade, applied after Neutral tone mapping (input/output linear 0..1). Kept gentle on purpose. */
const GRADE_GLSL = /* glsl */`
vec3 ahoyGrade( vec3 c ) {
	float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
	float ws = 1.0 - smoothstep( 0.0, 0.28, l );
	float wh = smoothstep( 0.30, 0.92, l );
	c *= mix( vec3( 1.0 ), vec3( 0.94, 1.0, 1.07 ), ws );   // teal-leaning shadows
	c *= mix( vec3( 1.0 ), vec3( 1.045, 1.0, 0.94 ), wh );  // warm highlights
	// Gentle S-curve on a perceptual (≈ gamma 2) scale: a little more depth without crushing shadows.
	vec3 p = sqrt( max( c, 0.0 ) );
	p = mix( p, p * p * ( 3.0 - 2.0 * p ), 0.14 );
	c = p * p;
	float mx = max( c.r, max( c.g, c.b ) );
	float mn = min( c.r, min( c.g, c.b ) );
	float sat = ( mx - mn ) / max( mx, 1e-4 );
	l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
	c = mix( vec3( l ), c, 1.0 + 0.16 * ( 1.0 - sat ) );   // vibrance: lift muted colours, spare saturated ones
	return max( c, 0.0 );
}
`;

const CUSTOM_STUB = 'vec3 CustomToneMapping( vec3 color ) { return color; }';
/** Patch three's CustomToneMapping hook (used only when renderer.toneMapping === CustomToneMapping, i.e. by us). */
function installGradeChunk(): void {
  const chunk = THREE.ShaderChunk.tonemapping_pars_fragment;
  if (chunk.includes('ahoyGrade')) return;
  if (!chunk.includes(CUSTOM_STUB)) { console.warn('post: tone-mapping chunk changed; medium grade disabled'); return; }
  THREE.ShaderChunk.tonemapping_pars_fragment = chunk.replace(CUSTOM_STUB,
    `${GRADE_GLSL}\nvec3 CustomToneMapping( vec3 color ) { return ahoyGrade( NeutralToneMapping( color ) ); }`);
}
installGradeChunk();
const GRADE_AVAILABLE = THREE.ShaderChunk.tonemapping_pars_fragment.includes('ahoyGrade');

// ───────── Shaders ─────────

const QUAD_VS = /* glsl */`
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }`;

const BLOOM_PRE_FS = /* glsl */`
uniform sampler2D tSrc;
uniform vec2 srcTexel;
uniform float threshold;
uniform float knee;
varying vec2 vUv;
vec3 tap( vec2 o, inout float wsum ) {
	vec3 c = min( texture2D( tSrc, vUv + o * srcTexel ).rgb, vec3( 40.0 ) );
	float w = 1.0 / ( 1.0 + max( c.r, max( c.g, c.b ) ) ); // Karis average: no flickering fireflies from glints
	wsum += w;
	return c * w;
}
void main() {
	float wsum = 0.0;
	vec3 c = tap( vec2( -1.0, -1.0 ), wsum ) + tap( vec2( 1.0, -1.0 ), wsum ) + tap( vec2( -1.0, 1.0 ), wsum ) + tap( vec2( 1.0, 1.0 ), wsum );
	c /= wsum;
	float br = max( c.r, max( c.g, c.b ) );
	float soft = clamp( br - threshold + knee, 0.0, 2.0 * knee );
	soft = soft * soft / ( 4.0 * knee + 1e-4 );
	c *= max( soft, br - threshold ) / max( br, 1e-4 );
	gl_FragColor = vec4( c, 1.0 );
}`;

const BLOOM_DOWN_FS = /* glsl */`
uniform sampler2D tSrc;
uniform vec2 srcTexel;
varying vec2 vUv;
void main() {
	vec2 h = srcTexel;
	vec3 s = texture2D( tSrc, vUv ).rgb * 4.0;
	s += texture2D( tSrc, vUv - h ).rgb;
	s += texture2D( tSrc, vUv + h ).rgb;
	s += texture2D( tSrc, vUv + vec2( h.x, -h.y ) ).rgb;
	s += texture2D( tSrc, vUv - vec2( h.x, -h.y ) ).rgb;
	gl_FragColor = vec4( s / 8.0, 1.0 );
}`;

const BLOOM_UP_FS = /* glsl */`
uniform sampler2D tSrc;
uniform vec2 srcTexel;
uniform float weight;
varying vec2 vUv;
void main() {
	vec2 h = srcTexel;
	vec3 s = texture2D( tSrc, vUv + vec2( -2.0 * h.x, 0.0 ) ).rgb;
	s += texture2D( tSrc, vUv + vec2( -h.x, h.y ) ).rgb * 2.0;
	s += texture2D( tSrc, vUv + vec2( 0.0, 2.0 * h.y ) ).rgb;
	s += texture2D( tSrc, vUv + vec2( h.x, h.y ) ).rgb * 2.0;
	s += texture2D( tSrc, vUv + vec2( 2.0 * h.x, 0.0 ) ).rgb;
	s += texture2D( tSrc, vUv + vec2( h.x, -h.y ) ).rgb * 2.0;
	s += texture2D( tSrc, vUv + vec2( 0.0, -2.0 * h.y ) ).rgb;
	s += texture2D( tSrc, vUv + vec2( -h.x, -h.y ) ).rgb * 2.0;
	gl_FragColor = vec4( s / 12.0 * weight, 1.0 );
}`;

/** Combined output pass (RawShaderMaterial, like three's OutputPass, so the tone-mapping / colour-space chunks are
 *  included exactly once and never injected a second time by the renderer). */
const OUTPUT_VS = /* glsl */`
precision highp float;
uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
attribute vec3 position;
attribute vec2 uv;
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }`;

const OUTPUT_FS = /* glsl */`
precision highp float;
uniform sampler2D tScene;
uniform sampler2D tDepth;
uniform sampler2D tBloom;
uniform sampler2D tAO;
uniform vec2 resolution;
uniform float cameraNear;
uniform float cameraFar;
uniform float time;
uniform float bloomStrength;
uniform float aoStrength;
uniform float vignette;
uniform float grain;
uniform float chroma;
uniform float dofOn;
uniform float dofFocus;
uniform float dofMaxPx;
varying vec2 vUv;

#include <tonemapping_pars_fragment>
#include <colorspace_pars_fragment>

float viewDist( vec2 uv ) {
	// = -perspectiveDepthToViewZ (the packing chunk needs GLSL 3; this raw shader stays GLSL 1 like OutputShader).
	float d = texture2D( tDepth, uv ).x;
	return ( cameraNear * cameraFar ) / ( cameraFar - d * ( cameraFar - cameraNear ) );
}
float cocPx( float dist ) {
	// Thin-lens style |1 - focus/dist|; the foreground side is halved so the near deck/hull stays readable.
	float f = dist < dofFocus ? ( dofFocus / max( dist, 1e-3 ) - 1.0 ) * 0.5 : 1.0 - dofFocus / dist;
	return dofMaxPx * smoothstep( 0.3, 0.95, f );
}
float hash( vec2 p ) {
	vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
	p3 += dot( p3, p3.yzx + 33.33 );
	return fract( ( p3.x + p3.y ) * p3.z );
}

void main() {
	vec2 centered = vUv - 0.5;
	float aspect = resolution.x / resolution.y;
	float edge = length( centered * vec2( aspect, 1.0 ) ) / length( vec2( aspect, 1.0 ) * 0.5 ); // 0 centre .. 1 corner
	vec3 col;
	if ( dofOn > 0.5 ) {
		// Gather depth of field. A tap counts only if its own blur radius reaches this pixel, so the sharp captain
		// does not bleed a halo into the blurred background.
		float c0 = cocPx( viewDist( vUv ) );
		col = texture2D( tScene, vUv ).rgb;
		if ( c0 > 0.6 ) {
			float wsum = 1.0;
			for ( int i = 0; i < 20; i ++ ) {
				float fi = float( i ) + 0.5;
				float r = sqrt( fi / 20.0 ) * c0;
				float a = fi * 2.39996;
				vec2 uv = vUv + vec2( cos( a ), sin( a ) ) * r / resolution;
				float w = smoothstep( r - 1.0, r + 0.5, cocPx( viewDist( uv ) ) );
				col += texture2D( tScene, uv ).rgb * w;
				wsum += w;
			}
			col /= wsum;
		}
	} else if ( chroma > 0.0 ) {
		vec2 o = centered * edge * edge * chroma;
		col = vec3( texture2D( tScene, vUv + o ).r, texture2D( tScene, vUv ).g, texture2D( tScene, vUv - o ).b );
	} else {
		col = texture2D( tScene, vUv ).rgb;
	}
	if ( aoStrength > 0.0 ) {
		float fade = 1.0 - smoothstep( 50.0, 130.0, viewDist( vUv ) );
		col *= mix( 1.0, texture2D( tAO, vUv ).r, aoStrength * fade );
	}
	col += texture2D( tBloom, vUv ).rgb * bloomStrength;
	col = ahoyGrade( NeutralToneMapping( col ) );
	vec4 o = sRGBTransferOETF( vec4( col, 1.0 ) );
	o.rgb *= 1.0 - vignette * smoothstep( 0.42, 1.05, edge );
	float l = dot( o.rgb, vec3( 0.299, 0.587, 0.114 ) );
	o.rgb += ( hash( gl_FragCoord.xy + fract( time * 7.31 ) * 917.0 ) - 0.5 ) * grain * ( 0.35 + 2.6 * l * ( 1.0 - l ) );
	gl_FragColor = vec4( o.rgb, 1.0 );
}`;

// ───────── Bloom ─────────

class Bloom {
  private mips: THREE.WebGLRenderTarget[] = [];
  private quad = new FullScreenQuad();
  private pre: THREE.ShaderMaterial;
  private down: THREE.ShaderMaterial;
  private up: THREE.ShaderMaterial;
  threshold = 1.2;
  knee = 0.6;

  constructor(private levels: number) {
    const mk = (fs: string, extra: Record<string, THREE.IUniform> = {}) => new THREE.ShaderMaterial({
      vertexShader: QUAD_VS, fragmentShader: fs, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
      uniforms: { tSrc: { value: null }, srcTexel: { value: new THREE.Vector2() }, ...extra },
    });
    this.pre = mk(BLOOM_PRE_FS, { threshold: { value: 1 }, knee: { value: 0.5 } });
    this.down = mk(BLOOM_DOWN_FS);
    this.up = mk(BLOOM_UP_FS, { weight: { value: 1 } });
    this.up.blending = THREE.CustomBlending;
    this.up.blendSrc = THREE.OneFactor;
    this.up.blendDst = THREE.OneFactor;
    for (let i = 0; i < levels; i++) {
      this.mips.push(new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter }));
    }
  }

  get texture(): THREE.Texture { return this.mips[0].texture; }

  setSize(w: number, h: number): void {
    let mw = Math.max(1, Math.floor(w / 2)), mh = Math.max(1, Math.floor(h / 2));
    for (const m of this.mips) { m.setSize(mw, mh); mw = Math.max(1, mw >> 1); mh = Math.max(1, mh >> 1); }
  }

  render(renderer: THREE.WebGLRenderer, src: THREE.Texture, srcW: number, srcH: number): void {
    const m = this.mips;
    this.pre.uniforms.tSrc.value = src;
    this.pre.uniforms.srcTexel.value.set(1 / srcW, 1 / srcH);
    this.pre.uniforms.threshold.value = this.threshold;
    this.pre.uniforms.knee.value = this.knee;
    this.pass(renderer, this.pre, m[0]);
    for (let i = 1; i < m.length; i++) {
      this.down.uniforms.tSrc.value = m[i - 1].texture;
      this.down.uniforms.srcTexel.value.set(1 / m[i - 1].width, 1 / m[i - 1].height);
      this.pass(renderer, this.down, m[i]);
    }
    // Upsample and add each coarser level onto the next finer one: m[0] ends up holding the sum of all levels.
    for (let i = m.length - 1; i > 0; i--) {
      this.up.uniforms.tSrc.value = m[i].texture;
      this.up.uniforms.srcTexel.value.set(1 / m[i].width, 1 / m[i].height);
      this.up.uniforms.weight.value = 1;
      this.pass(renderer, this.up, m[i - 1]);
    }
  }

  private pass(renderer: THREE.WebGLRenderer, mat: THREE.Material, target: THREE.WebGLRenderTarget): void {
    this.quad.material = mat;
    renderer.setRenderTarget(target);
    this.quad.render(renderer);
  }

  dispose(): void {
    for (const m of this.mips) m.dispose();
    this.pre.dispose(); this.down.dispose(); this.up.dispose();
    this.quad.dispose();
  }
}

// ───────── High-quality stack ─────────

export interface PostFrame {
  lobby: boolean;
  /** World point the camera is framing (lobby: the captain) — the depth-of-field focus. */
  focus: THREE.Vector3;
  time: number;
}

class HighStack {
  private sceneRT: THREE.WebGLRenderTarget;
  private ldrRT: THREE.WebGLRenderTarget;
  private bloom = new Bloom(5);
  private gtao: GTAOPass;
  private smaa = new SMAAPass();
  private output: THREE.RawShaderMaterial;
  private quad: FullScreenQuad;
  private w = 0;
  private h = 0;
  private dof = 0;

  /** MSAA sample count of the HDR scene target (fixed per instance; PostFx rebuilds the stack when it should change). */
  constructor(scene: THREE.Scene, camera: THREE.PerspectiveCamera, readonly samples: number) {
    const depthTexture = new THREE.DepthTexture(1, 1, THREE.FloatType);
    this.sceneRT = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthTexture, depthBuffer: true, samples });
    this.sceneRT.texture.name = 'post.scene';
    this.ldrRT = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
    this.ldrRT.texture.name = 'post.ldr';
    this.gtao = new GTAOPass(scene, camera, 1, 1, { depthTexture });
    this.gtao.output = GTAOPass.OUTPUT.Off;
    this.gtao.updateGtaoMaterial({ radius: 1.4, distanceExponent: 1.6, thickness: 1.2, scale: 1.0, samples: 12, distanceFallOff: 1, screenSpaceRadius: false });
    this.gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 8 });
    this.smaa.renderToScreen = true;
    this.output = new THREE.RawShaderMaterial({
      name: 'AhoyOutput', vertexShader: OUTPUT_VS, fragmentShader: OUTPUT_FS, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
      uniforms: {
        tScene: { value: this.sceneRT.texture }, tDepth: { value: depthTexture }, tBloom: { value: this.bloom.texture },
        tAO: { value: this.gtao.pdRenderTarget.texture }, resolution: { value: new THREE.Vector2(1, 1) },
        cameraNear: { value: 0.5 }, cameraFar: { value: 6000 }, time: { value: 0 }, toneMappingExposure: { value: 1 },
        bloomStrength: { value: 0.1 }, aoStrength: { value: 0.75 }, vignette: { value: 0.24 }, grain: { value: 0.022 },
        chroma: { value: 0.0035 }, dofOn: { value: 0 }, dofFocus: { value: 10 }, dofMaxPx: { value: 0 },
      },
    });
    this.quad = new FullScreenQuad(this.output);
  }

  private setSize(w: number, h: number): void {
    this.w = w; this.h = h;
    this.sceneRT.setSize(w, h);
    this.ldrRT.setSize(w, h);
    this.bloom.setSize(w, h);
    this.gtao.setSize(Math.max(1, w >> 1), Math.max(1, h >> 1));
    this.smaa.setSize(w, h);
    (this.output.uniforms.resolution.value as THREE.Vector2).set(w, h);
  }

  render(renderer: THREE.WebGLRenderer, renderScene: () => void, camera: THREE.PerspectiveCamera, frame: PostFrame, size: THREE.Vector2): void {
    if (size.x !== this.w || size.y !== this.h) this.setSize(size.x, size.y);
    const u = this.output.uniforms;
    const autoClear = renderer.autoClear;
    renderer.setRenderTarget(this.sceneRT);
    renderScene();
    renderer.autoClear = false;
    try {
      this.gtao.camera = camera;
      this.gtao.render(renderer, null as unknown as THREE.WebGLRenderTarget, this.sceneRT, 0, false);
      this.bloom.render(renderer, this.sceneRT.texture, this.w, this.h);
      // Depth of field eases in/out with the lobby so the mode switch is not a hard cut.
      this.dof += ((frame.lobby ? 1 : 0) - this.dof) * 0.08;
      if (this.dof < 0.01) this.dof = 0;
      u.cameraNear.value = camera.near;
      u.cameraFar.value = camera.far;
      u.time.value = frame.time;
      u.toneMappingExposure.value = renderer.toneMappingExposure;
      u.dofOn.value = this.dof > 0 ? 1 : 0;
      u.dofFocus.value = Math.max(1, camera.position.distanceTo(frame.focus));
      u.dofMaxPx.value = this.dof * 3.6 * (this.h / 800);
      renderer.setRenderTarget(this.ldrRT);
      this.quad.render(renderer);
      this.smaa.render(renderer, null as unknown as THREE.WebGLRenderTarget, this.ldrRT, 0, false);
    } finally {
      renderer.autoClear = autoClear;
      renderer.setRenderTarget(null);
    }
  }

  dispose(): void {
    this.sceneRT.depthTexture?.dispose();
    this.sceneRT.dispose();
    this.ldrRT.dispose();
    this.bloom.dispose();
    this.gtao.dispose();
    this.smaa.dispose();
    this.output.dispose();
    this.quad.dispose();
  }
}

// ───────── Controller ─────────

type Mode = 'direct' | 'graded' | 'stack';

export class PostFx {
  private stack: HighStack | null = null;
  private quality: Quality = 'low';
  private mode: Mode = 'direct';
  private size = new THREE.Vector2();
  private vignette: HTMLDivElement;
  private readonly hdrOk: boolean;

  constructor(private renderer: THREE.WebGLRenderer, private scene: THREE.Scene, private camera: THREE.PerspectiveCamera) {
    const ext = renderer.extensions;
    this.hdrOk = ext.has('EXT_color_buffer_float') || ext.has('EXT_color_buffer_half_float');
    // Medium's vignette: a static compositor layer over the canvas (under the HTML labels and UI).
    this.vignette = document.createElement('div');
    this.vignette.style.cssText = 'position:absolute;inset:0;pointer-events:none;display:none;'
      + 'background:radial-gradient(ellipse farthest-corner at 50% 50%, rgba(0,0,0,0) 52%, rgba(12,8,22,0.2) 86%, rgba(12,8,22,0.3) 100%);';
    renderer.domElement.after(this.vignette);
  }

  setQuality(q: Quality): void { this.quality = q; }

  private desired(): Mode {
    if ((window as unknown as { __ahoyPostOff?: boolean }).__ahoyPostOff) return 'direct';
    if (this.quality === 'high' && this.hdrOk) return 'stack';
    if (this.quality === 'high' || this.quality === 'medium') return GRADE_AVAILABLE ? 'graded' : 'direct';
    return 'direct';
  }

  private setMode(m: Mode): void {
    if (m === this.mode) return;
    this.mode = m;
    if (m !== 'stack' && this.stack) { this.stack.dispose(); this.stack = null; }
    // Changing toneMapping recompiles the affected programs once (part of the quality-switch hitch).
    this.renderer.toneMapping = m === 'graded' ? THREE.CustomToneMapping : THREE.NeutralToneMapping;
    this.vignette.style.display = m === 'graded' ? 'block' : 'none';
  }

  /** Produce the frame. `renderScene` draws the main scene with the original renderer.render into the current target. */
  render(renderScene: () => void, camera: THREE.PerspectiveCamera, frame: PostFrame): void {
    this.setMode(this.desired());
    if (this.mode !== 'stack') { renderScene(); return; }
    // MSAA ×4 on the HDR target replaces the (now unused) context MSAA, below 2× pixel ratio like the renderer setup.
    const forced = (window as unknown as { __ahoyPostSamples?: number }).__ahoyPostSamples;
    const samples = typeof forced === 'number' ? forced : this.renderer.getPixelRatio() < 1.75 ? 4 : 0;
    if (this.stack && this.stack.samples !== samples) { this.stack.dispose(); this.stack = null; }
    if (!this.stack) this.stack = new HighStack(this.scene, this.camera, samples);
    this.renderer.getDrawingBufferSize(this.size);
    this.stack.render(this.renderer, renderScene, camera, frame, this.size);
  }
}

// ───────── Hook ─────────

export interface PostFxDeps {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  store: Store;
  quality: { onChange(fn: (preset: unknown, q: Quality) => void): void };
  /** Camera rig focus point (your ship at sea, the captain in the lobby). */
  focus: () => THREE.Vector3;
  /** Effect delay (ms) so camera jolts land with the visible muzzle flash / hit. */
  delayMs: () => number;
}

/**
 * Install post-processing and camera feel. Wraps renderer.render: a call that draws `scene` to the screen becomes
 * [camera fx offset] → post pipeline → [restore camera]. All other renders (passes, PMREM, previews) pass through.
 */
export function installPostFx(d: PostFxDeps): PostFx {
  const { renderer, scene, store } = d;
  const post = new PostFx(renderer, scene, d.camera);
  const camFx = new CameraFx();
  d.quality.onChange((_p, q) => post.setQuality(q));
  store.onEvent((e) => {
    if (store.mode !== 'sea') return;
    const f = d.focus();
    camFx.push(e, { ownShipId: store.snapshot?.you?.shipId ?? null, playerId: store.playerId, focus: { x: f.x, z: f.z } }, performance.now(), d.delayMs());
  });

  const original = renderer.render.bind(renderer);
  const start = performance.now();
  let last = start;
  let inside = false;
  let lastMode = store.mode;
  renderer.render = (s: THREE.Object3D, c: THREE.Camera) => {
    if (inside || s !== scene || !(c instanceof THREE.PerspectiveCamera) || renderer.getRenderTarget() !== null) { original(s, c); return; }
    inside = true;
    const now = performance.now();
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
    last = now;
    if (store.mode !== lastMode) { lastMode = store.mode; camFx.clear(); }
    const focus = d.focus();
    camFx.update(now, dt);
    camFx.apply(c, focus);
    try {
      post.render(() => original(s, c), c, { lobby: store.mode === 'lobby', focus, time: (now - start) / 1000 });
    } finally {
      camFx.restore(c);
      inside = false;
    }
  };
  return post;
}
