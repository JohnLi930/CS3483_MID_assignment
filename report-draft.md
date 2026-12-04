# CS3483 Multimodal Interface Design

## Fingertip Image Viewer

## Program design

The sketch displays a photograph and a mirrored live camera feed in two equal, 480 × 480 panels. HandPose tracks one hand in the camera stream. The sketch maps the index fingertip from the camera's center crop into panel coordinates and uses the same coordinates in both panels. The index marker shows where the next interaction will take effect.

The keyboard controls the interaction mode. The sketch changes modes when the key is released. V selects Reveal, M selects Magnify, P selects Pose and E returns to the original photograph.

- **Reveal.** The sketch creates a blurred copy of the photograph during setup. Each frame draws that copy and then draws the original through a rectangular clip centered on the fingertip. Redrawing the blurred image restores regions that the rectangle has left.
- **Magnify.** The thumb and index fingertip determine the center and scale of a circular lens. The lens stays at 1× through a 30-pixel fingertip separation. Above that threshold, magnification grows linearly and is capped at 3.5×. The original image remains visible outside the lens.
- **Pose.** BodyPose runs on the photograph once using MoveNet MultiPose. The sketch converts the pointer to source-image coordinates and checks it against the detected person boxes. If boxes overlap, the closest box center wins. The sketch draws the selected person's confident keypoints and skeletal connections. The overlay disappears when the pointer leaves all detected boxes.

## Screen captures

1. **Original.** Insert a capture of the original image and the live camera panel with matching fingertip markers.
2. **Reveal.** Insert a capture showing the sharp rectangle and the surrounding blurred photograph.
3. **Magnify.** Insert a capture with both fingertip markers and visible magnification inside the lens.
4. **Pose.** Insert a capture with the pointer on one person and that person's skeleton displayed.

## Development challenges and possible improvements

The webcam frame can have a different aspect ratio from the photo. A square center crop preserves the shape of the camera image. Applying the same crop and horizontal mirror to the HandPose coordinates keeps the marker aligned with the displayed fingertip.

The reveal rectangle and zoom lens can cross an image boundary. Canvas clipping confines both effects to the photograph. Repainting the base image also prevents trails when the pointer moves or leaves the camera frame.

A person box can include background pixels, and a low-confidence landmark can produce an unreliable skeletal connection. The sketch uses the closest box center when detections overlap and displays connections only when both endpoints meet the confidence threshold. A possible improvement is to test proximity to the body outline or the detected limb segments. Light smoothing of fingertip coordinates could reduce jitter. Live testing should compare the extra stability with the delay introduced by smoothing.

**After live testing:** Add your observed behavior when the hand leaves view, when the fingertips cross the zoom threshold, and when the index marker moves between two people. Record any tuning you actually perform and replace the four placeholders with captures from the running sketch.

Photograph: [Joe Biden and Barack Obama walking, Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Joe_Biden_and_Barack_Obama_walking.jpg).
