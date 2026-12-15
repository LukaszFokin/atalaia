// Atalaia, the Mac app: a window with the Atalaia page, menus with ⌘ shortcuts, an icon in the
// menu bar with what needs you, a Dock badge, and native notifications.
// It talks to the daemon on 127.0.0.1 with the token from ~/.torre/token (readable only by you).
// The token never goes into a URL or the page: the window logs in with a one-time link.
import AppKit
import CryptoKit
import ServiceManagement
import UserNotifications
import WebKit

/** Debug lines on stderr, only with ATALAIA_DEBUG=1. */
func debug(_ s: String) {
    if ProcessInfo.processInfo.environment["ATALAIA_DEBUG"] == "1" { FileHandle.standardError.write((s + "\n").data(using: .utf8)!) }
}

// MARK: - Daemon

struct Session: Decodable {
    struct Prompt: Decodable { let question: String }
    let id: String
    let name: String
    let state: String
    let status: String
    let unseen: Bool
    let waitReason: String?
    let exitCode: Int?
    let notice: String?
    let lastLine: String
    let prompt: Prompt?

    var needsYou: Bool { state == "waiting" || unseen }

    var stateLabel: String {
        switch state {
        case "working": return "Trabalhando"
        case "waiting": return waitReason == "turn" ? "Sua vez" : "Esperando você"
        case "idle": return "Parada"
        case "done": return exitCode == 0 ? "Pronta" : "Encerrada"
        case "failed": return "Falhou (\(exitCode ?? -1))"
        default: return state
        }
    }

    /** The question, the notice, or the last line on screen. */
    var detail: String {
        let text = prompt?.question ?? notice ?? lastLine
        return text.count > 70 ? String(text.prefix(69)) + "…" : text
    }
}

struct SessionsResponse: Decodable { let sessions: [Session] }
struct LinkResponse: Decodable { let url: String }

enum DaemonError: Error { case noToken, badResponse(Int), notAtalaia, badLink }
struct Hello: Decodable { let nonce: String; let proof: String }

func hmacHex(_ key: String, _ text: String) -> String {
    let mac = HMAC<SHA256>.authenticationCode(for: Data(text.utf8), using: SymmetricKey(data: Data(key.utf8)))
    return mac.map { String(format: "%02x", $0) }.joined()
}

final class Daemon {
    let base: URL
    let tokenPath: String

    init() {
        let env = ProcessInfo.processInfo.environment
        let home = env["TORRE_HOME"] ?? (NSHomeDirectory() + "/.torre")
        let port = Int(env["TORRE_PORT"] ?? "") ?? 4477
        base = URL(string: "http://127.0.0.1:\(port)")!
        tokenPath = home + "/token"
    }

