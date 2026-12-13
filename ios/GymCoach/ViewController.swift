import UIKit
import WebKit
import CoreMotion
import PhotosUI
import UniformTypeIdentifiers

/// Hosts the GymCoach web app (same files as Android) and provides the native bridge:
/// steps (CoreMotion), camera/gallery, HTTP for the AI, backup files and JS dialogs.
final class ViewController: UIViewController, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate,
    UIImagePickerControllerDelegate, UINavigationControllerDelegate, PHPickerViewControllerDelegate, UIDocumentPickerDelegate {

    private var web: WKWebView!
    private let pedometer = CMPedometer()
    private let defaults = UserDefaults.standard
    private var pendingId: String?
    private var pageLoaded = false
    private var lastPush = Date.distantPast
    private let bg = UIColor(red: 13 / 255, green: 17 / 255, blue: 16 / 255, alpha: 1)

    private static let dayFormatter: DateFormatter = {
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd"
        f.locale = Locale(identifier: "en_US_POSIX")
        return f
    }()

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = bg

        let ucc = WKUserContentController()
        ucc.add(self, name: "native")
        let cfg = WKWebViewConfiguration()
        cfg.userContentController = ucc
        cfg.websiteDataStore = .default()

        web = WKWebView(frame: view.bounds, configuration: cfg)
        web.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        web.isOpaque = false
        web.backgroundColor = bg
        web.scrollView.backgroundColor = bg
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.navigationDelegate = self
        web.uiDelegate = self
        if #available(iOS 16.4, *) { web.isInspectable = true }
        view.addSubview(web)

        NotificationCenter.default.addObserver(self, selector: #selector(appActive),
                                               name: UIApplication.didBecomeActiveNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(appInactive),
                                               name: UIApplication.willResignActiveNotification, object: nil)

        // Get fresh step history before the page computes today's targets (max 1.5 s wait).
        var started = false
        let start = { [weak self] in
            guard let self = self, !started else { return }
            started = true
            self.loadPage()
        }
        querySteps { start() }
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { start() }
    }

    private func loadPage() {
        let shim = WKUserScript(source: shimJS(), injectionTime: .atDocumentStart, forMainFrameOnly: true)
        web.configuration.userContentController.addUserScript(shim)
        guard let url = Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "www") else { return }
        web.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        pageLoaded = true
        startLiveSteps()
    }

    @objc private func appActive() {
        guard pageLoaded else { return }
        querySteps { }
        startLiveSteps()
    }

    @objc private func appInactive() {
        pedometer.stopUpdates()
    }

    // MARK: - JS shim (window.Native, same API as the Android bridge)

    private func shimJS() -> String {
        return """
        (function(){
          var post=function(m){window.webkit.messageHandlers.native.postMessage(m);};
          window.__stepsJson=JSON.stringify(\(stepsJSON()));
          window.__setSteps=function(j){window.__stepsJson=j;};
          window.Native={
            getSteps:function(){return window.__stepsJson;},
            requestStepPermission:function(){post({m:'perm'});},
            vibrate:function(){post({m:'vibrate'});},
            http:function(id,method,url,headers,body){post({m:'http',id:id,method:method,url:url,headers:headers,body:body});},
            pickImage:function(id,mode){post({m:'pickImage',id:id,mode:mode});},
            saveFile:function(id,name,content){post({m:'saveFile',id:id,name:name,content:content});},
            openFile:function(id){post({m:'openFile',id:id});},
            version:function(){return 'ios';}
          };
        })();
        """
    }

    private func js(_ code: String) {
        DispatchQueue.main.async { self.web.evaluateJavaScript(code, completionHandler: nil) }
    }

    private func reply(_ id: String?, _ ok: Bool, _ data: String) {
        guard let id = id,
              let payload = try? JSONSerialization.data(withJSONObject: [id, ok, data]),
              let s = String(data: payload, encoding: .utf8) else { return }
        js("window.__native.apply(null, \(s))")
    }

    // MARK: - Messages from JS

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let b = message.body as? [String: Any], let m = b["m"] as? String else { return }
        let id = b["id"] as? String
        switch m {
        case "http": doHttp(id, b)
        case "pickImage": pickImage(id, (b["mode"] as? String) ?? "gallery")
        case "saveFile": saveFile(id, (b["name"] as? String) ?? "gymcoach-backup.json", (b["content"] as? String) ?? "")
        case "openFile": openFile(id)
        case "perm": requestStepPermission()
        case "vibrate": UINotificationFeedbackGenerator().notificationOccurred(.success)
        default: break
        }
    }

    // MARK: - Steps

    private func stepsJSON() -> String {
        let days = (defaults.dictionary(forKey: "stepDays") as? [String: Int]) ?? [:]
        let status = CMPedometer.authorizationStatus()
        let obj: [String: Any] = [
            "available": CMPedometer.isStepCountingAvailable(),
            "granted": status == .authorized,
            "days": days
        ]
        guard let d = try? JSONSerialization.data(withJSONObject: obj), let s = String(data: d, encoding: .utf8) else {
            return "{\"available\":false,\"granted\":false,\"days\":{}}"
        }
        return s
    }

    private func pushSteps() {
        guard pageLoaded else { return }
        js("window.__setSteps && window.__setSteps(JSON.stringify(\(stepsJSON()))); window.onNativeResume && window.onNativeResume();")
    }

    /// The phone keeps 7 days of step history; read all 7 and remember them so older days survive.
    private func querySteps(_ done: @escaping () -> Void) {
        guard CMPedometer.isStepCountingAvailable() else { done(); return }
        let cal = Calendar.current
        let today0 = cal.startOfDay(for: Date())
        var days = (defaults.dictionary(forKey: "stepDays") as? [String: Int]) ?? [:]
        let lock = NSLock()
        let group = DispatchGroup()
        for i in 0..<7 {
            guard let s = cal.date(byAdding: .day, value: -i, to: today0),
                  let next = cal.date(byAdding: .day, value: 1, to: s) else { continue }
            let e = i == 0 ? Date() : next
            group.enter()
            pedometer.queryPedometerData(from: s, to: e) { data, _ in
                if let data = data {
                    lock.lock()
                    days[Self.dayFormatter.string(from: s)] = data.numberOfSteps.intValue
                    lock.unlock()
                }
                group.leave()
            }
        }
        group.notify(queue: .main) {
            if days.count > 400 {
                for k in days.keys.sorted().prefix(days.count - 400) { days.removeValue(forKey: k) }
            }
            self.defaults.set(days, forKey: "stepDays")
            self.pushSteps()
            done()
        }
    }

    private func startLiveSteps() {
        guard CMPedometer.isStepCountingAvailable(), CMPedometer.authorizationStatus() == .authorized else { return }
        let start = Calendar.current.startOfDay(for: Date())
        pedometer.startUpdates(from: start) { [weak self] data, _ in
            guard let self = self, let data = data else { return }
            DispatchQueue.main.async {
                var days = (self.defaults.dictionary(forKey: "stepDays") as? [String: Int]) ?? [:]
                days[Self.dayFormatter.string(from: start)] = data.numberOfSteps.intValue
                self.defaults.set(days, forKey: "stepDays")
                if Date().timeIntervalSince(self.lastPush) > 20 {
                    self.lastPush = Date()
                    self.pushSteps()
                }
            }
        }
    }

    private func requestStepPermission() {
        switch CMPedometer.authorizationStatus() {
        case .notDetermined:
            // Any query triggers the Motion & Fitness permission prompt.
            querySteps { self.startLiveSteps() }
        default:
            if let url = URL(string: UIApplication.openSettingsURLString) {
                UIApplication.shared.open(url)
            }
        }
    }

    // MARK: - HTTP (AI calls)

    private func doHttp(_ id: String?, _ b: [String: Any]) {
        guard let urlStr = b["url"] as? String, let url = URL(string: urlStr) else { reply(id, false, "Bad URL"); return }
        var req = URLRequest(url: url, timeoutInterval: 120)
        req.httpMethod = (b["method"] as? String) ?? "GET"
        if let hs = b["headers"] as? String, let hd = hs.data(using: .utf8),
           let headers = (try? JSONSerialization.jsonObject(with: hd)) as? [String: Any] {
            for (k, v) in headers { req.setValue("\(v)", forHTTPHeaderField: k) }
        }
        if let body = b["body"] as? String, !body.isEmpty { req.httpBody = body.data(using: .utf8) }
        URLSession.shared.dataTask(with: req) { [weak self] data, resp, err in
            guard let self = self else { return }
            if let err = err { self.reply(id, false, "Network error: \(err.localizedDescription)"); return }
            let status = (resp as? HTTPURLResponse)?.statusCode ?? 0
            let text = String(data: data ?? Data(), encoding: .utf8) ?? ""
            let obj: [String: Any] = ["status": status, "body": text]
            if let d = try? JSONSerialization.data(withJSONObject: obj), let s = String(data: d, encoding: .utf8) {
                self.reply(id, true, s)
            } else {
                self.reply(id, false, "Bad response")
            }
        }.resume()
    }

    // MARK: - Camera / gallery

    private func pickImage(_ id: String?, _ mode: String) {
        pendingId = id
        if mode == "camera" {
            guard UIImagePickerController.isSourceTypeAvailable(.camera) else {
                pendingId = nil; reply(id, false, "Camera not available"); return
            }
            let p = UIImagePickerController()
            p.sourceType = .camera
            p.delegate = self
            present(p, animated: true)
        } else {
            var cfg = PHPickerConfiguration()
            cfg.filter = .images
            cfg.selectionLimit = 1
            let p = PHPickerViewController(configuration: cfg)
            p.delegate = self
            present(p, animated: true)
        }
    }

    func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
        picker.dismiss(animated: true)
        let id = pendingId; pendingId = nil
        guard let img = info[.originalImage] as? UIImage else { reply(id, false, "No image"); return }
        deliver(img, id)
    }

    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
        picker.dismiss(animated: true)
        reply(pendingId, false, "cancelled"); pendingId = nil
    }

    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        let id = pendingId; pendingId = nil
        guard let provider = results.first?.itemProvider, provider.canLoadObject(ofClass: UIImage.self) else {
            reply(id, false, "cancelled"); return
        }
        provider.loadObject(ofClass: UIImage.self) { [weak self] obj, _ in
            guard let self = self else { return }
            guard let img = obj as? UIImage else { self.reply(id, false, "Could not read photo"); return }
            self.deliver(img, id)
        }
    }

    private func deliver(_ img: UIImage, _ id: String?) {
        DispatchQueue.global(qos: .userInitiated).async {
            let big = Self.encode(img, maxSide: 1024, quality: 0.8)
            let thumb = Self.encode(img, maxSide: 240, quality: 0.7)
            let obj = ["b64": big, "thumb": thumb]
            if let d = try? JSONSerialization.data(withJSONObject: obj), let s = String(data: d, encoding: .utf8) {
                self.reply(id, true, s)
            } else {
                self.reply(id, false, "Could not encode photo")
            }
        }
    }

    private static func encode(_ img: UIImage, maxSide: CGFloat, quality: CGFloat) -> String {
        let w = img.size.width, h = img.size.height
        let scale = min(1, maxSide / max(w, h))
        let size = CGSize(width: max(1, floor(w * scale)), height: max(1, floor(h * scale)))
        let fmt = UIGraphicsImageRendererFormat.default()
        fmt.scale = 1
        let out = UIGraphicsImageRenderer(size: size, format: fmt).image { _ in
            img.draw(in: CGRect(origin: .zero, size: size)) // draw() applies the photo's orientation
        }
        return out.jpegData(compressionQuality: quality)?.base64EncodedString() ?? ""
    }

    // MARK: - Backup files

    private func saveFile(_ id: String?, _ name: String, _ content: String) {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(name)
        do {
            try content.write(to: url, atomically: true, encoding: .utf8)
        } catch {
            reply(id, false, "Backup failed: \(error.localizedDescription)"); return
        }
        DispatchQueue.main.async {
            let vc = UIActivityViewController(activityItems: [url], applicationActivities: nil)
            vc.popoverPresentationController?.sourceView = self.view
            vc.completionWithItemsHandler = { _, completed, _, _ in
                self.reply(id, completed, completed ? "ok" : "cancelled")
            }
            self.present(vc, animated: true)
        }
    }

    private func openFile(_ id: String?) {
        pendingId = id
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.json, .plainText, .data], asCopy: true)
        picker.delegate = self
        present(picker, animated: true)
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        let id = pendingId; pendingId = nil
        guard let url = urls.first, let text = try? String(contentsOf: url, encoding: .utf8) else {
            reply(id, false, "Could not read file"); return
        }
        reply(id, true, text)
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        reply(pendingId, false, "cancelled"); pendingId = nil
    }

    // MARK: - JS alert / confirm / prompt (WKWebView shows nothing without these)

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        present(a, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
        a.addAction(UIAlertAction(title: "OK", style: .destructive) { _ in completionHandler(true) })
        present(a, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let a = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
        a.addTextField { tf in tf.text = defaultText; tf.keyboardType = .numberPad }
        a.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(nil) })
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(a.textFields?.first?.text) })
        present(a, animated: true)
    }
}
