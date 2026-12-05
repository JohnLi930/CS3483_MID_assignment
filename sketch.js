const PANEL = 480;
const CAMERA_X = PANEL + 16;
const CONFIDENCE = 0.3;
const REVEAL_WIDTH = 150;
const REVEAL_HEIGHT = 108;
const LENS_RADIUS = 68;
const PINCH_THRESHOLD = 30;
const MODES = { v: "Reveal", m: "Magnify", p: "Pose", e: "Original" };

const MODE_HELP = {
  Original: "Move your index finger to position the marker.",
  Reveal: "Move your index finger to reveal a clear area.",
  Magnify: "Spread your thumb and index finger to zoom in.",
  Pose: "Point at a person to see their pose.",
};

let photo;
let blurred;
let camera;
let handDetector;
let trackingLoop;
let mirrorOverride = null;
let mirrorCamera = true;
let mode = "Original";
let fingertips = null;
let lastHandFrame = 0;
let poses = [];
let connections = [];

function preload() {
  photo = loadImage("people.jpg");
}

function setup() {
  createCanvas(CAMERA_X + PANEL, PANEL).parent("panels");
  blurred = photo.get();
  blurred.resize(PANEL, PANEL);
  blurred.filter(BLUR, 9);
  const cameraSelect = document.querySelector("#camera-select");
  cameraSelect.addEventListener("change", () => startHandTracking(cameraSelect.value));
  document.querySelector("#camera-mirror").addEventListener("click", () => {
    mirrorOverride = !mirrorCamera;
    updateMirror();
  });
  document.querySelector("#camera-retry").addEventListener("click", () => startHandTracking(cameraSelect.value));
  for (const button of document.querySelectorAll("[data-mode]")) {
    button.addEventListener("click", () => selectMode(button.dataset.mode));
  }
  navigator.mediaDevices?.addEventListener("devicechange", () => {
    refreshCameraList().catch(console.warn);
  });
  startHandTracking();
  detectPhotoPoses();
}

function cameraOptionLabel(label, facingMode, index) {
  if (/ultra[- ]?wide|超廣角|超广角/i.test(label)) return "Ultra-wide camera";
  if (/(dual.*wide|雙廣角|双广角)/i.test(label)) return "Rear dual wide-angle camera";
  if (/telephoto|望遠|長焦|长焦/i.test(label)) return "Telephoto camera";
  if (facingMode === "user" || /front|前置|前鏡頭|前摄/i.test(label)) return "Front camera";
  if (facingMode === "environment" || /back|rear|後置|后置/i.test(label)) return "Rear camera";
  // Keep English hardware names, and give other device labels a neutral name.
  return /^[\x20-\x7e]+$/.test(label) ? label : `Camera ${index + 1}`;
}

async function refreshCameraList() {
  const select = document.querySelector("#camera-select");
  const settings = camera?.srcObject.getVideoTracks()[0]?.getSettings();
  const active = settings?.deviceId;
  const devices = await navigator.mediaDevices.enumerateDevices();
  const inputs = devices.filter((device) => device.kind === "videoinput" && device.deviceId);
  const labels = inputs.map((device, index) => cameraOptionLabel(
    device.label, device.deviceId === active ? settings?.facingMode : undefined, index,
  ));
  select.replaceChildren(new Option("Automatic", ""));
  inputs.forEach((device, index) => {
    const label = labels[index];
    const duplicate = labels.indexOf(label) !== labels.lastIndexOf(label);
    select.add(new Option(duplicate ? `${label} (${index + 1})` : label, device.deviceId));
  });
  if (inputs.some((device) => device.deviceId === active)) select.value = active;
}

