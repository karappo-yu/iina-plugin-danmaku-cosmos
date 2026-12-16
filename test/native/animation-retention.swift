// WebKit bug 318856: canceled animations can retain the timeline, effect and DOM.
// This isolated WKWebView needs a visible window for requestAnimationFrame.
import Cocoa
import WebKit

@MainActor final class AnimationRetentionTest: NSObject, WKNavigationDelegate {
  let root: URL
  var web: WKWebView!
  var window: NSWindow!
  var rows: [[String: Any]] = []

  init(root: URL) { self.root = root }

  func start() {
    let config = WKWebViewConfiguration()
    web = WKWebView(frame: CGRect(x: 0, y: 0, width: 640, height: 360), configuration: config)
    web.navigationDelegate = self
    window = NSWindow(contentRect: CGRect(x: 70, y: 70, width: 640, height: 360),
      styleMask: [.titled], backing: .buffered, defer: false)
    window.title = "Danmaku animation retention regression"
    window.contentView = web
    window.orderFrontRegardless()
    let testRun = UUID().uuidString
    let engine = root.appendingPathComponent("overlay/lib/niconicomments.min.js").absoluteString + "?native-test=" + testRun
    let overlay = root.appendingPathComponent("overlay/main.js").absoluteString + "?native-test=" + testRun
    let css = root.appendingPathComponent("overlay/index.css").absoluteString + "?native-test=" + testRun
    let html = """
      <meta charset="utf-8"><link rel="stylesheet" href="\(css)">
      <div id="danmaku-viewport"><canvas id="niconicomments-canvas"></canvas></div>
      <script>window.iina={listeners:{},onMessage(n,f){this.listeners[n]=f},postMessage(){},
        emit(n,d){this.listeners[n](d)}};</script>
      <script src="\(engine)"></script><script src="\(overlay)"></script>
      <script>
      window.animationRefs=[];window.seenAnimations=new WeakSet();
      const originalGetAnimations=Element.prototype.getAnimations;
      Element.prototype.getAnimations=function(...args){
        const animations=originalGetAnimations.apply(this,args);
        if(this.hasAttribute('data-dm-comment'))for(const animation of animations){
          if(!seenAnimations.has(animation)){seenAnimations.add(animation);animationRefs.push(new WeakRef(animation))}
        }
        return animations;
      };
      window.loadBatch=(id,speed=1)=>{
        const comments=Array.from({length:200},(_,index)=>({id:index,no:index,vpos:0,
          content:'comment '+index,date:1700000000,date_usec:0,owner:false,premium:false,
          mail:['naka'],user_id:index+1,layer:-1,is_my_post:false}));
        iina.emit('load-danmaku',{loadId:id,comments,canvasMode:'css',
          playback:{enabled:true,time:0,paused:false,speed}});
      };
      window.gcState=()=>JSON.stringify({observed:animationRefs.length,
        alive:animationRefs.filter(ref=>ref.deref()).length,
        ordinaryAlive:!!ordinaryRef.deref(),nodes:document.querySelectorAll('[data-dm-comment]').length,
        rendererPresent:niconiComments!==null});
      window.motionState=()=>JSON.stringify({frameNodes:niconiComments.cssRenderer.frameDrivenElements.size,
        active:niconiComments.cssRenderer.activeElements.size,continuous:niconiComments.needsContinuousCSSDraw(),
        handoff:niconiComments.cssRenderer.frameHandoffPending,
        returning:niconiComments.cssRenderer.frameReturnPending,
        animations:document.getAnimations().length});
      window.runSpeedChangeBridge=target=>{
        iina.emit('playback-speed',{speed:target});
        const base=Number.isFinite(niconiComments.lastVpos)?niconiComments.lastVpos:0;
        const before=motionState();
        niconiComments.drawCanvas(base+0.5,true);
        const handoff=motionState();
        niconiComments.drawCanvas(base+1.5,true);
        const returned=motionState();
        return JSON.stringify({before,handoff,returned});
      };
      </script>
      """
    let file = FileManager.default.temporaryDirectory.appendingPathComponent("danmaku-animation-\(getpid()).html")
    try! html.write(to: file, atomically: true, encoding: .utf8)
    web.loadFileURL(file, allowingReadAccessTo: URL(fileURLWithPath: "/"))
  }

  func evaluate(_ source: String) async -> Any? {
    await withCheckedContinuation { continuation in
      web.evaluateJavaScript(source) { value, error in
        if let error = error { print("JavaScript error:", error) }
        continuation.resume(returning: value)
      }
    }
  }

  func wait(_ seconds: Double) async { try? await Task.sleep(nanoseconds: UInt64(seconds * 1e9)) }

