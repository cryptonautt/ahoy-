// Character kit materials. Every figure (body + props) is vertex-colored, so ONE shared material draws them all;
// the only variants are the local player's "own" look (gold rim + warm lift) and per-instance transparent clones while
// a figure fades. The shader patch lives in the subclass constructor, so Material.clone() keeps it (onBeforeCompile is
// not copied by Material.copy) and every instance shares one compiled program.
import * as THREE from 'three';
import { PALETTE } from '../palette';
import { characterDetailUniform, detailColor, detailEmissive, detailNormal, detailPars, detailWrap, WRAP_TARGET } from './surface-detail';

/** Per-vertex surface response keeps the entire dressed figure in one draw call. */
export const CHARACTER_SURFACES = {
  cloth: [0.94, 0, 0.055], leather: [0.67, 0, 0.035],
  skin: [0.58, 0, 0.012], hair: [0.82, 0, 0.025],
  metal: [0.34, 0.78, 0.012], wood: [0.84, 0, 0.045],
} as const;
export type CharacterSurface = keyof typeof CHARACTER_SURFACES;
const surfaceColors = new WeakMap<THREE.Color, CharacterSurface>();
export function surfaceColor(color: THREE.Color, surface: CharacterSurface): THREE.Color {
  surfaceColors.set(color, surface);
  return color;
}
export function surfaceOf(color: THREE.Color): CharacterSurface { return surfaceColors.get(color) ?? 'cloth'; }

export class CharMaterial extends THREE.MeshStandardMaterial {
  /** Rim (fresnel) color added to emissive; black = off. */
  readonly rim = new THREE.Color(0x000000);
  /** Fraction of the albedo added back as emissive so backlit figures (sun behind) stay readable. */
  readonly selfLit = { value: 0.10 };
  private readonly rimU = { value: this.rim };

  constructor(params: THREE.MeshStandardMaterialParameters = {}) {
    super({ vertexColors: true, roughness: 0.78, metalness: 0.08, flatShading: false, side: THREE.DoubleSide, ...params });
    this.onBeforeCompile = (shader) => {
      shader.uniforms.uRim = this.rimU;
      shader.uniforms.uSelfLit = this.selfLit;
      shader.uniforms.uAhoyDetail = characterDetailUniform; // shared by every instance and clone: no per-instance recompiles
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec3 characterSurface;\nvarying vec3 vCharacterSurface;\nvarying vec3 vCharacterPosition;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCharacterSurface = characterSurface;\nvCharacterPosition = position;');
      shader.fragmentShader = shader.fragmentShader
        .replace('uniform vec3 emissive;', 'uniform vec3 emissive;\nuniform vec3 uRim;\nuniform float uSelfLit;\nvarying vec3 vCharacterSurface;\nvarying vec3 vCharacterPosition;\n' + detailPars())
        .replace('#include <color_fragment>', [
          '#include <color_fragment>',
          // Bind-pose coordinates move with the character; derivatives fade fine detail at distance.
          'vec3 surfaceP = vCharacterPosition * 130.0;',
          'float surfaceFade = 1.0 - smoothstep(0.3, 1.5, max(max(fwidth(surfaceP.x), fwidth(surfaceP.y)), fwidth(surfaceP.z)));',
          'float surfaceGrain = sin(surfaceP.x) * sin(surfaceP.y * 1.31) * sin(surfaceP.z * 0.87);',
          'diffuseColor.rgb *= 1.0 + surfaceGrain * vCharacterSurface.z * surfaceFade;',
          detailColor(),
        ].join('\n'))
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(vCharacterSurface.x + surfaceGrain * 0.025 * surfaceFade + aRough, 0.1, 1.0);')
        .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = vCharacterSurface.y;')
        .replace('#include <emissivemap_fragment>', [
          '#include <emissivemap_fragment>',
          'totalEmissiveRadiance += diffuseColor.rgb * uSelfLit * (1.0 - vCharacterSurface.y);',
          'float ahoyRim = 1.0 - clamp( dot( normal, normalize( vViewPosition ) ), 0.0, 1.0 );',
          'totalEmissiveRadiance += uRim * ( ahoyRim * ahoyRim * ahoyRim );',
          detailEmissive(),
        ].join('\n'))
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + detailNormal())
        .replace('#include <lights_physical_pars_fragment>', THREE.ShaderChunk.lights_physical_pars_fragment.replace(WRAP_TARGET, detailWrap()));
    };
  }

  override customProgramCacheKey(): string { return 'ahoy-char-v4-skin-cloth-detail'; }

  override copy(source: CharMaterial): this {
    super.copy(source);
    if (source.rim) this.rim.copy(source.rim);
    if (source.selfLit) this.selfLit.value = source.selfLit.value;
    return this;
  }
}

let baseMat: CharMaterial | null = null;
let ownMat: CharMaterial | null = null;

/** Shared material for every non-own figure and prop. Never mutate it per instance. */
export function characterMaterial(): CharMaterial {
  if (!baseMat) baseMat = new CharMaterial();
  return baseMat;
}

/** Shared material for the local player's own figure: warm gold rim light + slight glow. */
export function ownCharacterMaterial(): CharMaterial {
  if (!ownMat) {
    ownMat = new CharMaterial();
    ownMat.rim.set(PALETTE.ownHighlight).multiplyScalar(0.25);
    ownMat.emissive.set(PALETTE.ownHighlight).multiplyScalar(0.035);
    ownMat.selfLit.value = 0.14;
  }
  return ownMat;
}