async function startHandTracking(deviceId = "") {
  const status = document.querySelector("#camera-status");
  const select = document.querySelector("#camera-select");
  const retry = document.querySelector("#camera-retry");
  select.disabled = true;
  retry.hidden = true;
  status.textContent = "Opening camera…";
  camera?.srcObject.getTracks().forEach((track) => track.stop());
  camera = null;
  fingertips = null;
  const previousTracking = trackingLoop;

  let stream;
  try {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Camera access needs HTTPS or localhost.");
    }
    const source = deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: "environment" } };
    stream = await navigator.mediaDevices.getUserMedia({
      video: { ...source, width: { ideal: 640 }, height: { ideal: 480 } },
      audio: false,
    });
    const video = document.createElement("video");
    video.srcObject = stream;
    video.muted = true;
    video.playsInline = true;
    await video.play();
    video.width = video.videoWidth;
    video.height = video.videoHeight;
    camera = video;
    updateMirror();
    stream.getVideoTracks()[0].addEventListener("ended", () => {
      if (camera !== video) return;
      camera = null;
      fingertips = null;
      status.textContent = "Camera disconnected. Select a camera or restart it.";
      retry.hidden = false;
    });
    await refreshCameraList().catch(console.warn);
    status.textContent = "Loading HandPose…";
    if (!handDetector) {
      const detector = ml5.handPose({ maxHands: 1, flipped: false });
      handDetector = detector.ready.then(() => detector);
      handDetector.catch(() => { handDetector = null; });
    }
    const detector = await handDetector;
    await previousTracking;
    if (camera === video) trackingLoop = trackHands(video, detector, status, retry);
  } catch (error) {
    stream?.getTracks().forEach((track) => track.stop());
    camera = null;
    const cameraErrors = {
      NotAllowedError: "Camera permission denied. Allow access in your browser, then restart.",
      NotFoundError: "No camera found. Connect a camera or open this page on your phone.",
      NotReadableError: "Camera is busy. Close other apps using it, then restart.",
      OverconstrainedError: "This camera is unavailable. Choose Automatic or another camera.",
    };
    const message = navigator.mediaDevices
      ? cameraErrors[error.name] || "Could not start the camera or HandPose. Try restarting."
      : "Camera access requires HTTPS or localhost.";
    status.textContent = message;
    retry.hidden = false;
    console.error(error);
  } finally {
    select.disabled = false;
  }
}

async function trackHands(video, detector, status, retry) {
  // Infer on the same square crop that the user sees. A canvas also gives
  // the model one consistent pixel size across phone camera orientations.
  const frame = document.createElement("canvas");
  frame.width = frame.height = PANEL;
  const context = frame.getContext("2d");
  try {
    while (camera === video) {
      const crop = cameraCrop();
      context.drawImage(video, crop.x, crop.y, crop.size, crop.size, 0, 0, PANEL, PANEL);
      const [hand] = await detector.detect(frame);
      if (camera !== video) return;
      const index = hand && mapCameraPoint(hand.index_finger_tip);
      const thumb = hand && mapCameraPoint(hand.thumb_tip);
      const now = performance.now();
      const elapsed = now - lastHandFrame;
      const previous = elapsed <= 250 ? fingertips : null;
      fingertips = index ? {
        index: smoothPoint(index, previous?.index, elapsed),
        thumb: smoothPoint(thumb, previous?.thumb, elapsed),
      } : null;
      lastHandFrame = now;
      const message = index
        ? mode === "Magnify" && !thumb
          ? "Index fingertip detected. Keep your thumb inside the preview."
          : "Index fingertip detected."
        : hand
          ? "Hand detected. Move your index fingertip into the preview."
          : "HandPose ready. Hold your open hand in the centre of the preview.";
      if (status.textContent !== message) status.textContent = message;
      await new Promise(requestAnimationFrame);
    }
  } catch (error) {
    if (camera !== video) return;
    fingertips = null;
    status.textContent = "Hand tracking stopped. Restart the camera to try again.";
    retry.hidden = false;
    console.error(error);
  }
}

function smoothPoint(point, previous, elapsed) {
  if (!point || !previous) return point;
  // Keep deliberate gestures responsive while damping small landmark changes.
  const distance = Math.hypot(point.x - previous.x, point.y - previous.y);
  const timeConstant = 95 / (1 + distance / 18);
  const weight = 1 - Math.exp(-elapsed / timeConstant);
  return {
    x: previous.x + (point.x - previous.x) * weight,
    y: previous.y + (point.y - previous.y) * weight,
  };
}

