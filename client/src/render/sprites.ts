/**
 * Sprite atlas for the classic Chrome t-rex sheet (BSD-licensed, from
 * wayou/t-rex-runner — see client/public/assets/trex/LICENSE). Coordinates are in
 * the 1x ("LDPI") sheet's pixel space. We draw with image smoothing OFF so the
 * pixel art stays crisp at any scale (the intentional retro look).
 *
 * Only the frames this obstacles-only game needs are mapped — the dino run/jump/
 * dead poses, cacti, cloud, and the ground strip. (Bird/duck frames are omitted.)
 */

export interface Sprite {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** Served statically by Vite from client/public. */
export const SHEET_SRC = '/assets/trex/100-offline-sprite.png';

// The T-Rex block starts at x=848; frames are horizontal offsets within it.
const TREX_X = 848;
const trex = (offset: number, w = 44): Sprite => ({ x: TREX_X + offset, y: 2, w, h: 47 });

export const SPRITES = {
  dinoStand: trex(44), // eyes-open idle
  dinoRun1: trex(88),
  dinoRun2: trex(132),
  dinoJump: trex(0), // legs-together standing pose reads as a jump
  dinoDead: trex(220),
  cactusSmall: { x: 228, y: 2, w: 17, h: 35 },
  cactusLarge: { x: 332, y: 2, w: 25, h: 50 },
  cloud: { x: 86, y: 2, w: 46, h: 14 },
  horizon: { x: 2, y: 54, w: 600, h: 12 },
  moon: { x: 484, y: 2, w: 20, h: 40 },
  star: { x: 645, y: 2, w: 9, h: 9 },
} as const;

/**
 * Load the sprite sheet. Resolves with the image on success, or `null` if it
 * fails to load — callers fall back to procedural drawing so the game always
 * runs even without the asset ("delete the renderer, the game still runs").
 */
export function loadSpriteSheet(src: string = SHEET_SRC): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}
