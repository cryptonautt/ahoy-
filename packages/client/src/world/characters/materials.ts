// Character kit materials. Every figure (body + props) is vertex-colored, so ONE shared material draws them all;
// the only variants are the local player's "own" look (gold rim + warm lift) and per-instance transparent clones while
// a figure fades. The shader patch lives in the subclass constructor, so Material.clone() keeps it (onBeforeCompile is
// not copied by Material.copy) and every instance shares one compiled program.
import * as THREE from 'three';
import { PALETTE } from '../palette';

export class CharMaterial extends THREE.MeshStandardMaterial {
  /** Rim (fresnel) color added to emissive; black = off. */
  readonly rim = new THREE.Color(0x000000);
  /** Fraction of the albedo added back as emissive so backlit figures (sun behind) stay readable. */
  readonly selfLit = { value: 0.16 };
  private readonly rimU = { value: this.rim };

  constructor(params: THREE.MeshStandardMaterialParameters = {}) {
    super({ vertexColors: true, roughness: 0.78, metalness: 0.08, flatShading: false, side: THREE.DoubleSide, ...params });
    this.onBeforeCompile = (shader) => {
      shader.uniforms.uRim = this.rimU;
      shader.uniforms.uSelfLit = this.selfLit;
      shader.fragmentShader = shader.fragmentShader
        .replace('uniform vec3 emissive;', 'uniform vec3 emissive;\nuniform vec3 uRim;\nuniform float uSelfLit;')
        .replace('#include <emissivemap_fragment>', [
          '#include <emissivemap_fragment>',
          'totalEmissiveRadiance += diffuseColor.rgb * uSelfLit;',
          'float ahoyRim = 1.0 - clamp( dot( normal, normalize( vViewPosition ) ), 0.0, 1.0 );',
          'totalEmissiveRadiance += uRim * ( ahoyRim * ahoyRim * ahoyRim );',
        ].join('\n'));
    };
  }

  override customProgramCacheKey(): string { return 'ahoy-char-v2'; }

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
    ownMat.rim.set(PALETTE.ownHighlight).multiplyScalar(1.15);
    ownMat.emissive.set(PALETTE.ownHighlight).multiplyScalar(0.06);
    ownMat.selfLit.value = 0.22;
  }
  return ownMat;
}
