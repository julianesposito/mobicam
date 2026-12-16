XIAOMI DUAL MOTION CAMERA — progressive web app

INSTALL
- Extract all files into the same folder of an HTTPS static web server.
- Open index.html in Chrome on the Xiaomi phone. Use Chrome's menu to
  Install app / Add to Home screen; launch from its home screen icon.
- App display is completely black, with no previews, controls or status text.
  Tap anywhere once to start both cameras, and allow camera permission.
  Tap again to stop both; tap again to restart. Leaving the app permanently
  stops the streams. While hidden, motion monitoring is paused.
- Android/Chrome may show camera privacy indicators, permission dialogs,
  download prompts, and navigation UI. These are not hidden by the app.
  An error dialog appears if both cameras cannot run concurrently.
- Allow automatic/multiple downloads in Chrome if prompted. Wave a hand
  independently in front of each camera and check the Downloads folder.
  Files begin rear_motion_ or front_motion_ and include local timestamps.

CONCURRENT CAMERA BEHAVIOR
- Rear ("environment") and front ("user") are independent getUserMedia
  streams. Both must provide advancing frames before monitoring starts.
- Opens both streams then requests each camera's maximum browser-reported
  width and height independently with no fixed resolution or frame-rate cap.
  If the exact pair cannot be negotiated, it requests both maxima as ideal
  constraints, letting Chrome choose a supported combination. When maxima
  are not exposed, it requests a very large ideal width/height (16384).
  Actual negotiated dimensions may be lower; logged in browser console.
  No preset 1080p/720p fallback. Maximum still-photo sensor resolution is
  not guaranteed by the video capture API.
  The browser chooses the rear physical lens; the main sensor is not
  guaranteed by the standardized facingMode constraint.
- Android and Chrome may not expose concurrent camera support even if
  supported by native camera apps. A stalled or unavailable camera stops
  the pair; no sequential switching or silent single-camera fallback.
- Motion analysis is 160x120 at 5 Hz, sensitivity 70, requiring two
  consecutive positive comparisons, with five-second per-camera cooldown.
- Only a camera that detects qualifying motion downloads a full video
  frame. If both detect motion, both produce separate PNG files.
- Each camera's video and two canvases are detached from the document DOM.
  Only a temporary download anchor is appended, clicked and removed.
  No audio, external libraries, video uploads or requested flash activation.
- Screen Wake Lock requested while both streams run and app is visible,
  reacquired on returning and retried every 15 seconds when released.
  System restrictions, low battery or manually locking can interrupt use.
- No status display by design. Diagnostic messages are in browser console.
  Continuous dual-camera capture can heat the phone and drain its battery.
- Camera and wake lock require HTTPS. Offline shell cached after first load.
- To modify sensitivity or timing edit CONFIG in index.html.
- PNG files at maximum video resolution can be large; check storage,
  device temperature and browser canvas limits. Existing installs: upload
  all files to the same HTTPS folder, reopen online, close and relaunch.
