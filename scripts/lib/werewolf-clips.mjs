// The ten Werewolf clips (all authored, see werewolf-authored.mjs). Every clip ends up as { duration, loop, info, n, tracks, hips, worlds } at 30 fps.
import { authoredClips } from './werewolf-authored.mjs';

export const CLIP_ORDER = ['idle', 'walk', 'claw', 'maul', 'whirl', 'howl', 'leap', 'rake', 'hurt', 'death'];
export const LOOPS = { idle: true, walk: true, claw: false, maul: false, whirl: false, howl: false, leap: false, rake: false, hurt: false, death: false };
export const buildClips = (rig) => authoredClips(rig);