  func motionAfterFrames() async -> String {
    await withCheckedContinuation { continuation in
      web.callAsyncJavaScript("await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))); return motionState();",
        arguments: [:], in: nil, in: .page) { result in
        switch result {
        case .success(let value): continuation.resume(returning: value as? String ?? "{}")
        case .failure(let error): print("Motion frame error:", error); continuation.resume(returning: "{}")
        }
      }
    }
  }

  func collect() async {
    web.configuration.processPool.perform(NSSelectorFromString("_garbageCollectJavaScriptObjectsForTesting"))
    await wait(0.3)
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    Task {
      guard web.configuration.processPool.responds(to: NSSelectorFromString("_garbageCollectJavaScriptObjectsForTesting")) else {
        print("SKIP: this WebKit does not expose the test GC selector")
        exit(77)
      }
      var passed = true
      _ = await evaluate("loadBatch(1,2)")
      await wait(0.3)
      let fastLoaded = await motionAfterFrames()
      print("Non-1x load:", fastLoaded)
      let fastLoadedRow = (try? JSONSerialization.jsonObject(with: Data(fastLoaded.utf8))) as? [String: Any]
      passed = passed && fastLoadedRow?["frameNodes"] as? Int == 0 &&
        fastLoadedRow?["active"] as? Int == 200 &&
        fastLoadedRow?["animations"] as? Int == 200 &&
        fastLoadedRow?["continuous"] as? Bool == false
      _ = await evaluate("iina.emit('clear-danmaku',{clearId:2});void 0")
      await wait(0.3)

      for cycle in 0..<3 {
        _ = await evaluate("loadBatch(\(cycle * 2 + 3))")
        await wait(0.3)
        let loaded = await motionAfterFrames()
        let loadedRow = (try? JSONSerialization.jsonObject(with: Data(loaded.utf8))) as? [String: Any]
        passed = passed && loadedRow?["frameNodes"] as? Int == 0 &&
          loadedRow?["active"] as? Int == 200 && loadedRow?["animations"] as? Int == 200 &&
          loadedRow?["continuous"] as? Bool == false

        for target in [2.0, 1.0] {
          let bridgeText = await evaluate("runSpeedChangeBridge(\(target))") as? String ?? "{}"
          print("Bridge \(cycle + 1) -> \(target)x:", bridgeText)
          guard let data = bridgeText.data(using: .utf8),
            let bridge = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
            let handoffText = bridge["handoff"] as? String,
            let returnedText = bridge["returned"] as? String,
            let handoff = try? JSONSerialization.jsonObject(with: Data(handoffText.utf8)) as? [String: Any],
            let returned = try? JSONSerialization.jsonObject(with: Data(returnedText.utf8)) as? [String: Any] else {
            print("FAIL: no usable bridge result"); exit(1)
          }
          passed = passed && handoff["frameNodes"] as? Int == 200 &&
            handoff["animations"] as? Int == 0 && handoff["continuous"] as? Bool == true &&
            handoff["returning"] as? Bool == true &&
            returned["frameNodes"] as? Int == 0 && returned["animations"] as? Int == 200 &&
            returned["continuous"] as? Bool == false
          await wait(0.3)
          let settled = await motionAfterFrames()
          let settledRow = (try? JSONSerialization.jsonObject(with: Data(settled.utf8))) as? [String: Any]
          passed = passed && settledRow?["frameNodes"] as? Int == 0 &&
            settledRow?["animations"] as? Int == 200 && settledRow?["continuous"] as? Bool == false
        }

        await wait(4.1)
        _ = await evaluate("iina.emit('clear-danmaku',{clearId:\(cycle * 2 + 4)});window.ordinaryRef=new WeakRef({sentinel:1});void 0")
        // Let pending native animation tasks settle before testing collection.
        await wait(0.3)
        await collect(); await collect()
        guard let text = await evaluate("gcState()") as? String,
          let data = text.data(using: .utf8),
          let row = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
          print("FAIL: no usable GC result"); exit(1)
        }
        rows.append(row)
        print("Cycle \(cycle + 1):", text); fflush(stdout)
        let previousObserved = cycle == 0 ? 0 : rows[cycle - 1]["observed"] as? Int ?? 0
        let observed = row["observed"] as? Int ?? 0
        passed = passed && observed - previousObserved >= 400 &&
          row["alive"] as? Int == 0 && row["ordinaryAlive"] as? Bool == false &&
          row["nodes"] as? Int == 0 && row["rendererPresent"] as? Bool == false
      }
      print(passed ? "PASS: exposed animation wrappers were collected" : "FAIL: animation wrappers survived cleanup")
      exit(passed ? 0 : 1)
    }
  }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let rootPath = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : FileManager.default.currentDirectoryPath
MainActor.assumeIsolated {
  let test = AnimationRetentionTest(root: URL(fileURLWithPath: rootPath))
  test.start()
  app.run()
}
