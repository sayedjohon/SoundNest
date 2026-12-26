import AVFoundation
import Cocoa
import CoreAudio
import WebKit

private let serverURL = URL(string: "http://127.0.0.1:8765")!
private let logURL = URL(fileURLWithPath: "/Volumes/Transecnd/projects/soundnest/data/mac_app.log")

private func appLog(_ msg: String) {
    let line = "[\(ISO8601DateFormatter().string(from: Date()))] \(msg)\n"
    if let data = line.data(using: .utf8) {
        if FileManager.default.fileExists(atPath: logURL.path) {
            if let handle = try? FileHandle(forWritingTo: logURL) {
                handle.seekToEndOfFile()
                handle.write(data)
                try? handle.close()
            }
        } else {
            try? data.write(to: logURL)
        }
    }
}

/// Low-latency single-player native macOS audio engine.
/// Strictly holds ONE AVAudioPlayer in memory at a time so RAM never grows.
final class NativeAudioEngine: NSObject, AVAudioPlayerDelegate {
    private var player: AVAudioPlayer?
    private var currentFileId: String?
    private var currentLoop = false
    private var currentVolume: Float = 1.0
    private var tickTimer: Timer?
    private var pathCache: [String: String] = [:]
    private var pathOrder: [String] = []
    private let maxCache = 500
    weak var webView: WKWebView?