function updateMirror() {
  const facing = camera?.srcObject.getVideoTracks()[0]?.getSettings().facingMode;
  mirrorCamera = mirrorOverride ?? (facing !== "environment");
  fingertips = null;
  document.querySelector("#camera-mirror").setAttribute("aria-pressed", String(mirrorCamera));
}

async function detectPhotoPoses() {
  const status = document.querySelector("#pose-status");
  try {
    const detector = ml5.bodyPose("MoveNet", {
      modelType: "MULTIPOSE_LIGHTNING",
      multiPoseMaxDimension: 384,
      enableTracking: false,
      enableSmoothing: false,
    });
    await detector.ready;
    connections = detector.getConnections();
    const detected = await detector.detect(photo);
    poses = detected.filter((pose) => pose.box);
    // Recheck the foreground at a larger scale when figures overlap.
    try {
      const focusedDetector = ml5.bodyPose("MoveNet", {
        modelType: "SINGLEPOSE_THUNDER",
        enableSmoothing: false,
      });
      await focusedDetector.ready;
      const cropWidth = Math.ceil(photo.width * 0.55);
      for (const offset of [0, photo.width - cropWidth]) {
        const crop = photo.get(offset, 0, cropWidth, photo.height);
        for (const pose of await focusedDetector.detect(crop)) {
          const keypoints = pose.keypoints.map((point) => ({ ...point, x: point.x + offset }));
          const visible = keypoints.filter((point) => point.confidence >= 0.45);
          if (visible.length < 8) continue;
          const xMin = Math.min(...visible.map((point) => point.x)) - 14;
          const xMax = Math.max(...visible.map((point) => point.x)) + 14;
          const yMin = Math.min(...visible.map((point) => point.y)) - 18;
          const yMax = Math.max(...visible.map((point) => point.y)) + 12;
          const box = { xMin, xMax, yMin, yMax, width: xMax - xMin, height: yMax - yMin };
          const center = (xMin + xMax) / 2;
          if (box.height < photo.height * 0.35 || (center < photo.width / 2) !== (offset === 0)) continue;
          if (poses.some(({ box: existing }) => overlappingPose(box, existing))) continue;
          poses.push({ box, keypoints });
        }
      }
    } catch (error) {
      console.warn("Supplementary pose pass unavailable:", error);
    }
    status.textContent = poses.length
      ? `BodyPose ready. ${poses.length} detected in the photo.`
      : "BodyPose found no people in this photo.";
  } catch (error) {
    status.textContent = "BodyPose unavailable. Check your internet connection and reload.";
    console.error(error);
  }
}

function overlappingPose(a, b) {
  const width = Math.max(0, Math.min(a.xMax, b.xMax) - Math.max(a.xMin, b.xMin));
  const height = Math.max(0, Math.min(a.yMax, b.yMax) - Math.max(a.yMin, b.yMin));
  return width * height > 0.5 * Math.min(a.width * a.height, b.width * b.height);
}

function cameraCrop() {
  const size = Math.min(camera.videoWidth, camera.videoHeight);
  return { x: (camera.videoWidth - size) / 2, y: (camera.videoHeight - size) / 2, size };
}

function mapCameraPoint(point) {
  if (!point) return null;
  const x = mirrorCamera ? PANEL - point.x : point.x;
  const y = point.y;
  return x >= 0 && x <= PANEL && y >= 0 && y <= PANEL ? { x, y } : null;
}

