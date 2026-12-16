XIAOMI DUAL MOTION CAMERA — progressive web app v4.2

INSTALL
- Extract all files into the same folder of an HTTPS static web server.
- Open index.html in Chrome on the Xiaomi phone. Use Chrome's menu to
  Install app / Add to Home screen; launch from its home screen icon.
- App display is completely black, with no previews, controls or status text.
  Tap anywhere once to start both cameras, and allow camera permission.
  Tap again to stop both; tap again to restart. Leaving the app permanently
  stops the streams. When another app comes to the foreground, monitoring
  continues on available frames on a best-effort basis.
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
  supported by native camera apps. An ended camera or persistent foreground camera stall stops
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

CHROME COMPATIBILITY FIX
- Torch controls are sent in their own applyConstraints calls, with no width,
  height, facingMode, resizeMode or frame-rate settings. Resolution calls
  are built from scratch and contain only ordinary video constraints.
- Camera opening no longer includes torch in getUserMedia constraints.
  The app never asks for torch activation. Where supported it explicitly
  turns torch off in a separate call; stops if the browser reports torch on.
- This addresses Chrome's "Mixing ImageCapture and non-ImageCapture
  constraints is not currently supported" exception.
- If a different error occurs, the dialog reports the version, the stage
  and browser error, to distinguish a device concurrency issue from a
  settings issue.
- Replace all files on the HTTPS server. Open the app online, reload,
  then close and reopen. If the old version persists, clear site data
  for just that app's URL (this also resets camera/download permissions).

BACKGROUND MODE (BEST EFFORT)
- Switch to another app after starting both cameras. The motion timer and
  both streams are retained if the browser allows it. Pixel processing
  and PNG download requests proceed on fresh frames while hidden.
- A hidden stream that is temporarily muted or stalled is not treated as
  a fatal timeout. After more than two seconds without fresh frames, motion
  history is reset; monitoring resumes on the next frames.
- If a camera ends, both are stopped; error notice is shown when returning
  to the foreground. Wake lock is released while hidden and requested again
  on return. No attempt is made to bypass Android privacy indicators,
  permission controls, operating-system suspension, or browser download
  restrictions.
- Android can suspend the browser, freeze its JavaScript, or revoke camera
  access, and background downloads may be blocked. No capture is possible
  while suspended or after the page is destroyed. Verify in Downloads
  by testing motion during a short switch to another application.
- For dependable ongoing background capture, a native Android app using
  a camera foreground service, user-initiated capture, and an ongoing
  notification is the appropriate architecture. Hardware concurrency and
  OS restrictions still apply.
