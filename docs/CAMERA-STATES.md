# Camera states

Implements the "AHOY Camera State Specification": three camera views players switch between at sea.

| State | Key / touch | FOV | Offset (Z back, Y up) | Damping |
|---|---|---|---|---|
| Overview (zoomed out) | `C` cycles · touch `VIEW` | 80° | −8, +4 units | 0.6 s (high) |
| Close (zoomed-in gameplay) | `C` | 60° | −4, +2 units | 0.3 s (moderate) |
| On deck (detailed) | `C`, or `V` directly | 52° | −2.5 m, +1.5 m | 0.1 s |

`C` cycles Overview → Close → On deck → Overview. On deck is skipped when it isn't available (swimming, ship sinking).
Each switch shows a short "Camera: …" toast. Values live in `packages/client/src/world/camera-states.ts`.

## How the offsets are applied

- **Ship views (Overview, Close):** the spec's offsets are in units that scale with the hull,
  `unit = 2 + 0.3 × length` (5 m on the 10 m Light Skiff, about 13.4 m on the 38 m Sovereign). Read literally in
  metres, −8/+4 would put the camera inside every hull bigger than a skiff. Scaling keeps the 2 : 1 back-to-up ratio,
  so both views look down at about 26.6°, and the Close view is always half the Overview distance. Both views stay
  behind the stern and outside the hull. Wheel and pinch can still trim the distance within ×1.6 of the state's
  distance.
- **On deck:** literal metres from the player's character: 2.5 m behind and 1.5 m above the eye pivot. That makes a
  spring arm of about 2.9 m, looking about 31° down at the deck. The existing on-board spring arm (`DeckCameraRig`)
  still shortens the arm so the camera never enters the hull, masts, wheel or castle.

## Damping and transitions

- **Ship views:** both the boom (yaw and distance) and the camera position ease with the state's time constant. The
  look target follows tightly, so the ship stays the focus. FOV eases toward the new state's value.
- **On deck:** the eye eases in deck-local space with the 0.1 s constant, so ship motion is never lagged. A damped
  point that would clip falls back to the exact, clipping-safe eye.
- **Switching between a ship view and On deck:** the existing 0.45 s smoothstep blend of position, rotation, FOV and
  near/far planes.

Tests: `camera-states.test.ts` covers the spec values, the offset ratios, hull clearance for every class, jump-free
transitions and damping order. `deck-camera.test.ts` and `camera.test.ts` keep the existing rig behaviour.
