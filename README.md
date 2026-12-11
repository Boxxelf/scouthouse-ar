# Charge Ball · Quest 3 co-op AR prototype

three.js + WebXR (immersive-ar passthrough). Open the URL in Quest Browser and play: no Unity, no install.

Live: https://boxxelf.github.io/scouthouse-ar/

## How to play
- Two players (or you + the AI partner) toss an energy ball back and forth. Every successful pass adds +1 combo and the ball grows brighter (⚡ charge, max 5).
- Dropping the ball, or holding / parking it for more than 5 seconds, resets the combo.
- Balloons: any hit pops them. Crystals: the number of white dots is the ⚡ charge needed to shatter. Purple twin crystals: both players must hit it within 6 seconds. Gold rings: throw the ball through for an extra ⚡.
- 3-minute rounds. Grab the ball to start.

## Room alignment (no controllers needed)
On entering AR the game reads the Quest room scan (Settings > Physical Space > Space Setup) and puts the play-area centre in the middle of the scanned floor, with the arrow pointing at the door (or a window, or furniture if there is no door). It lands in the same place every session, and two headsets that each scanned the same room line up automatically. Allow the "spatial data" permission when asked.

If no room scan is found: in solo the centre goes 1 m in front of you; in 2-player, each player touches floor mark 1 with a hand or controller and pinches/grips, then mark 2.

## Headset controls
- Hand tracking works too: pinch = grip.
- Grip or trigger: catch (hold it as the ball arrives). Swing and release to throw. A gentle release parks the ball in the air.
- Point and pull: if the ball is floating out of reach, point a controller at it (the laser turns gold) and squeeze grip or trigger. Keep holding and it flies into your hand.
- B / Y (solo only): move the play-area centre 1 m in front of you. Disabled in 2-player mode so it can't break calibration.
- In 2-player headset mode no avatar is drawn for your partner: you see the real person through passthrough. Add `?avatars=1` to the URL to show avatars for checking calibration.
- A / X: 2-player calibration (two points). Put two tape marks on the floor about 1.5 m apart. Each player: put the right controller on mark 1, press A; then on mark 2, press A. Mark 1 becomes the centre, mark 2 sets the direction.

## Three ways to test
1. Solo + AI partner: one headset only.
2. Headset creates a room; a second player opens the same URL in a computer browser, enters the room code and picks "Play on computer".
3. 2 to 4 headsets: one creates the room, up to 3 others join with the same code. Each player gets a colour (cyan, pink, green, violet).

Multiplayer is peer-to-peer via PeerJS using its free public signalling server (0.peerjs.com). No server of your own is needed.

## Swapping in Tripo models
Put .glb files in `models/` and list their file names in `models/models.json` (ball, crystal, dual, balloon, ring, glove). Models are auto-scaled. Empty entries keep the placeholder shapes.

## Running locally
Any static server, e.g. `python3 -m http.server`. Testing on the headset needs https.