function draw() {
  background("#101932");
  if (camera?.readyState >= 2) {
    const crop = cameraCrop();
    const ctx = drawingContext;
    ctx.save();
    ctx.translate(CAMERA_X + (mirrorCamera ? PANEL : 0), 0);
    if (mirrorCamera) ctx.scale(-1, 1);
    ctx.drawImage(camera, crop.x, crop.y, crop.size, crop.size, 0, 0, PANEL, PANEL);
    ctx.restore();
  }

  image(mode === "Reveal" ? blurred : photo, 0, 0, PANEL, PANEL);
  if (!fingertips || performance.now() - lastHandFrame > 650) return;
  const { index, thumb } = fingertips;
  const ctx = drawingContext;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, PANEL, PANEL);
  ctx.clip();
  if (mode === "Reveal") drawReveal(index);
  if (mode === "Magnify" && thumb) {
    drawLens(index, thumb);
    marker(thumb.x, thumb.y, "#ffcf60");
  }
  if (mode === "Pose") drawSelectedPose(index);
  marker(index.x, index.y, "#52f0d1");
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.rect(CAMERA_X, 0, PANEL, PANEL);
  ctx.clip();
  if (mode === "Magnify" && thumb) {
    marker(CAMERA_X + thumb.x, thumb.y, "#ffcf60");
  }
  marker(CAMERA_X + index.x, index.y, "#52f0d1");
  ctx.restore();
}

function drawReveal(point) {
  const ctx = drawingContext;
  ctx.save();
  ctx.beginPath();
  ctx.rect(point.x - REVEAL_WIDTH / 2, point.y - REVEAL_HEIGHT / 2, REVEAL_WIDTH, REVEAL_HEIGHT);
  ctx.clip();
  image(photo, 0, 0, PANEL, PANEL);
  ctx.restore();
}

function drawLens(index, thumb) {
  const x = (index.x + thumb.x) / 2;
  const y = (index.y + thumb.y) / 2;
  const distance = Math.hypot(index.x - thumb.x, index.y - thumb.y);
  const zoom = Math.min(3.5, 1 + Math.max(0, distance - PINCH_THRESHOLD) / 70);
  const ctx = drawingContext;
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, LENS_RADIUS, 0, TWO_PI);
  ctx.clip();
  image(photo, x * (1 - zoom), y * (1 - zoom), PANEL * zoom, PANEL * zoom);
  ctx.restore();

  noFill();
  stroke("#ffffff");
  strokeWeight(2);
  circle(x, y, 2 * LENS_RADIUS);
}

function drawSelectedPose(pointer) {
  const x = pointer.x * photo.width / PANEL;
  const y = pointer.y * photo.height / PANEL;
  let selected = null;
  let nearest = Infinity;
  for (const pose of poses) {
    const { xMin, xMax, yMin, yMax } = pose.box;
    if (x < xMin || x > xMax || y < yMin || y > yMax) continue;
    const distance = Math.hypot(x - (xMin + xMax) / 2, y - (yMin + yMax) / 2);
    if (distance < nearest) {
      selected = pose;
      nearest = distance;
    }
  }
  if (!selected) return;

  const sx = PANEL / photo.width;
  const sy = PANEL / photo.height;
  stroke("#52f0d1");
  strokeWeight(3);
  for (const [first, second] of connections) {
    const a = selected.keypoints[first];
    const b = selected.keypoints[second];
    if (a.confidence >= CONFIDENCE && b.confidence >= CONFIDENCE) {
      line(a.x * sx, a.y * sy, b.x * sx, b.y * sy);
    }
  }
  for (const point of selected.keypoints) {
    if (point.confidence >= CONFIDENCE) marker(point.x * sx, point.y * sy, "#52f0d1");
  }
}

function marker(x, y, color) {
  stroke("#121a20");
  strokeWeight(2);
  fill(color);
  circle(x, y, 10);
}

function selectMode(shortcut) {
  const next = MODES[shortcut];
  if (typeof next !== "string") return;
  mode = next;
  document.querySelector("#mode-help").textContent = MODE_HELP[mode];
  for (const button of document.querySelectorAll("[data-mode]")) {
    button.setAttribute("aria-pressed", String(button.dataset.mode === shortcut));
  }
}

function keyReleased() {
  selectMode(key.toLowerCase());
}