    /**
     * The token never goes over the wire (same handshake as daemon/src/client.ts): the daemon first
     * proves it knows the token by answering our nonce, then the request goes signed with a nonce
     * that only the running daemon accepts, once. Whatever else grabs the port learns nothing.
     */
    private func request(_ path: String, method: String = "GET") async throws -> URLRequest {
        guard let token = try? String(contentsOfFile: tokenPath, encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines), !token.isEmpty
        else { throw DaemonError.noToken }
        var bytes = [UInt8](repeating: 0, count: 18)
        guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess else { throw DaemonError.noToken }
        let mine = Data(bytes).base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
        guard let helloURL = URL(string: "/api/hello?c=\(mine)", relativeTo: base), let url = URL(string: path, relativeTo: base) else { throw DaemonError.badLink }
        var hello = URLRequest(url: helloURL)
        hello.timeoutInterval = 3
        let h: Hello
        do { h = try await get(hello) } catch DaemonError.badResponse(let c) where c != 0 { throw DaemonError.notAtalaia }
        guard h.proof == hmacHex(token, "atalaia-daemon\n\(mine)"), h.nonce.allSatisfy({ $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" }) else { throw DaemonError.notAtalaia }
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.timeoutInterval = 3
        req.setValue("Atalaia \(h.nonce).\(hmacHex(token, "atalaia-client\n\(h.nonce)\n\(method)\n\(path)"))", forHTTPHeaderField: "Authorization")
        return req
    }

    private func get<T: Decodable>(_ req: URLRequest) async throws -> T {
        let (data, res) = try await URLSession.shared.data(for: req)
        let code = (res as? HTTPURLResponse)?.statusCode ?? 0
        guard code == 200 else { throw DaemonError.badResponse(code) }
        return try JSONDecoder().decode(T.self, from: data)
    }

    func sessions() async throws -> [Session] {
        let r: SessionsResponse = try await get(try await request("/api/sessions"))
        return r.sessions
    }

    /** A one-time login link, optionally straight to one session. */
    func loginLink(session: String? = nil) async throws -> URL {
        let id = session?.filter { $0.isLetter || $0.isNumber } ?? ""
        let path = "/api/login-link" + (id.isEmpty ? "" : "?session=\(id)")
        let r: LinkResponse = try await get(try await request(path, method: "POST"))
        // Only ever load a login link of this daemon.
        guard r.url.hasPrefix(base.absoluteString + "/auth?code="), let url = URL(string: r.url) else { throw DaemonError.badLink }
        return url
    }
}

/** The menu's rows, also printed by --dump (for testing without clicking). */
func menuLines(_ sessions: [Session]?) -> [String] {
    guard let sessions else { return ["Atalaia não está rodando"] }
    var lines: [String] = []
    let needs = sessions.filter { $0.needsYou }
    let running = sessions.filter { !$0.needsYou && $0.status == "running" }
    let ended = sessions.filter { !$0.needsYou && $0.status != "running" }
    let row = { (s: Session) in "  \(s.name) — \(s.stateLabel)" + (s.detail.isEmpty ? "" : " | \(s.detail)") }
    if needs.isEmpty { lines.append("Nada esperando você") } else {
        lines.append("Precisa de você (\(needs.count))")
        lines += needs.map(row)
    }
    if !running.isEmpty {
        lines.append("Rodando (\(running.count))")
        lines += running.map(row)
    }
    if !ended.isEmpty {
        lines.append("Terminadas (\(ended.count))")
        lines += ended.map { "  \($0.name) — \($0.stateLabel)" }
    }
    return lines
}

// MARK: - The daemon as a login service (launchd)

/** Runs `npm run service -- <action>` in the Atalaia folder this app was built from. */
enum Service {
    static var repo: String? { Bundle.main.object(forInfoDictionaryKey: "AtalaiaRepo") as? String }
    static var node: String? { Bundle.main.object(forInfoDictionaryKey: "AtalaiaNode") as? String }

    static func run(_ action: String) -> (ok: Bool, output: String) {
        guard let repo, let node else { return (false, "Este app não sabe onde está a pasta do Atalaia.") }
        let p = Process()
        // Through your login shell, so the service gets your PATH (Homebrew's tmux), not the
        // bare one an app opened from the Finder has.
        let shell = String(cString: getpwuid(getuid()).pointee.pw_shell)
        p.executableURL = URL(fileURLWithPath: shell.isEmpty ? "/bin/zsh" : shell)
        p.arguments = ["-l", "-c", "exec \"$0\" \"$@\"", node, repo + "/daemon/src/service.ts", action]
        p.currentDirectoryURL = URL(fileURLWithPath: repo + "/daemon")
        let out = Pipe()
        p.standardOutput = out
        p.standardError = out
        do { try p.run() } catch { return (false, error.localizedDescription) }
        p.waitUntilExit()
        let text = String(data: out.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
        return (p.terminationStatus == 0, text.trimmingCharacters(in: .whitespacesAndNewlines))
    }
}

// MARK: - Pages the app shows itself

func impostorPage(port: Int) -> String { """
<!doctype html><html lang="pt-BR"><meta charset="utf-8">
<body style="margin:0;height:100vh;display:grid;place-items:center;background:#0f1115;color:#e8eaed;font:14px/1.5 -apple-system,BlinkMacSystemFont,sans-serif">
<main style="max-width:460px;padding:24px">
<h1 style="font-size:18px;margin:0 0 8px">Outro programa está na porta do Atalaia</h1>
<p style="color:#c3c8d0;margin:0">Algo responde em 127.0.0.1 na porta do Atalaia, mas não provou ser ele, então o app não mostrou nada nem enviou o token. Veja quem é com <code>lsof -i :\(port)</code> no Terminal.</p>
</main>
""" }


let offlinePage = """
<!doctype html><html lang="pt-BR"><meta charset="utf-8">
<body style="margin:0;height:100vh;display:grid;place-items:center;background:#0f1115;color:#e8eaed;font:14px/1.5 -apple-system,BlinkMacSystemFont,sans-serif">
<main style="max-width:440px;padding:24px">
<h1 style="font-size:18px;margin:0 0 8px">O Atalaia não está rodando</h1>
<p style="color:#c3c8d0;margin:0 0 16px">O daemon é o programa que guarda as sessões. Ligue ele aqui; ele passa a subir sozinho quando você entrar no Mac.</p>
<button onclick="webkit.messageHandlers.atalaia.postMessage({t:'start'})" style="font:inherit;background:#3b74f0;color:#fff;border:0;border-radius:6px;padding:8px 16px;cursor:pointer">Ligar o Atalaia</button>
<p id="msg" style="color:#8b929c;margin:12px 0 0">Tentando conectar de novo a cada poucos segundos…</p>
</main>
"""

// MARK: - App

final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, UNUserNotificationCenterDelegate {
    let daemon = Daemon()
    var window: NSWindow!
    var web: WKWebView!
    var item: NSStatusItem!
    var sessions: [Session]? = nil
    var timer: Timer?
    var online = false
    var loggingIn = false
    var showingImpostor = false
    var notifyAllowed = false
    /** Notifications shown for the page, by the page's own id, so a click can reach it. */
    var shown: [String: String] = [:]

    func applicationDidFinishLaunching(_ note: Notification) {
        buildMainMenu()
        item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        item.button?.imagePosition = .imageLeading
        let menu = NSMenu()
        menu.delegate = self
        menu.autoenablesItems = false
        item.menu = menu
        renderStatus()

        let center = UNUserNotificationCenter.current()
        center.delegate = self
        // The window opens at once; the page learns whether it may notify when macOS answers.
        makeWindow()
        refresh()
        timer = Timer.scheduledTimer(withTimeInterval: 3, repeats: true) { _ in self.refresh() }
        center.requestAuthorization(options: [.alert, .badge]) { granted, err in
            DispatchQueue.main.async {
                debug("notifications allowed: \(granted) \(err.map { "\($0)" } ?? "")")
                if granted != self.notifyAllowed {
                    self.notifyAllowed = granted
                    self.installBridge()
                    self.web.reload()
                }
            }
        }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        showWindow()
        return true
    }

    // MARK: Window

    func makeWindow() {
        let config = WKWebViewConfiguration()
        let controller = WKUserContentController()
        controller.add(self, name: "atalaia")
        config.userContentController = controller
        config.websiteDataStore = .default() // keeps the login cookie between launches
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.setValue(false, forKey: "drawsBackground")

        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1280, height: 800), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "Atalaia"
        window.titlebarAppearsTransparent = true
        window.backgroundColor = NSColor(red: 0x0f / 255, green: 0x11 / 255, blue: 0x15 / 255, alpha: 1)
        window.appearance = NSAppearance(named: .darkAqua)
        window.contentView = web
        window.minSize = NSSize(width: 760, height: 480)
        window.setFrameAutosaveName("AtalaiaMain")
        if !window.setFrameUsingName("AtalaiaMain") { window.center() }
        window.delegate = self
        window.isReleasedWhenClosed = false
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        installBridge()
        // The page loads once refresh() has seen the daemon prove itself.
    }

    /** Before the page runs: say it is inside the app, and give it a Notification that the app shows. */
    func installBridge() {
        let controller = web.configuration.userContentController
        controller.removeAllUserScripts()
        controller.addUserScript(WKUserScript(source: bridgeScript(permission: notifyAllowed ? "granted" : "denied"), injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }

    func bridgeScript(permission: String) -> String {
        """
        window.atalaiaApp = true;
        window.addEventListener('error', function (e) { window.webkit.messageHandlers.atalaia.postMessage({ t: 'log', text: 'error: ' + e.message + ' @' + e.filename + ':' + e.lineno }); });
        window.addEventListener('unhandledrejection', function (e) { window.webkit.messageHandlers.atalaia.postMessage({ t: 'log', text: 'rejection: ' + String(e.reason) }); });
        (function () {
          var notes = {}, seq = 0;
          function post(m) { window.webkit.messageHandlers.atalaia.postMessage(m); }
          function N(title, opts) {
            opts = opts || {};
            this.id = 'n' + (++seq); this.onclick = null;
            notes[this.id] = this;
            post({ t: 'notify', id: this.id, title: String(title), body: String(opts.body || ''), tag: String(opts.tag || '') });
          }
          N.prototype.close = function () { post({ t: 'close', id: this.id }); delete notes[this.id]; };
          N.permission = '\(permission)';
          N.requestPermission = function () { return Promise.resolve(N.permission); };
          window.Notification = N;
          window.__atalaiaClicked = function (id) { var n = notes[id]; if (n && n.onclick) n.onclick(); };
        })();
        """
    }

    func showWindow() {
        if window == nil { return }
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    func loadHome() {
        debug("loadHome")
        web.load(URLRequest(url: daemon.base))
    }

    /** Ask the daemon for a one-time link and open it in the window (logs this window in). */
    func login(session: String? = nil) {
        if loggingIn { return }
        loggingIn = true
        Task { @MainActor in
            defer { self.loggingIn = false }
            do {
                self.web.load(URLRequest(url: try await self.daemon.loginLink(session: session)))
            } catch {
                debug("login link failed: \(error)")
                self.showOffline()
            }
        }
    }

    func showOffline() {
        online = false
        showingImpostor = false
        web.loadHTMLString(offlinePage, baseURL: nil)
    }

    /** Something answers on the port but cannot prove it is Atalaia: show nothing of it. */
    func showImpostor() {
        online = false
        showingImpostor = true
        web.loadHTMLString(impostorPage(port: daemon.base.port ?? 4477), baseURL: nil)
    }

    /** Run something in the page: an action of the shortcuts, or opening a session. */
    func page(_ js: String) {
        web.evaluateJavaScript("window.atalaia && window.atalaia.\(js)", completionHandler: nil)
    }

    func run(_ action: String) { page("run(\(action))") }

    // A 401 means this window is not logged in (first launch, or after "Sair"): log in with a fresh link.
    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        debug("response \((navigationResponse.response as? HTTPURLResponse)?.statusCode ?? 0) \(navigationResponse.response.url?.absoluteString ?? "-")")
        // A refused /auth link shows its own page; asking again there would loop.
        if let res = navigationResponse.response as? HTTPURLResponse, res.statusCode == 401, navigationResponse.isForMainFrame, res.url?.path != "/auth" {
            decisionHandler(.cancel)
            login()
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        debug("finish \(webView.url?.absoluteString ?? "-")")
        if ProcessInfo.processInfo.environment["ATALAIA_DEBUG"] == "1" {
            DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
                webView.evaluateJavaScript("document.title + ' | ' + document.body.innerText.slice(0, 200)") { r, e in debug("dom \(r ?? "") \(e.map { "\($0)" } ?? "")") }
            }
        }
        if webView.url?.host == "127.0.0.1" { online = true }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let e = error as NSError
        debug("fail \(e.domain) \(e.code) \(e.localizedDescription)")
        // Cancelled by us (a 401 that turned into a login) is not "offline".
        if e.code == NSURLErrorCancelled || (e.domain == "WebKitErrorDomain" && e.code == 102) { return }
        showOffline()
    }

    /** This daemon's own pages (scheme, host and port), the only ones that stay in the window. */
    func isDaemon(_ url: URL?) -> Bool {
        guard let url else { return false }
        return url.scheme == daemon.base.scheme && url.host == daemon.base.host && url.port == daemon.base.port
    }

    // Web links leave for the browser; anything else (file:, other ports, custom schemes) is dropped.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = action.request.url
        if isDaemon(url) || url?.absoluteString == "about:blank" {
            decisionHandler(.allow)
            return
        }
        if let url, url.scheme == "http" || url.scheme == "https", action.navigationType == .linkActivated { NSWorkspace.shared.open(url) }
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url, url.scheme == "http" || url.scheme == "https", !isDaemon(url) { NSWorkspace.shared.open(url) }
        return nil
    }

    // MARK: Messages from the page

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let body = message.body as? [String: Any], let t = body["t"] as? String else { return }
        let origin = message.frameInfo.securityOrigin
        let fromDaemon = origin.protocol == daemon.base.scheme && origin.host == daemon.base.host && origin.port == (daemon.base.port ?? 0)
        // The offline page is the app's own HTML (no origin); only it may turn the daemon on.
        let fromOffline = origin.host.isEmpty && web.url.map { $0.absoluteString == "about:blank" } ?? true
        if t == "start" ? !fromOffline : !fromDaemon { return }
        switch t {
        case "notify":
            guard let id = body["id"] as? String else { return }
            debug("notify \(body["title"] as? String ?? "")")
            let content = UNMutableNotificationContent()
            content.title = body["title"] as? String ?? "Atalaia"
            content.body = body["body"] as? String ?? ""
            content.userInfo = ["id": id]
            content.threadIdentifier = body["tag"] as? String ?? ""
            let tag = (body["tag"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? id
            shown[id] = tag
            // Same tag (session) replaces the previous notice, like the browser does.
            UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: tag, content: content, trigger: nil))
        case "close":
            if let id = body["id"] as? String, let tag = shown.removeValue(forKey: id) {
                UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: [tag])
            }
        case "log":
            debug("page \(body["text"] as? String ?? "")")
        case "start":
            DispatchQueue.global().async {
                let result = Service.run("install")
                DispatchQueue.main.async {
                    if result.ok {
                        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { self.refresh() }
                    } else {
                        let alert = NSAlert()
                        alert.messageText = "Não consegui ligar o Atalaia"
                        alert.informativeText = result.output
                        alert.runModal()
                    }
                }
            }
        default:
            break
        }
    }

    // A click on a notification opens that session.
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
        let id = response.notification.request.content.userInfo["id"] as? String ?? ""
        DispatchQueue.main.async {
            self.showWindow()
            self.web.evaluateJavaScript("window.__atalaiaClicked && window.__atalaiaClicked('\(id.filter { $0.isLetter || $0.isNumber })')", completionHandler: nil)
            done()
        }
    }

