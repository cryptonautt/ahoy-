# Camera states

Implements the "AHOY Camera State Specification": three camera views players switch between at sea.

| State | Key / touch | FOV | Offset (Z back, Y up) | Damping |
|---|---|---|---|---|
| Overview (zoomed out) | `C` cycles · touch `VIEW` | 80° | −8, +4 units | 0.6 s (high) |
| Close (zoomed-in gameplay) | `C` | 60° | −4, +2 units | 0.3 s (moderate) |
| On deck (detailed) | `C`, or `V` directly | 52° | −2.5 m, +1.5 m | 0.1 s |

`C` cycles Overview → Close → On deck → Overview. On deck is skipped when it isn't available (ship sinking). While
swimming all three states cycle; there the third one is the close **Character** view (see Swimming below).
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

## Swimming

When you jump or fall overboard, the camera moves from the ship view to the matching swim state. One state is shared:
On deck → **Character**, Overview → Overview, Close → Close. `C` / touch `VIEW` cycle all three while swimming, and
each switch toasts "Camera: Overview / Close / Character". When you climb back aboard you get the state you had.
Character returns to On deck as soon as the deck is available (within 4 s); until then, or if it never becomes
available, you get Close.

| Swim state | FOV | Offset (behind, above the head pivot) | Damping |
|---|---|---|---|
| Overview | 80° | 8 m, 4 m (boom 8.9 m, 26.6° down) | 0.6 s |
| Close | 60° | 4 m, 2 m (boom 4.5 m, 26.6° down) | 0.3 s |
| Character | 52° | 2.5 m, 1.5 m (boom 2.9 m, 31° down) | 0.1 s |

- **Character scale:** the offsets are literal metres from a head pivot just above the swimmer (0.5 m over the water;
  1.2 m when climbing, 1.5 m when boarding). FOV and damping come from `CAMERA_STATES`. Wheel / pinch trim the
  distance within ×1.6.
- **Following:** the pivot tracks the swimmer horizontally almost immediately (τ 0.06 s). It eases vertically so
  the swell doesn't bob the view. That time constant scales with the boom (0.45 s Overview, about 0.15 s
  Character), which keeps the swimmer within about 9° of the view centre in a storm. The camera position eases with the state's damping.
- **Behind the direction of travel, without a yaw spiral:** swim input is camera-relative. If the camera turned behind
  the swimmer while the input frame turned with it, holding D would circle forever. So:
  - The input frame (`CameraRig.inputForwardXZ`) follows the camera only while no swim key or stick is held, or
    while you drag the view. While input is held it stays latched, so constant input means a straight swim.
  - The boom then swings slowly behind the smoothed velocity: τ 1.1 s, at most 1 rad/s, only above 0.6 m/s. There is
    a dead zone within 2° of behind. Travel back toward the camera (more than 126° off) is ignored, so S doesn't whip
    the camera round.
  - It never aligns while you drag, nor for 0.8 s after a drag.
  - `camera-swim.test.ts` simulates this and includes a negative control (input frame = rendered camera) that
    spirals.
- **Clearance:**
  - The camera stays at least 0.65 m above the local wave height, sampled at the camera and halfway to the swimmer.
  - It stays out of every ship / merchant hull within 60 m. Each hull is a box built from the class length / beam,
    the hull's half-width profile, and the deck sheer plus rail (and the castle). A spring arm pulls the camera in
    along the boom. If the arm would be shorter than 1.2 m (pressed against the hull, climbing), the camera is pushed
    out sideways, past the end, or over the rail instead.
  - Climbing / boarding keep their raised minimum pitch.
- **Transitions:**
  - State switches and water entry ease the boom length and pitch (τ ≥ 0.35 s), and the FOV with them.
  - Jumping from On deck starts the swim camera exactly at the deck camera, and the render camera blends out of the
    last deck pose over 0.45 s, so there is no cut.
  - Back aboard, the ship views restore your saved zoom, and On deck uses the usual 0.45 s blend.

Tests: `camera-swim.test.ts` covers the swim states, wave and hull clearance, transitions, the shared state and the
yaw-spiral simulation. `camera-states.test.ts` covers the spec values, the offset ratios, hull clearance for every class, jump-free
transitions and damping order. `deck-camera.test.ts` and `camera.test.ts` keep the existing rig behaviour.
