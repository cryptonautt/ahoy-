// Visual palette for the warm-sunset look. Single place to tune the world's colors.
import * as THREE from 'three';

export const SUN_DIR = new THREE.Vector3(-0.62, 0.2, -0.76).normalize();

export const PALETTE = {
  skyZenith: '#22325f',
  skyMid: '#8a5a8c',
  skyHorizon: '#f4a772',
  sun: '#fff0c8',
  sunLight: '#ffcc96',
  hemiSky: '#ffd8b8',
  hemiGround: '#2b4a66',
  waterDeep: '#0d3a57',
  waterShallow: '#1f7f8f',
  foam: '#f4efe6',
  wood: '#5e3b1f',
  woodLight: '#9b7346',
  woodDark: '#3b2414',
  metal: '#22252a',
  canvas: '#f1e6cc',
  gold: '#f2c14e',
  npcSail: '#45464c',
  npcBand: '#26272b',
  npcFlag: '#141414',
  merchantSail: '#ffffff',
  merchantBand: '#c9a227',
  extraction: '#a8f4ff',
  ownHighlight: '#ffd76a',
  rock: '#a58d68',
  grass: '#5f7d3c',
};

export const FOG_NEAR = 220;
export const FOG_FAR = 1500;