    private func emitState(event: String? = nil) {
        guard let wv = webView else { return }
        let ct = player?.currentTime ?? 0
        let dur = player?.duration ?? 0
        let paused = !(player?.isPlaying ?? false)
        let evJS = event.map { "'\($0)'" } ?? "null"
        let js = "window.__ffNativeAudioState && window.__ffNativeAudioState(\(ct), \(dur), \(paused), \(evJS));"
        DispatchQueue.main.async {
            wv.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    private func startTimer() {
        stopTimer()
        let t = Timer.scheduledTimer(withTimeInterval: 1.0 / 30.0, repeats: true) { [weak self] _ in
            guard let self = self, let p = self.player, p.isPlaying else {
                self?.stopTimer()
                return
            }
            self.emitState(event: "timeupdate")
        }
        RunLoop.main.add(t, forMode: .common)
        tickTimer = t
    }

    private func stopTimer() {
        tickTimer?.invalidate()
        tickTimer = nil
    }

    private func releasePlayer() {
        stopTimer()
        player?.stop()
        player?.delegate = nil
        player = nil
        currentFileId = nil
    }

    private func cachePath(id: String, path: String) {
        if pathCache[id] == nil {
            pathOrder.append(id)
            if pathOrder.count > maxCache {
                let old = pathOrder.removeFirst()
                pathCache.removeValue(forKey: old)
            }
        }
        pathCache[id] = path
    }

    private func resolvePath(fileId: String, completion: @escaping (String?) -> Void) {
        if let cached = pathCache[fileId] {
            completion(cached)
            return
        }
        let encoded = fileId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? fileId
        guard let url = URL(string: "http://127.0.0.1:8765/api/files/\(encoded)") else {
            completion(nil)
            return
        }
        URLSession.shared.dataTask(with: url) { [weak self] data, _, _ in
            guard let data = data,
                  let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let path = obj["path"] as? String, !path.isEmpty else {
                DispatchQueue.main.async { completion(nil) }
                return
            }
            DispatchQueue.main.async {
                self?.cachePath(id: fileId, path: path)
                completion(path)
            }
        }.resume()
    }

    func play(fileId: String, startOffset: Double, loop: Bool, volume: Double) {
        currentLoop = loop
        currentVolume = Float(max(0.0, min(1.0, volume)))

        if currentFileId == fileId, let p = player {
            p.numberOfLoops = loop ? -1 : 0
            p.volume = currentVolume
            if startOffset >= 0 {
                p.currentTime = min(startOffset, max(0, p.duration - 0.01))
            }
            p.play()
            startTimer()
            emitState(event: "play")
            return
        }

        // Release previous player immediately before loading next clip
        releasePlayer()
        let requestedId = fileId
        currentFileId = requestedId

        resolvePath(fileId: requestedId) { [weak self] path in
            guard let self = self, self.currentFileId == requestedId else { return }
            guard let path = path, FileManager.default.fileExists(atPath: path) else {
                self.fallback(fileId: requestedId)
                return
            }
            do {
                let p = try AVAudioPlayer(contentsOf: URL(fileURLWithPath: path))
                p.delegate = self
                p.numberOfLoops = self.currentLoop ? -1 : 0
                p.volume = self.currentVolume
                p.prepareToPlay()
                if startOffset > 0 {
                    p.currentTime = min(startOffset, max(0, p.duration - 0.01))
                }
                if p.play() {
                    self.player = p
                    self.startTimer()
                    self.emitState(event: "play")
                } else {
                    self.fallback(fileId: requestedId)
                }
            } catch {
                appLog("NATIVE AUDIO FALLBACK (\(error.localizedDescription)): \(path)")
                self.fallback(fileId: requestedId)
            }
        }
    }

    private func fallback(fileId: String) {
        releasePlayer()
        guard let wv = webView else { return }
        let safeId = fileId.replacingOccurrences(of: "'", with: "\\'")
        DispatchQueue.main.async {
            wv.evaluateJavaScript("window.__ffNativeAudioFallback && window.__ffNativeAudioFallback('\(safeId)');", completionHandler: nil)
        }
    }

    func pause() {
        player?.pause()
        stopTimer()
        emitState(event: "pause")
    }

    func seek(_ seconds: Double) {
        guard let p = player else { return }
        p.currentTime = max(0, min(seconds, max(0, p.duration - 0.01)))
        emitState(event: "timeupdate")
    }

    func setLoop(_ loop: Bool) {
        currentLoop = loop
        player?.numberOfLoops = loop ? -1 : 0
    }

    func setVolume(_ vol: Double) {
        currentVolume = Float(max(0.0, min(1.0, vol)))
        player?.volume = currentVolume
    }

    func stop() {
        releasePlayer()
    }

    func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        stopTimer()
        emitState(event: "ended")
    }
}

/// Lightweight JS shim injected ONLY inside SoundNest.app (zero edits to web/src/).
/// Intercepts <audio src="/api/audio/{id}"> calls and routes them straight to AVAudioPlayer
/// on disk, eliminating WKWebView's slow multi-pass HTTP 206 byte-range probing.
private let audioShimJS = """
(function() {
  if (window.__ffNativeAudioInstalled) return;
  window.__ffNativeAudioInstalled = true;

  var bridge = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.nativeAudio;
  if (!bridge) return;

  var state = { fileId: null, currentTime: 0, duration: 0, paused: true, loop: false, volume: 1, pendingSeek: null, activeEl: null, fallbackMode: false };

  function extractId(src) {
    if (!src) return null;
    try {
      var u = new URL(src, window.location.origin);
      var m = u.pathname.match(/^\\/api\\/audio\\/([^\\/]+)/);
      return m ? decodeURIComponent(m[1]) : null;
    } catch (e) { return null; }
  }

  window.__ffNativeAudioState = function(ct, dur, paused, ev) {
    state.currentTime = ct || 0;
    state.duration = dur || 0;
    state.paused = !!paused;
    if (state.activeEl && ev && !state.fallbackMode) {
      try { state.activeEl.dispatchEvent(new Event(ev)); } catch (e) {}
    }
  };

  window.__ffNativeAudioFallback = function(fileId) {
    if (state.fileId !== fileId || !state.activeEl) return;
    state.fallbackMode = true;
    state.paused = false;
    origPlay.call(state.activeEl).catch(function() {});
  };

  var proto = HTMLMediaElement.prototype;
  var origPlay = proto.play;
  var origPause = proto.pause;
  var srcDesc = Object.getOwnPropertyDescriptor(proto, 'src');
  var ctDesc = Object.getOwnPropertyDescriptor(proto, 'currentTime');
  var durDesc = Object.getOwnPropertyDescriptor(proto, 'duration');
  var pausedDesc = Object.getOwnPropertyDescriptor(proto, 'paused');
  var loopDesc = Object.getOwnPropertyDescriptor(proto, 'loop');
  var volDesc = Object.getOwnPropertyDescriptor(proto, 'volume');

  Object.defineProperty(proto, 'src', {
    configurable: true,
    get: function() { return srcDesc.get.call(this); },
    set: function(val) {
      var id = extractId(val);
      if (this.tagName === 'AUDIO' && id) {
        state.activeEl = this;
        state.fileId = id;
        state.fallbackMode = false;
        state.currentTime = 0;
        state.pendingSeek = 0;
        srcDesc.set.call(this, val);
        return;
      }
      if (this === state.activeEl) {
        bridge.postMessage({ cmd: 'stop' });
        state.fileId = null;
        state.activeEl = null;
        state.fallbackMode = false;
      }
      srcDesc.set.call(this, val);
    }
  });

  Object.defineProperty(proto, 'currentTime', {
    configurable: true,
    get: function() {
      if (this === state.activeEl && state.fileId && !state.fallbackMode) return state.currentTime;
      return ctDesc.get.call(this);
    },
    set: function(val) {
      if (this === state.activeEl && state.fileId && !state.fallbackMode) {
        var s = Math.max(0, Number(val) || 0);
        state.currentTime = s;
        state.pendingSeek = s;
        bridge.postMessage({ cmd: 'seek', time: s });
        return;
      }
      ctDesc.set.call(this, val);
    }
  });

  Object.defineProperty(proto, 'duration', {
    configurable: true,
    get: function() {
      if (this === state.activeEl && state.fileId && !state.fallbackMode && state.duration > 0) return state.duration;
      return durDesc.get.call(this);
    }
  });

  Object.defineProperty(proto, 'paused', {
    configurable: true,
    get: function() {
      if (this === state.activeEl && state.fileId && !state.fallbackMode) return state.paused;
      return pausedDesc.get.call(this);
    }
  });

  Object.defineProperty(proto, 'loop', {
    configurable: true,
    get: function() {
      if (this === state.activeEl && state.fileId && !state.fallbackMode) return state.loop;
      return loopDesc.get.call(this);
    },
    set: function(val) {
      var b = !!val;
      loopDesc.set.call(this, b);
      if (this === state.activeEl) {
        state.loop = b;
        bridge.postMessage({ cmd: 'loop', loop: b });
      }
    }
  });

  Object.defineProperty(proto, 'volume', {
    configurable: true,
    get: function() {
      if (this === state.activeEl && state.fileId && !state.fallbackMode) return state.volume;
      return volDesc.get.call(this);
    },
    set: function(val) {
      var v = Math.max(0, Math.min(1, Number(val)));
      volDesc.set.call(this, v);
      if (this === state.activeEl) {
        state.volume = v;
        bridge.postMessage({ cmd: 'volume', volume: v });
      }
    }
  });

  proto.play = function() {
    if (this === state.activeEl && state.fileId && !state.fallbackMode) {
      var start = state.pendingSeek !== null ? state.pendingSeek : state.currentTime;
      state.pendingSeek = null;
      state.paused = false;
      bridge.postMessage({ cmd: 'play', fileId: state.fileId, startOffset: start, loop: state.loop, volume: state.volume });
      return Promise.resolve();
    }
    return origPlay.call(this);
  };

  proto.pause = function() {
    if (this === state.activeEl && state.fileId && !state.fallbackMode) {
      state.paused = true;
      bridge.postMessage({ cmd: 'pause' });
      return;
    }
    return origPause.call(this);
  };
})();
"""

final class DraggableWebView: WKWebView, NSDraggingSource {
    private var lastMouseEvent: NSEvent?