    // While the app is in front the page already shows what changed; the daemon also checks this.
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) {
        done(NSApp.isActive && window?.isKeyWindow == true ? [] : [.banner, .list])
    }

    // MARK: Status: menu bar icon and Dock badge

    func refresh() {
        Task { @MainActor in
            var list: [Session]? = nil
            var impostor = false
            do { list = try await self.daemon.sessions() } catch DaemonError.notAtalaia { impostor = true } catch {}
            self.sessions = list
            self.renderStatus()
            if impostor {
                if !self.showingImpostor { self.showImpostor() }
                return
            }
            // Nothing answers yet: say so instead of an empty window.
            if list == nil && self.web?.url == nil { self.showOffline() }
            // The daemon proved itself: load the page if the window is not showing it yet.
            if list != nil && !self.loggingIn && !self.isDaemon(self.web?.url) { self.loadHome() }
        }
    }

    func renderStatus() {
        guard let button = item.button else { return }
        let offline = sessions == nil
        // The tower; dimmed (appearsDisabled) while the daemon is not answering.
        let image = Bundle.main.image(forResource: "AtalaiaTemplate") ?? NSImage(systemSymbolName: "binoculars.fill", accessibilityDescription: nil)
        image?.isTemplate = true
        image?.accessibilityDescription = "Atalaia"
        button.image = image
        let n = sessions?.filter { $0.needsYou }.count ?? 0
        button.title = n > 0 ? " \(n)" : ""
        button.toolTip = offline ? "Atalaia não está rodando" : n > 0 ? "\(n) sessão(ões) precisam de você" : "Atalaia: nada esperando você"
        button.appearsDisabled = offline
        NSApp.dockTile.badgeLabel = n > 0 ? String(n) : nil
    }

    // The menu bar icon's menu, built each time it opens.
    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        guard let sessions else {
            let a = NSMenuItem(title: "Atalaia não está rodando", action: nil, keyEquivalent: "")
            a.isEnabled = false
            menu.addItem(a)
            addFooter(menu)
            return
        }
        let needs = sessions.filter { $0.needsYou }
        let running = sessions.filter { !$0.needsYou && $0.status == "running" }
        let ended = sessions.filter { !$0.needsYou && $0.status != "running" }
        if needs.isEmpty {
            let none = NSMenuItem(title: "Nada esperando você", action: nil, keyEquivalent: "")
            none.isEnabled = false
            menu.addItem(none)
        } else {
            menu.addItem(NSMenuItem.sectionHeader(title: "Precisa de você"))
            needs.forEach { menu.addItem(row($0)) }
        }
        if !running.isEmpty {
            menu.addItem(NSMenuItem.sectionHeader(title: "Rodando"))
            running.forEach { menu.addItem(row($0)) }
        }
        if !ended.isEmpty {
            menu.addItem(NSMenuItem.sectionHeader(title: "Terminadas"))
            ended.forEach { menu.addItem(row($0)) }
        }
        addFooter(menu)
    }

    func row(_ s: Session) -> NSMenuItem {
        let it = NSMenuItem(title: "\(s.name) — \(s.stateLabel)", action: #selector(openSession(_:)), keyEquivalent: "")
        it.target = self
        it.representedObject = s.id
        if !s.detail.isEmpty { it.subtitle = s.detail }
        let dot: String
        switch s.state {
        case "waiting": dot = "circle.fill"
        case "failed": dot = "xmark.circle.fill"
        case "working": dot = "circle.dotted"
        default: dot = "circle"
        }
        it.image = NSImage(systemSymbolName: dot, accessibilityDescription: s.stateLabel)
        return it
    }

    func addFooter(_ menu: NSMenu) {
        menu.addItem(.separator())
        let open = NSMenuItem(title: "Abrir o Atalaia", action: #selector(openWindow), keyEquivalent: "")
        open.target = self
        menu.addItem(open)
        menu.addItem(.separator())
        menu.addItem(NSMenuItem(title: "Sair do Atalaia", action: #selector(NSApplication.terminate(_:)), keyEquivalent: ""))
    }

    @objc func openWindow() { showWindow() }

    @objc func openSession(_ sender: NSMenuItem) {
        guard let id = sender.representedObject as? String else { return }
        showWindow()
        page("open('\(id.filter { $0.isLetter || $0.isNumber })')")
    }

    // MARK: Main menu

    func buildMainMenu() {
        let main = NSMenu()
        func sub(_ title: String, _ items: [NSMenuItem]) {
            let top = NSMenuItem(title: title, action: nil, keyEquivalent: "")
            let m = NSMenu(title: title)
            items.forEach { m.addItem($0) }
            top.submenu = m
            main.addItem(top)
        }
        func act(_ title: String, _ key: String, _ action: String, mods: NSEvent.ModifierFlags = .command) -> NSMenuItem {
            let it = NSMenuItem(title: title, action: #selector(pageAction(_:)), keyEquivalent: key)
            it.keyEquivalentModifierMask = mods
            it.target = self
            it.representedObject = action
            return it
        }
        func std(_ title: String, _ sel: Selector, _ key: String, mods: NSEvent.ModifierFlags = .command) -> NSMenuItem {
            let it = NSMenuItem(title: title, action: sel, keyEquivalent: key)
            it.keyEquivalentModifierMask = mods
            return it
        }

        let login = NSMenuItem(title: "Abrir ao entrar no Mac", action: #selector(toggleLoginItem(_:)), keyEquivalent: "")
        login.target = self
        login.state = SMAppService.mainApp.status == .enabled ? .on : .off
        sub("Atalaia", [
            std("Sobre o Atalaia", #selector(NSApplication.orderFrontStandardAboutPanel(_:)), ""),
            .separator(),
            login,
            .separator(),
            std("Ocultar o Atalaia", #selector(NSApplication.hide(_:)), "h"),
            std("Ocultar outros", #selector(NSApplication.hideOtherApplications(_:)), "h", mods: [.command, .option]),
            .separator(),
            std("Sair do Atalaia", #selector(NSApplication.terminate(_:)), "q"),
        ])
        sub("Sessão", [
            act("Shell novo", "t", "{kind:'shell'}"),
            act("Dividir lado a lado", "d", "{kind:'split',dir:'v'}"),
            act("Dividir em cima e embaixo", "d", "{kind:'split',dir:'h'}", mods: [.command, .shift]),
            act("Nova sessão…", "n", "{kind:'new'}"),
            .separator(),
            act("Fechar terminal…", "w", "{kind:'closePane'}"),
            std("Fechar janela", #selector(NSWindow.performClose(_:)), "w", mods: [.command, .shift]),
        ])
        sub("Editar", [
            std("Desfazer", Selector(("undo:")), "z"),
            std("Refazer", Selector(("redo:")), "z", mods: [.command, .shift]),
            .separator(),
            std("Recortar", #selector(NSText.cut(_:)), "x"),
            std("Copiar", #selector(NSText.copy(_:)), "c"),
            std("Colar", #selector(NSText.paste(_:)), "v"),
            std("Selecionar tudo", #selector(NSText.selectAll(_:)), "a"),
            .separator(),
            act("Buscar no terminal", "f", "{kind:'find'}"),
            act("Limpar terminal", "k", "{kind:'clear'}"),
        ])
        var goItems = [act("Visão geral", "0", "{kind:'goto',index:0}"), .separator()]
        for i in 1...9 { goItems.append(act("Sessão \(i)", "\(i)", "{kind:'goto',index:\(i)}")) }
        func arrow(_ c: Int) -> String { String(Character(UnicodeScalar(c)!)) }
        goItems += [
            .separator(),
            act("Painel à esquerda", arrow(NSLeftArrowFunctionKey), "{kind:'paneDir',dir:'left'}", mods: [.command, .control]),
            act("Painel à direita", arrow(NSRightArrowFunctionKey), "{kind:'paneDir',dir:'right'}", mods: [.command, .control]),
            act("Painel acima", arrow(NSUpArrowFunctionKey), "{kind:'paneDir',dir:'up'}", mods: [.command, .control]),
            act("Painel abaixo", arrow(NSDownArrowFunctionKey), "{kind:'paneDir',dir:'down'}", mods: [.command, .control]),
            act("Painel anterior", "[", "{kind:'pane',step:-1}"),
            act("Próximo painel", "]", "{kind:'pane',step:1}"),
            .separator(),
            act("Maximizar painel", "\r", "{kind:'zoom'}"),
        ]
        sub("Ir", goItems)
        let reload = NSMenuItem(title: "Recarregar", action: #selector(reloadPage), keyEquivalent: "r")
        reload.target = self
        sub("Ver", [
            act("Atalhos", "/", "{kind:'help'}"),
            reload,
            .separator(),
            std("Tela cheia", #selector(NSWindow.toggleFullScreen(_:)), "f", mods: [.command, .control]),
        ])
        let windowMenu = [
            std("Minimizar", #selector(NSWindow.performMiniaturize(_:)), "m"),
            std("Zoom", #selector(NSWindow.performZoom(_:)), ""),
        ]
        sub("Janela", windowMenu)
        NSApp.mainMenu = main
        NSApp.windowsMenu = main.item(withTitle: "Janela")?.submenu
    }

    @objc func pageAction(_ sender: NSMenuItem) {
        showWindow()
        if let a = sender.representedObject as? String { run(a) }
    }

    @objc func reloadPage() { loadHome() }

    @objc func toggleLoginItem(_ sender: NSMenuItem) {
        do {
            if SMAppService.mainApp.status == .enabled {
                try SMAppService.mainApp.unregister()
            } else {
                try SMAppService.mainApp.register()
            }
        } catch {
            let alert = NSAlert()
            alert.messageText = "Não consegui mudar isso"
            alert.informativeText = "Adicione o Atalaia em Ajustes do Sistema › Geral › Itens de Início. (\(error.localizedDescription))"
            alert.runModal()
        }
        sender.state = SMAppService.mainApp.status == .enabled ? .on : .off
    }
}

// --dump: print the menu once and exit (used by the tests). --link: print a login link.
let args = CommandLine.arguments
if args.contains("--dump") || args.contains("--link") {
    let daemon = Daemon()
    let done = DispatchSemaphore(value: 0)
    Task {
        if args.contains("--link") {
            print((try? await daemon.loginLink(session: args.last == "--link" ? nil : args.last))?.absoluteString ?? "erro")
        } else {
            menuLines(try? await daemon.sessions()).forEach { print($0) }
        }
        done.signal()
    }
    done.wait()
    exit(0)
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