    override func mouseDown(with event: NSEvent) {
        lastMouseEvent = event
        super.mouseDown(with: event)
    }

    override func mouseDragged(with event: NSEvent) {
        lastMouseEvent = event
        super.mouseDragged(with: event)
    }

    func draggingSession(_ session: NSDraggingSession, sourceOperationMaskFor context: NSDraggingContext) -> NSDragOperation {
        return .copy
    }

    func startNativeFileDrag(path: String) {
        guard FileManager.default.fileExists(atPath: path) else {
            appLog("DRAG ABORT: file missing -> \(path)")
            NSSound.beep()
            return
        }
        guard let win = self.window else { return }

        let dragEvent: NSEvent?
        if let e = lastMouseEvent, e.window === win,
           (e.type == .leftMouseDown || e.type == .leftMouseDragged) {
            dragEvent = e
        } else if let e = NSApp.currentEvent, e.window === win,
                  (e.type == .leftMouseDown || e.type == .leftMouseDragged) {
            dragEvent = e
        } else {
            let loc = win.convertPoint(fromScreen: NSEvent.mouseLocation)
            dragEvent = NSEvent.mouseEvent(
                with: .leftMouseDragged,
                location: loc,
                modifierFlags: [],
                timestamp: ProcessInfo.processInfo.systemUptime,
                windowNumber: win.windowNumber,
                context: nil,
                eventNumber: 0,
                clickCount: 1,
                pressure: 1.0
            )
        }
        guard let event = dragEvent else { return }

        let fileURL = URL(fileURLWithPath: path) as NSURL
        let item = NSDraggingItem(pasteboardWriter: fileURL)

        let icon = NSWorkspace.shared.icon(forFile: path)
        icon.size = NSSize(width: 48, height: 48)
        let localPoint = convert(event.locationInWindow, from: nil)
        item.setDraggingFrame(
            NSRect(x: localPoint.x - 24, y: localPoint.y - 24, width: 48, height: 48),
            contents: icon
        )
        appLog("DRAG START: \(path)")
        let session = beginDraggingSession(with: [item], event: event, source: self)
        session.draggingFormation = .none
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    private var window: NSWindow!
    private var webView: DraggableWebView!
    private let audioEngine = NativeAudioEngine()
    private var triedAutoStart = false
    private var defaultOutputListenerInstalled = false

    private func installDefaultOutputListener() {
        guard !defaultOutputListenerInstalled else { return }
        defaultOutputListenerInstalled = true
        var address = AudioObjectPropertyAddress(
            mSelector: kAudioHardwarePropertyDefaultOutputDevice,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        let status = AudioObjectAddPropertyListenerBlock(
            AudioObjectID(kAudioObjectSystemObject),
            &address,
            DispatchQueue.main
        ) { [weak self] _, _ in
            appLog("AUDIO DEVICE CHANGED: notifying WebView to reset AudioContext")
            self?.webView?.evaluateJavaScript(
                "window.dispatchEvent(new CustomEvent('ff-audio-device-changed'));",
                completionHandler: nil
            )
        }
        if status != noErr {
            appLog("AUDIO DEVICE LISTENER FAILED: OSStatus \(status)")
        }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        if let iconURL = Bundle.main.url(forResource: "AppIcon", withExtension: "icns"),
           let icon = NSImage(contentsOf: iconURL) {
            NSApp.applicationIconImage = icon
        }
        setupMenu()

        let contentController = WKUserContentController()
        contentController.add(self, name: "nativeDrag")
        contentController.add(self, name: "nativeAudio")
        contentController.addUserScript(
            WKUserScript(source: audioShimJS, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        )

        let config = WKWebViewConfiguration()
        config.userContentController = contentController
        config.mediaTypesRequiringUserActionForPlayback = []
        config.preferences.setValue(true, forKey: "developerExtrasEnabled")

        let frame = NSRect(x: 0, y: 0, width: 1380, height: 860)
        window = NSWindow(
            contentRect: frame,
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "SoundNest — SFX & Music Library"
        window.center()
        window.setFrameAutosaveName("SoundNestMainWindow")
        window.minSize = NSSize(width: 900, height: 600)

        webView = DraggableWebView(frame: frame, configuration: config)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = true
        audioEngine.webView = webView
        window.contentView = webView

        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)

        appLog("LAUNCH: loading \(serverURL.absoluteString) (native AVAudioPlayer active)")
        installDefaultOutputListener()
        webView.load(URLRequest(url: serverURL))
    }

    func applicationWillTerminate(_ notification: Notification) {
        audioEngine.stop()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        audioEngine.stop()
        return true
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let dict = message.body as? [String: Any] else { return }

        if message.name == "nativeDrag" {
            if let path = dict["path"] as? String, !path.isEmpty {
                DispatchQueue.main.async { [weak self] in
                    self?.webView.startNativeFileDrag(path: path)
                }
            }
            return
        }

        if message.name == "nativeAudio", let cmd = dict["cmd"] as? String {
            switch cmd {
            case "play":
                let fid = dict["fileId"] as? String ?? ""
                let start = dict["startOffset"] as? Double ?? 0
                let loop = dict["loop"] as? Bool ?? false
                let vol = dict["volume"] as? Double ?? 1.0
                if !fid.isEmpty { audioEngine.play(fileId: fid, startOffset: start, loop: loop, volume: vol) }
            case "pause":
                audioEngine.pause()
            case "seek":
                audioEngine.seek(dict["time"] as? Double ?? 0)
            case "loop":
                audioEngine.setLoop(dict["loop"] as? Bool ?? false)
            case "volume":
                audioEngine.setVolume(dict["volume"] as? Double ?? 1.0)
            case "stop":
                audioEngine.stop()
            default:
                break
            }
        }
    }

    // Required for <input type="file"> buttons ("Open file" in Studio, "Match audio" upload, etc.)
    func webView(
        _ webView: WKWebView,
        runOpenPanelWith parameters: WKOpenPanelParameters,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping ([URL]?) -> Void
    ) {
        let panel = NSOpenPanel()
        panel.canChooseFiles = true
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.resolvesAliases = true

        if let win = self.window {
            panel.beginSheetModal(for: win) { response in
                completionHandler(response == .OK ? panel.urls : nil)
            }
        } else {
            let response = panel.runModal()
            completionHandler(response == .OK ? panel.urls : nil)
        }
    }

    // Native macOS alert / confirm sheets so window.confirm() and window.alert() never silently return false
    func webView(
        _ webView: WKWebView,
        runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping () -> Void
    ) {
        let alert = NSAlert()
        alert.messageText = "SoundNest"
        alert.informativeText = message
        alert.addButton(withTitle: "OK")
        if let win = self.window {
            alert.beginSheetModal(for: win) { _ in completionHandler() }
        } else {
            alert.runModal()
            completionHandler()
        }
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (Bool) -> Void
    ) {
        let alert = NSAlert()
        alert.alertStyle = .warning
        alert.messageText = "SoundNest"
        alert.informativeText = message
        alert.addButton(withTitle: "Close Tab")
        alert.addButton(withTitle: "Cancel")
        if let win = self.window {
            alert.beginSheetModal(for: win) { response in
                completionHandler(response == .alertFirstButtonReturn)
            }
        } else {
            let response = alert.runModal()
            completionHandler(response == .alertFirstButtonReturn)
        }
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let downloadsDir = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Downloads")
        var dest = downloadsDir.appendingPathComponent(suggestedFilename)
        var counter = 1
        let base = dest.deletingPathExtension().lastPathComponent
        let ext = dest.pathExtension
        while FileManager.default.fileExists(atPath: dest.path) {
            let newName = ext.isEmpty ? "\(base) (\(counter))" : "\(base) (\(counter)).\(ext)"
            dest = downloadsDir.appendingPathComponent(newName)
            counter += 1
        }
        completionHandler(dest)
    }

    private func startServerInBackground() {
        let appDir = "/Volumes/Transecnd/projects/soundnest"
        let exe = "\(appDir)/.venv/bin/soundnest"
        guard FileManager.default.isExecutableFile(atPath: exe) else { return }

        appLog("AUTO-START: launching background server from \(exe)")
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/bin/bash")
        let cmd = """
        export UV_CACHE_DIR="\(appDir)/.cache/uv"
        export UV_PYTHON_INSTALL_DIR="\(appDir)/.cache/python"
        export HF_HOME="\(appDir)/.cache/huggingface"
        export npm_config_cache="\(appDir)/.cache/npm"
        mkdir -p "\(appDir)/data"
        cd "\(appDir)"
        nohup "\(exe)" serve --host 127.0.0.1 --port 8765 >> "\(appDir)/data/server.log" 2>&1 < /dev/null &
        """
        proc.arguments = ["-c", cmd]
        do {
            try proc.run()
        } catch {
            appLog("AUTO-START ERROR: \(error.localizedDescription)")
        }

        // Poll until server responds, then reload the WebView automatically
        pollServer(attemptsLeft: 30)
    }

    private func pollServer(attemptsLeft: Int) {
        guard attemptsLeft > 0 else { return }
        DispatchQueue.global(qos: .userInitiated).asyncAfter(deadline: .now() + 0.6) { [weak self] in
            var req = URLRequest(url: serverURL)
            req.timeoutInterval = 1.0
            URLSession.shared.dataTask(with: req) { _, resp, _ in
                if let http = resp as? HTTPURLResponse, http.statusCode < 500 {
                    DispatchQueue.main.async {
                        appLog("AUTO-START: server ready, reloading WebView")
                        self?.webView.load(URLRequest(url: serverURL))
                    }
                } else {
                    self?.pollServer(attemptsLeft: attemptsLeft - 1)
                }
            }.resume()
        }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if !triedAutoStart {
            triedAutoStart = true
            let html = """
            <!doctype html>
            <html><head><meta charset="utf-8"><style>
            body { background:#111; color:#eee; font-family:-apple-system,sans-serif; display:flex; align-items:center; justify-content:center; height:100vh; margin:0; text-align:center; }
            .card { max-width:440px; padding:32px; background:#1c1c1e; border-radius:14px; border:1px solid #333; }
            button { margin-top:16px; padding:10px 20px; border:none; border-radius:8px; background:#007aff; color:white; font-size:14px; cursor:pointer; }
            </style></head><body><div class="card">
            <h2>Starting SoundNest…</h2>
            <p style="color:#aaa">Launching the local audio server automatically. This takes a few seconds.</p>
            <button onclick="window.location='http://127.0.0.1:8765'">Retry</button>
            </div></body></html>
            """
            webView.loadHTMLString(html, baseURL: nil)
            startServerInBackground()
            return
        }
        let html = """
        <!doctype html>
        <html><head><meta charset="utf-8"><style>
        body { background:#111; color:#eee; font-family:-apple-system,sans-serif; display:flex; align-items:center; justify-content:center; height:100vh; margin:0; text-align:center; }
        .card { max-width:440px; padding:32px; background:#1c1c1e; border-radius:14px; border:1px solid #333; }
        button { margin-top:16px; padding:10px 20px; border:none; border-radius:8px; background:#3b82f6; color:white; font-size:14px; cursor:pointer; }
        </style></head><body><div class="card">
        <h2>SoundNest server isn't running yet</h2>
        <p style="color:#aaa">Make sure the Transcend drive is plugged in, or launch the SoundNest shortcut on your Desktop, then click Retry.</p>
        <button onclick="window.location='http://127.0.0.1:8765'">Retry</button>
        </div></body></html>
        """
        webView.loadHTMLString(html, baseURL: nil)
    }

    @objc private func reloadPage() {
        audioEngine.stop()
        webView.load(URLRequest(url: serverURL))
    }

    private func setupMenu() {
        let mainMenu = NSMenu()
        let appMenuItem = NSMenuItem()
        mainMenu.addItem(appMenuItem)
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "Reload SoundNest", action: #selector(reloadPage), keyEquivalent: "r")
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle: "Quit SoundNest", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appMenuItem.submenu = appMenu

        let editMenuItem = NSMenuItem()
        mainMenu.addItem(editMenuItem)
        let editMenu = NSMenu(title: "Edit")
        editMenu.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
        editMenu.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "Z")
        editMenu.addItem(NSMenuItem.separator())
        editMenu.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editMenuItem.submenu = editMenu

        NSApp.mainMenu = mainMenu
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let delegate = AppDelegate()
app.delegate = delegate
app.run()
