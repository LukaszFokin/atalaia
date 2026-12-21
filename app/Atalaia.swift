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

// MARK: - Language

/**
 * The app speaks the page's language: the page sends it ("lang") with the theme, and it is kept for the
 * next launch, so the menus are right before the page loads. The texts are written in Portuguese and
 * looked up here for English; one missing here shows in Portuguese.
 */
var appLang: String = UserDefaults.standard.string(forKey: "lang")
    ?? (Locale.preferredLanguages.first.map { $0.lowercased().hasPrefix("pt") } == true ? "pt-BR" : "en")

func tr(_ pt: String) -> String {
    appLang == "en" ? (EN[pt] ?? pt) : pt
}

/** A text with values: the Portuguese format, looked up like tr(), then filled in. */
func trf(_ pt: String, _ args: CVarArg...) -> String {
    String(format: tr(pt), arguments: args)
}

let EN: [String: String] = [
    // Session states
    "Terminal": "Terminal",
    "Trabalhando": "Working",
    "Sua vez": "Your turn",
    "Esperando você": "Waiting for you",
    "Parada": "Idle",
    "Pronta": "Done",
    "Encerrada": "Ended",
    "Falhou (%d)": "Failed (%d)",
    // The menu bar icon
    "Atalaia não está rodando": "Atalaia isn’t running",
    "Nada esperando você": "Nothing waiting for you",
    "Precisa de você (%d)": "Needs you (%d)",
    "Rodando (%d)": "Running (%d)",
    "Terminadas (%d)": "Ended (%d)",
    "Precisa de você": "Needs you",
    "Rodando": "Running",
    "Terminadas": "Ended",
    "%d sessão(ões) precisam de você": "%d session(s) need you",
    "Atalaia: nada esperando você": "Atalaia: nothing waiting for you",
    "\nVersão %@ disponível": "\nVersion %@ available",
    "Atualizar para a v%@…": "Update to v%@…",
    "Ver o que mudou e atualizar": "See what changed and update",
    "Versão nova": "New version",
    "Abrir o Atalaia": "Open Atalaia",
    "Sair do Atalaia": "Quit Atalaia",
    // Starting the daemon
    "Este app não sabe onde está a pasta do Atalaia. Compile de novo com `npm run app` na pasta do Atalaia.": "This app doesn’t know where Atalaia’s folder is. Build it again with `npm run app` in Atalaia’s folder.",
    "Não consegui rodar %@: %@": "Couldn’t run %@: %@",
    "Outro programa está na porta do Atalaia": "Another program is on Atalaia’s port",
    "Algo responde em 127.0.0.1 na porta do Atalaia, mas não provou ser ele, então o app não mostrou nada nem enviou o token. Veja quem é com": "Something answers on 127.0.0.1 at Atalaia’s port but didn’t prove it is Atalaia, so the app showed nothing and didn’t send the token. See who it is with",
    "no Terminal.": "in Terminal.",
    "Iniciando o Atalaia": "Starting Atalaia",
    "Ligando o serviço que guarda as sessões. Ele passa a subir sozinho quando você entrar no Mac.": "Turning on the service that keeps the sessions. From now on it starts by itself when you log in to the Mac.",
    "Tentar de novo": "Try again",
    "Abrir o log": "Open the log",
    "Voltar": "Back",
    "Não consegui iniciar o Atalaia": "Couldn’t start Atalaia",
    "A atualização parou no meio": "The update stopped halfway",
    "Atualizando para ": "Updating to ",
    "Suas sessões continuam rodando. O app abre de novo sozinho no fim.": "Your sessions keep running. The app opens again by itself at the end.",
    "Pronto": "Done",
    "O que foi feito e o erro, abaixo. Corrija e tente de novo.": "What was done and the error, below. Fix it and try again.",
    "a versão nova": "the new version",
    // Folder picker and notifications
    "Escolher": "Choose",
    "Escolha a pasta": "Choose the folder",
    "Abrir sessão": "Open session",
    "Ver no GitHub": "View on GitHub",
    "Responder": "Reply",
    "Enviar": "Send",
    "Sua resposta": "Your reply",
    // Main menu
    "Abrir ao entrar no Mac": "Open at login",
    "Procurar atualizações…": "Check for updates…",
    "Sobre o Atalaia": "About Atalaia",
    "Configurações…": "Settings…",
    "Ocultar o Atalaia": "Hide Atalaia",
    "Ocultar outros": "Hide Others",
    "Sessão": "Session",
    "Shell novo": "New shell",
    "Dividir lado a lado": "Split side by side",
    "Dividir em cima e embaixo": "Split top and bottom",
    "Nova sessão…": "New session…",
    "Sessão rápida": "Quick session",
    "Fechar terminal ou aba…": "Close terminal or tab…",
    "Fechar janela": "Close window",
    "Editar": "Edit",
    "Desfazer": "Undo",
    "Refazer": "Redo",
    "Recortar": "Cut",
    "Copiar": "Copy",
    "Colar": "Paste",
    "Selecionar tudo": "Select all",
    "Buscar no terminal": "Find in terminal",
    "Limpar terminal": "Clear terminal",
    "Prompts salvos…": "Saved prompts…",
    "Ir": "Go",
    "Avançar": "Forward",
    "Visão geral": "Overview",
    "Buscar sessão…": "Find session…",
    "Sessão %d": "Session %d",
    "Painel à esquerda": "Pane on the left",
    "Painel à direita": "Pane on the right",
    "Painel acima": "Pane above",
    "Painel abaixo": "Pane below",
    "Painel anterior": "Previous pane",
    "Próximo painel": "Next pane",
    "Aba anterior": "Previous tab",
    "Próxima aba": "Next tab",
    "Maximizar painel": "Maximize pane",
    "Recarregar": "Reload",
    "Ver": "View",
    "Mostrar/esconder barra lateral": "Show/hide sidebar",
    "Mostrar/esconder painel do projeto": "Show/hide project panel",
    "Atalhos": "Shortcuts",
    "Aumentar zoom": "Zoom in",
    "Diminuir zoom": "Zoom out",
    "Zoom em 100%": "Actual size",
    "Tela cheia": "Full screen",
    "Minimizar": "Minimize",
    "Zoom": "Zoom",
    "Janela": "Window",
    "Não consegui mudar isso": "Couldn’t change that",
    "O comando terminou com erro %d sem dizer por quê.": "The command ended with error %d without saying why.",
    "Adicione o Atalaia em Ajustes do Sistema › Geral › Itens de Início. (%@)": "Add Atalaia in System Settings › General › Login Items. (%@)",
]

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
    /** agent, command or shell (absent from daemons before 0.8). */
    let kind: String?

    /** A plain shell is where you work, not something working for you: it never waits on you. */
    var isShell: Bool { kind == "shell" }
    var needsYou: Bool { !isShell && (state == "waiting" || unseen) }

    var stateLabel: String {
        if isShell && status == "running" { return tr("Terminal") }
        switch state {
        case "working": return tr("Trabalhando")
        case "waiting": return waitReason == "turn" ? tr("Sua vez") : tr("Esperando você")
        case "idle": return tr("Parada")
        case "done": return exitCode == 0 ? tr("Pronta") : tr("Encerrada")
        case "failed": return trf("Falhou (%d)", exitCode ?? -1)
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
/** GET /api/update: the newest release, when newer than this one. */
struct UpdateStatus: Decodable { let current: String; let latest: String? }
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
    let logPath: String

    init() {
        let env = ProcessInfo.processInfo.environment
        let home = env["TORRE_HOME"] ?? (NSHomeDirectory() + "/.torre")
        let port = Int(env["TORRE_PORT"] ?? "") ?? 4477
        base = URL(string: "http://127.0.0.1:\(port)")!
        tokenPath = home + "/token"
        logPath = home + "/daemon.log"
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

    func update() async throws -> UpdateStatus {
        try await get(try await request("/api/update"))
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
    guard let sessions else { return [tr("Atalaia não está rodando")] }
    var lines: [String] = []
    let needs = sessions.filter { $0.needsYou }
    let running = sessions.filter { !$0.needsYou && $0.status == "running" }
    let ended = sessions.filter { !$0.needsYou && $0.status != "running" }
    let row = { (s: Session) in "  \(s.name) — \(s.stateLabel)" + (s.detail.isEmpty ? "" : " | \(s.detail)") }
    if needs.isEmpty { lines.append(tr("Nada esperando você")) } else {
        lines.append(trf("Precisa de você (%d)", needs.count))
        lines += needs.map(row)
    }
    if !running.isEmpty {
        lines.append(trf("Rodando (%d)", running.count))
        lines += running.map(row)
    }
    if !ended.isEmpty {
        lines.append(trf("Terminadas (%d)", ended.count))
        lines += ended.map { "  \($0.name) — \($0.stateLabel)" }
    }
    return lines
}

// MARK: - The daemon as a login service (launchd)

/** Runs `npm run service -- <action>` in the Atalaia folder this app was built from. */
enum Service {
    static var repo: String? { Bundle.main.object(forInfoDictionaryKey: "AtalaiaRepo") as? String }
    static var node: String? { Bundle.main.object(forInfoDictionaryKey: "AtalaiaNode") as? String }

    /**
     * Run `service.ts <action>` through your login shell (so it gets your PATH, with Homebrew's
     * tmux, not the bare one an app opened from the Finder has). Each line it prints is a step,
     * passed to `line` as it comes; `done` gets whether it worked and what it said on stderr.
     */
    static func stream(_ action: String, script: String = "daemon/src/service.ts", line: @escaping (String) -> Void, done: @escaping (Bool, String) -> Void) {
        stream([action], script: script, line: line, done: done)
    }

    static func stream(_ args: [String], script: String, line: @escaping (String) -> Void, done: @escaping (Bool, String) -> Void) {
        guard let repo, let node else {
            done(false, tr("Este app não sabe onde está a pasta do Atalaia. Compile de novo com `npm run app` na pasta do Atalaia."))
            return
        }
        DispatchQueue.global().async {
            let p = Process()
            let shell = String(cString: getpwuid(getuid()).pointee.pw_shell)
            p.executableURL = URL(fileURLWithPath: shell.isEmpty ? "/bin/zsh" : shell)
            p.arguments = ["-l", "-c", "exec \"$0\" \"$@\"", node, repo + "/" + script] + args
            p.currentDirectoryURL = URL(fileURLWithPath: script.hasPrefix("daemon/") ? repo + "/daemon" : repo)
            let out = Pipe(), err = Pipe()
            p.standardOutput = out
            p.standardError = err
            do { try p.run() } catch {
                let text = trf("Não consegui rodar %@: %@", node, error.localizedDescription)
                DispatchQueue.main.async { done(false, text) }
                return
            }
            // stderr on its own thread, so a chatty one cannot block stdout.
            var errData = Data()
            let errDone = DispatchGroup()
            errDone.enter()
            DispatchQueue.global().async {
                errData = err.fileHandleForReading.readDataToEndOfFile()
                errDone.leave()
            }
            var buf = Data()
            func emit(_ bytes: Data) {
                let text = String(decoding: bytes, as: UTF8.self).trimmingCharacters(in: .whitespaces)
                if !text.isEmpty { DispatchQueue.main.async { line(text) } }
            }
            while true {
                let chunk = out.fileHandleForReading.availableData
                if chunk.isEmpty { break }
                buf.append(chunk)
                while let nl = buf.firstIndex(of: 10) {
                    emit(buf[buf.startIndex..<nl])
                    buf.removeSubrange(buf.startIndex...nl)
                }
            }
            emit(buf)
            p.waitUntilExit()
            errDone.wait()
            let ok = p.terminationStatus == 0
            let text = String(decoding: errData, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
            DispatchQueue.main.async { done(ok, text.isEmpty && !ok ? trf("O comando terminou com erro %d sem dizer por quê.", Int(p.terminationStatus)) : text) }
        }
    }
}

/** A string as a JavaScript literal, to hand text to the app's own pages. */
func jsString(_ s: String) -> String {
    let data = (try? JSONSerialization.data(withJSONObject: [s])) ?? Data("[\"\"]".utf8)
    return String(decoding: data.dropFirst().dropLast(), as: UTF8.self)
}

// MARK: - Pages the app shows itself

func impostorPage(port: Int) -> String { """
<!doctype html><html lang="\(appLang)"><meta charset="utf-8">
<body style="margin:0;height:100vh;display:grid;place-items:center;background:#0f1115;color:#e8eaed;font:14px/1.5 -apple-system,BlinkMacSystemFont,sans-serif">
<main style="max-width:460px;padding:24px">
<h1 style="font-size:18px;margin:0 0 8px">\(tr("Outro programa está na porta do Atalaia"))</h1>
<p style="color:#c3c8d0;margin:0">\(tr("Algo responde em 127.0.0.1 na porta do Atalaia, mas não provou ser ele, então o app não mostrou nada nem enviou o token. Veja quem é com")) <code>lsof -i :\(port)</code> \(tr("no Terminal."))</p>
</main>
""" }


/** Shown while the app turns the daemon on: the steps as they run, and the error if it fails. */
func startupPage() -> String { """
<!doctype html><html lang="\(appLang)"><meta charset="utf-8">
<style>
body{margin:0;height:100vh;display:grid;place-items:center;background:#0f1115;color:#e8eaed;font:14px/1.5 -apple-system,BlinkMacSystemFont,sans-serif}
main{width:min(560px,90vw);padding:24px}
h1{font-size:18px;margin:0 0 4px;display:flex;align-items:center;gap:10px}
.sub{color:#8b929c;margin:0 0 18px}
.spin{width:14px;height:14px;border:2px solid #2a2f38;border-top-color:#3b74f0;border-radius:50%;animation:r .8s linear infinite}
@keyframes r{to{transform:rotate(360deg)}}
ol{list-style:none;margin:0;padding:12px 14px;background:#151820;border:1px solid #232833;border-radius:8px;font:12px/1.7 ui-monospace,SFMono-Regular,Menlo,monospace;color:#c3c8d0;max-height:40vh;overflow:auto}
li{white-space:pre-wrap;word-break:break-all;padding-left:18px;position:relative}
li::before{position:absolute;left:0;content:"›";color:#3b74f0}
li.done{color:#8b929c}li.done::before{content:"✓";color:#3fb950}
li.bad::before{content:"✕";color:#f85149}
pre{display:none;margin:12px 0 0;padding:12px 14px;background:#1d1214;border:1px solid #4a2326;border-radius:8px;color:#ffb4ae;font:12px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre-wrap;word-break:break-word;max-height:36vh;overflow:auto;user-select:text}
.actions{display:none;gap:8px;margin-top:16px}
button{font:inherit;border:0;border-radius:6px;padding:7px 14px;cursor:pointer;background:#232833;color:#e8eaed}
button.primary{background:#3b74f0;color:#fff}
.failed pre,.failed .actions{display:block}.failed .actions{display:flex}.failed .spin{display:none}
</style>
<body>
<main>
<h1><span class="spin"></span><span id="title">\(tr("Iniciando o Atalaia"))</span></h1>
<p class="sub" id="sub">\(tr("Ligando o serviço que guarda as sessões. Ele passa a subir sozinho quando você entrar no Mac."))</p>
<ol id="steps"></ol>
<pre id="err"></pre>
<div class="actions">
<button class="primary" id="retry" onclick="webkit.messageHandlers.atalaia.postMessage({t:retryAction})">\(tr("Tentar de novo"))</button>
<button id="log" onclick="webkit.messageHandlers.atalaia.postMessage({t:'openLog'})">\(tr("Abrir o log"))</button>
<button id="back" hidden onclick="webkit.messageHandlers.atalaia.postMessage({t:'home'})">\(tr("Voltar"))</button>
</div>
</main>
<script>
const list = document.getElementById('steps');
let retryAction = 'start', failTitle = \(jsString(tr("Não consegui iniciar o Atalaia")));
function updating(version) {
  retryAction = 'update';
  failTitle = \(jsString(tr("A atualização parou no meio")));
  document.getElementById('title').textContent = \(jsString(tr("Atualizando para "))) + version;
  document.getElementById('sub').textContent = \(jsString(tr("Suas sessões continuam rodando. O app abre de novo sozinho no fim.")));
  document.getElementById('log').hidden = true;
  document.getElementById('back').hidden = false;
}
function mark(c) { const last = list.lastElementChild; if (last) last.className = c; }
function step(text) {
  mark('done');
  const li = document.createElement('li');
  li.textContent = text;
  list.appendChild(li);
  list.scrollTop = list.scrollHeight;
}
function done() { mark('done'); document.getElementById('title').textContent = \(jsString(tr("Pronto"))); }
function fail(text) {
  mark('bad');
  document.body.classList.add('failed');
  document.getElementById('title').textContent = failTitle;
  document.getElementById('sub').textContent = \(jsString(tr("O que foi feito e o erro, abaixo. Corrija e tente de novo.")));
  document.getElementById('err').textContent = text;
}
</script>
""" }

// MARK: - App

final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, UNUserNotificationCenterDelegate {
    let daemon = Daemon()
    var window: NSWindow!
    var web: WKWebView!
    var item: NSStatusItem!
    var sessions: [Session]? = nil
    /** A newer release the daemon found, shown at the top of the menu bar icon's menu. */
    var newVersion: String? = nil
    var updateAskedAt = Date.distantPast
    var timer: Timer?
    var online = false
    var loggingIn = false
    var showingImpostor = false
    /** `service.ts start` is running, or failed (its page shows why until you try again). */
    var starting = false
    var startFailed = false
    var startPageReady = false
    var startQueue: [String] = []
    /** An update is running: the daemon going away meanwhile is expected, not a reason to start it. */
    var updating = false
    var updateVersion = tr("a versão nova")
    /** Notification.permission as the page sees it: granted, denied or default. */
    var notifyStatus = "unknown"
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
        checkNotifications(ask: true)
    }

    // Back from System Settings (notifications turned on there, say): the page learns at once.
    func applicationDidBecomeActive(_ notification: Notification) {
        checkNotifications(ask: false)
    }

    /**
     * Whether macOS lets this app notify: granted, denied (turned off in System Settings) or default
     * (never asked). The page sees it as Notification.permission. Asks once, when never asked.
     */
    func checkNotifications(ask: Bool) {
        let center = UNUserNotificationCenter.current()
        center.getNotificationSettings { settings in
            if settings.authorizationStatus == .notDetermined && ask {
                center.requestAuthorization(options: [.alert, .badge]) { _, _ in
                    DispatchQueue.main.async { self.checkNotifications(ask: false) }
                }
                return
            }
            let status = settings.authorizationStatus == .denied ? "denied" : settings.authorizationStatus == .notDetermined ? "default" : "granted"
            DispatchQueue.main.async {
                debug("notifications: \(status)")
                if status != self.notifyStatus {
                    self.notifyStatus = status
                    self.installBridge()
                    if self.isDaemon(self.web.url) { self.web.reload() }
                }
            }
        }
    }

    /** The page asked to turn notifications on: ask macOS, or open the setting it was turned off in. */
    func askNotifications() {
        if notifyStatus == "default" {
            UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .badge]) { _, _ in
                DispatchQueue.main.async { self.checkNotifications(ask: false) }
            }
            return
        }
        let id = Bundle.main.bundleIdentifier ?? "local.atalaia.app"
        if let url = URL(string: "x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=\(id)") {
            NSWorkspace.shared.open(url)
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
        let zoom = UserDefaults.standard.double(forKey: "zoom")
        if zoom >= 0.5 && zoom <= 2 { web.pageZoom = CGFloat(zoom) }

        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1280, height: 800), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "Atalaia"
        window.titlebarAppearsTransparent = true
        // Behind the page: its own background, dark or light as the appearance in effect.
        window.backgroundColor = NSColor(name: nil) { look in
            look.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
                ? NSColor(red: 0x0f / 255, green: 0x11 / 255, blue: 0x15 / 255, alpha: 1)
                : NSColor(red: 0xf7 / 255, green: 0xf7 / 255, blue: 0xf8 / 255, alpha: 1)
        }
        applyTheme(UserDefaults.standard.string(forKey: "theme") ?? "dark")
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
        // ⌃⌘ arrows move between panes. Taken here, before WebKit: left to it, the page moves the
        // focus but macOS still beeps, as it finds no text action for the key.
        NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] e in
            guard let self, e.window === self.window else { return e }
            let mods = e.modifierFlags.intersection(.deviceIndependentFlagsMask).subtracting([.function, .numericPad, .capsLock])
            let dirs: [UInt16: String] = [123: "left", 124: "right", 125: "down", 126: "up"]
            guard mods == [.control, .command], let dir = dirs[e.keyCode] else { return e }
            self.run("{kind:'paneDir',dir:'\(dir)'}")
            return nil
        }
    }

    /** Before the page runs: say it is inside the app, and give it a Notification that the app shows. */
    func installBridge() {
        let controller = web.configuration.userContentController
        controller.removeAllUserScripts()
        controller.addUserScript(WKUserScript(source: bridgeScript(permission: notifyStatus == "unknown" ? "default" : notifyStatus), injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }

    func bridgeScript(permission: String) -> String {
        """
        window.atalaiaApp = true;
        window.atalaiaPicker = true;
        window.addEventListener('error', function (e) { window.webkit.messageHandlers.atalaia.postMessage({ t: 'log', text: 'error: ' + e.message + ' @' + e.filename + ':' + e.lineno }); });
        window.addEventListener('unhandledrejection', function (e) { window.webkit.messageHandlers.atalaia.postMessage({ t: 'log', text: 'rejection: ' + String(e.reason) }); });
        (function () {
          var notes = {}, seq = 0;
          function post(m) { window.webkit.messageHandlers.atalaia.postMessage(m); }
          function N(title, opts) {
            opts = opts || {};
            this.id = 'n' + (++seq); this.onclick = null;
            notes[this.id] = this;
            post({ t: 'notify', id: this.id, title: String(title), body: String(opts.body || ''), tag: String(opts.tag || ''), answer: opts.data || null });
          }
          N.prototype.close = function () { post({ t: 'close', id: this.id }); delete notes[this.id]; };
          N.permission = '\(permission)';
          N.requestPermission = function () { post({ t: 'askNotify' }); return Promise.resolve(N.permission); };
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
                self.daemonDown()
            }
        }
    }

    /** Nothing answers: turn the daemon on, unless that is under way or just failed (the page says why). */
    func daemonDown() {
        if starting || startFailed || updating { return }
        startDaemon()
    }

    /** Show the startup page and run `service.ts start`, its steps appearing as they run. */
    func startDaemon() {
        if starting { return }
        starting = true
        startFailed = false
        online = false
        showingImpostor = false
        startPageReady = false
        startQueue = []
        debug("start daemon")
        web.loadHTMLString(startupPage(), baseURL: nil)
        Service.stream("start", line: { text in
            debug("start: \(text)")
            self.startPage("step(\(jsString(text)))")
        }, done: { ok, error in
            debug("start done ok=\(ok) \(error)")
            self.starting = false
            if ok {
                self.startPage("done()")
                self.refresh()
            } else {
                self.startFailed = true
                self.startPage("fail(\(jsString(error)))")
            }
        })
    }

    /**
     * The page's "Atualizar agora": run `npm run update` (scripts/update.ts) with its steps on the
     * startup page. It restarts the daemon and rebuilds this app; then the app opens itself again.
     */
    func update(version: String? = nil) {
        if updating && !startFailed { return }
        updating = true
        startFailed = false
        online = false
        startPageReady = false
        startQueue = []
        debug("update")
        web.loadHTMLString(startupPage(), baseURL: nil)
        if let version { updateVersion = version }
        startPage("updating(\(jsString(updateVersion)))")
        Service.stream(["--from-app"], script: "scripts/update.ts", line: { text in
            debug("update: \(text)")
            self.startPage("step(\(jsString(text)))")
        }, done: { ok, error in
            debug("update done ok=\(ok) \(error)")
            if ok {
                self.startPage("done()")
                self.relaunch()
            } else {
                self.startFailed = true
                self.startPage("fail(\(jsString(error)))")
            }
        })
    }

    /** Open this app again, fresh from its rebuilt binary, once this one has quit. */
    func relaunch() {
        let path = Bundle.main.bundlePath
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/bin/sh")
        p.arguments = ["-c", "while kill -0 \"$1\" 2>/dev/null; do sleep 0.2; done; open \"$2\"", "sh", String(ProcessInfo.processInfo.processIdentifier), path]
        try? p.run()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { NSApp.terminate(nil) }
    }

    /** Run JS in the startup page, once it has loaded. */
    func startPage(_ js: String) {
        if startPageReady { web.evaluateJavaScript(js, completionHandler: nil) } else { startQueue.append(js) }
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
        if webView.url?.absoluteString == "about:blank" && (starting || startFailed || updating) && !startPageReady {
            startPageReady = true
            for js in startQueue { webView.evaluateJavaScript(js, completionHandler: nil) }
            startQueue = []
        }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let e = error as NSError
        debug("fail \(e.domain) \(e.code) \(e.localizedDescription)")
        // Cancelled by us (a 401 that turned into a login) is not "offline".
        if e.code == NSURLErrorCancelled || (e.domain == "WebKitErrorDomain" && e.code == 102) { return }
        daemonDown()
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
        // The startup page is the app's own HTML (no origin); only it may turn the daemon on.
        let fromOffline = origin.host.isEmpty && web.url.map { $0.absoluteString == "about:blank" } ?? true
        let own = t == "start" || t == "openLog" || t == "home"
        // Updating: the page's button, or "Tentar de novo" on the update's own page.
        let allowed = t == "update" ? fromDaemon || fromOffline : own ? fromOffline : fromDaemon
        if !allowed {
            debug("ignored \(t) from \(origin.protocol)://\(origin.host):\(origin.port) url=\(web.url?.absoluteString ?? "nil")")
            return
        }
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
            if let answer = body["answer"] as? [String: Any], let session = answer["session"] as? String {
                let link = answer["link"] as? String
                content.categoryIdentifier = answerCategory(session: session, options: answer["options"] as? [String] ?? [], reply: answer["reply"] as? Bool ?? false, link: link != nil)
                content.userInfo = ["id": id, "session": session, "options": answer["options"] as? [String] ?? [], "link": link ?? ""]
            }
            // Same tag (session) replaces the previous notice, like the browser does.
            UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: tag, content: content, trigger: nil))
        case "close":
            if let id = body["id"] as? String, let tag = shown.removeValue(forKey: id) {
                UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: [tag])
            }
        case "askNotify":
            askNotifications()
        case "theme":
            if let theme = body["theme"] as? String { applyTheme(theme) }
        case "lang":
            guard let lang = body["lang"] as? String, lang != appLang else { return }
            appLang = lang
            UserDefaults.standard.set(lang, forKey: "lang")
            buildMainMenu()
            renderStatus()
        case "keys":
            guard let keys = body["keys"] as? [String: String], keys != menuKeys else { return }
            menuKeys = keys
            UserDefaults.standard.set(keys, forKey: "keys")
            buildMainMenu()
        case "log":
            debug("page \(body["text"] as? String ?? "")")
        case "start":
            startDaemon()
        case "update":
            update(version: body["version"] as? String)
        case "home":
            startFailed = false
            updating = false
            loadHome()
        case "zoom":
            guard let step = body["step"] as? Int else { return }
            setZoom(step == 0 ? 1 : web.pageZoom + CGFloat(step) * 0.1)
        case "pickFolder":
            guard let id = body["id"] as? String else { return }
            pickFolder(id: id, start: body["start"] as? String ?? "")
        case "openLog":
            if FileManager.default.fileExists(atPath: daemon.logPath) {
                NSWorkspace.shared.open(URL(fileURLWithPath: daemon.logPath))
            }
        default:
            break
        }
    }

    /// ⌘⇧+ ⌘⇧- ⌘⇧0: the whole page, terminals included, from 50% to 200%. Kept between launches.
    func setZoom(_ value: CGFloat) {
        let z = min(2, max(0.5, (value * 10).rounded() / 10))
        web.pageZoom = z
        UserDefaults.standard.set(Double(z), forKey: "zoom")
    }

    /// "Escolher…" in Nova sessão: the folder panel as a sheet on the window, at once. The daemon's
    /// way (osascript) starts a process and can open behind the window.
    func pickFolder(id: String, start: String) {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.allowsMultipleSelection = false
        panel.canCreateDirectories = true
        panel.prompt = tr("Escolher")
        panel.message = tr("Escolha a pasta")
        let path = (start as NSString).expandingTildeInPath
        var isDir: ObjCBool = false
        if !start.isEmpty, FileManager.default.fileExists(atPath: path, isDirectory: &isDir), isDir.boolValue {
            panel.directoryURL = URL(fileURLWithPath: path)
        }
        let safeId = id.filter { $0.isLetter || $0.isNumber }
        panel.beginSheetModal(for: window) { response in
            let picked = response == .OK ? panel.url?.path : nil
            let arg = (try? JSONSerialization.data(withJSONObject: [picked as Any? ?? NSNull()])).flatMap { String(data: $0, encoding: .utf8) } ?? "[null]"
            self.web.evaluateJavaScript("window.__atalaiaPicked && window.__atalaiaPicked('\(safeId)', \(arg)[0])", completionHandler: nil)
        }
    }

    /// Notices you can answer: one category per notice, with the question's options as buttons and,
    /// for an agent that waits for you, a reply field. The newest few are kept registered.
    var answerCategories: [(String, UNNotificationCategory)] = []

    func answerCategory(session: String, options: [String], reply: Bool, link: Bool = false) -> String {
        var actions: [UNNotificationAction] = options.prefix(6).enumerated().map { i, label in
            UNNotificationAction(identifier: "opt:\(i)", title: label.count > 60 ? String(label.prefix(59)) + "…" : label, options: [])
        }
        if link {
            // A pull request: open the session it belongs to, or the pull request itself.
            actions.append(UNNotificationAction(identifier: "open", title: tr("Abrir sessão"), options: [.foreground]))
            actions.append(UNNotificationAction(identifier: "link", title: tr("Ver no GitHub"), options: []))
        }
        if reply {
            actions.append(UNTextInputNotificationAction(identifier: "reply", title: tr("Responder"), options: [], textInputButtonTitle: tr("Enviar"), textInputPlaceholder: tr("Sua resposta")))
        }
        let id = "answer-\(session)-\(UUID().uuidString.prefix(8))"
        answerCategories.append((id, UNNotificationCategory(identifier: id, actions: actions, intentIdentifiers: [], options: [])))
        answerCategories = Array(answerCategories.suffix(30))
        UNUserNotificationCenter.current().setNotificationCategories(Set(answerCategories.map { $0.1 }))
        return id
    }

    // A click on a notification opens that session; a button or a reply answers it, without opening anything.
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
        let info = response.notification.request.content.userInfo
        let action = response.actionIdentifier
        if action == "link" {
            if let link = info["link"] as? String, let url = URL(string: link), url.scheme == "https" { NSWorkspace.shared.open(url) }
            done()
            return
        }
        if let session = info["session"] as? String, action == "reply" || action.hasPrefix("opt:") {
            var answer: [String: Any] = ["session": session]
            if let text = (response as? UNTextInputNotificationResponse)?.userText {
                answer["text"] = text
            } else if let i = Int(action.dropFirst(4)), let options = info["options"] as? [String], i < options.count {
                answer["option"] = i
                answer["label"] = options[i]
            }
            let json = (try? JSONSerialization.data(withJSONObject: answer)).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
            let arg = (try? JSONSerialization.data(withJSONObject: [json])).flatMap { String(data: $0, encoding: .utf8) } ?? "[\"{}\"]"
            DispatchQueue.main.async {
                self.web.evaluateJavaScript("window.__atalaiaAnswer && window.__atalaiaAnswer(\(arg)[0])", completionHandler: nil)
                done()
            }
            return
        }
        let id = info["id"] as? String ?? ""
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
            // The daemon looks on GitHub every 15 minutes; asking it each minute is enough here.
            if list != nil && Date().timeIntervalSince(self.updateAskedAt) > 60 {
                self.updateAskedAt = Date()
                self.newVersion = (try? await self.daemon.update())?.latest
            }
            self.renderStatus()
            if impostor {
                if !self.showingImpostor { self.showImpostor() }
                return
            }
            // Nothing answers yet: say so instead of an empty window.
            if list == nil && self.web?.url == nil { self.daemonDown() }
            // An update keeps its own page until it ends: the daemon answers through most of it, and
            // going home here would hide its steps (and a failed update's "Tentar de novo").
            if self.updating { return }
            // It answers again (say, after you fixed what the startup page showed): back to normal.
            if list != nil { self.startFailed = false }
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
        button.toolTip = (offline ? tr("Atalaia não está rodando") : n > 0 ? trf("%d sessão(ões) precisam de você", n) : tr("Atalaia: nada esperando você"))
            + (newVersion.map { trf("\nVersão %@ disponível", $0) } ?? "")
        button.appearsDisabled = offline
        NSApp.dockTile.badgeLabel = n > 0 ? String(n) : nil
    }

    // The menu bar icon's menu, built each time it opens.
    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        guard let sessions else {
            let a = NSMenuItem(title: tr("Atalaia não está rodando"), action: nil, keyEquivalent: "")
            a.isEnabled = false
            menu.addItem(a)
            addFooter(menu)
            return
        }
        let needs = sessions.filter { $0.needsYou }
        let running = sessions.filter { !$0.needsYou && $0.status == "running" }
        let ended = sessions.filter { !$0.needsYou && $0.status != "running" }
        if let v = newVersion {
            let up = NSMenuItem(title: trf("Atualizar para a v%@…", v), action: #selector(showUpdate), keyEquivalent: "")
            up.target = self
            up.subtitle = tr("Ver o que mudou e atualizar")
            up.image = NSImage(systemSymbolName: "arrow.down.circle.fill", accessibilityDescription: tr("Versão nova"))
            menu.addItem(up)
            menu.addItem(.separator())
        }
        if needs.isEmpty {
            let none = NSMenuItem(title: tr("Nada esperando você"), action: nil, keyEquivalent: "")
            none.isEnabled = false
            menu.addItem(none)
        } else {
            menu.addItem(NSMenuItem.sectionHeader(title: tr("Precisa de você")))
            needs.forEach { menu.addItem(row($0)) }
        }
        if !running.isEmpty {
            menu.addItem(NSMenuItem.sectionHeader(title: tr("Rodando")))
            running.forEach { menu.addItem(row($0)) }
        }
        if !ended.isEmpty {
            menu.addItem(NSMenuItem.sectionHeader(title: tr("Terminadas")))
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
        let open = NSMenuItem(title: tr("Abrir o Atalaia"), action: #selector(openWindow), keyEquivalent: "")
        open.target = self
        menu.addItem(open)
        menu.addItem(.separator())
        menu.addItem(NSMenuItem(title: tr("Sair do Atalaia"), action: #selector(NSApplication.terminate(_:)), keyEquivalent: ""))
    }

    @objc func openWindow() { showWindow() }

    @objc func showUpdate() {
        showWindow()
        run("{kind:'update'}")
    }

    @objc func openSession(_ sender: NSMenuItem) {
        guard let id = sender.representedObject as? String else { return }
        showWindow()
        page("open('\(id.filter { $0.isLetter || $0.isNumber })')")
    }

    /// The theme chosen in Configurações: the window's title bar and background follow it ("system": the Mac's).
    func applyTheme(_ theme: String) {
        UserDefaults.standard.set(theme, forKey: "theme")
        window.appearance = theme == "light" ? NSAppearance(named: .aqua) : theme == "system" ? nil : NSAppearance(named: .darkAqua)
    }

    // MARK: Main menu

    /// The page's shortcuts, as set in Configurações: action id → combo ("meta+KeyT", "" for none).
    lazy var menuKeys: [String: String] = UserDefaults.standard.dictionary(forKey: "keys") as? [String: String] ?? [:]

    /// A combo as a menu key equivalent, or nil when the menu cannot show it.
    func keyEquivalent(_ combo: String) -> (String, NSEvent.ModifierFlags)? {
        if combo.isEmpty { return ("", []) }
        var parts = combo.split(separator: "+").map(String.init)
        guard let code = parts.popLast() else { return nil }
        var mods: NSEvent.ModifierFlags = []
        for m in parts {
            switch m {
            case "ctrl": mods.insert(.control)
            case "alt": mods.insert(.option)
            case "shift": mods.insert(.shift)
            case "meta": mods.insert(.command)
            default: return nil
            }
        }
        func fn(_ c: Int) -> String { String(Character(UnicodeScalar(c)!)) }
        let named: [String: String] = [
            "BracketLeft": "[", "BracketRight": "]", "Slash": "/", "Backslash": "\\", "Comma": ",", "Period": ".",
            "Semicolon": ";", "Quote": "'", "Backquote": "`", "Minus": "-", "Equal": "=", "Enter": "\r", "NumpadEnter": "\r",
            "Space": " ", "Tab": "\t", "Backspace": "\u{8}", "Escape": "\u{1b}",
            "ArrowLeft": fn(NSLeftArrowFunctionKey), "ArrowRight": fn(NSRightArrowFunctionKey),
            "ArrowUp": fn(NSUpArrowFunctionKey), "ArrowDown": fn(NSDownArrowFunctionKey),
        ]
        if let k = named[code] { return (k, mods) }
        if code.hasPrefix("Key"), code.count == 4 { return (code.dropFirst(3).lowercased(), mods) }
        if code.hasPrefix("Digit"), code.count == 6 { return (String(code.last!), mods) }
        if code.hasPrefix("F"), let n = Int(code.dropFirst()), (1...12).contains(n) { return (fn(NSF1FunctionKey + n - 1), mods) }
        return nil
    }

    func buildMainMenu() {
        let main = NSMenu()
        func sub(_ title: String, _ items: [NSMenuItem]) {
            let top = NSMenuItem(title: tr(title), action: nil, keyEquivalent: "")
            let m = NSMenu(title: tr(title))
            items.forEach { m.addItem($0) }
            top.submenu = m
            main.addItem(top)
        }
        func act(_ title: String, _ key: String, _ action: String, mods: NSEvent.ModifierFlags = .command, id: String? = nil) -> NSMenuItem {
            // Yours from Configurações, when you changed it.
            let (k, m) = id.flatMap { menuKeys[$0] }.flatMap { keyEquivalent($0) } ?? (key, mods)
            let it = NSMenuItem(title: tr(title), action: #selector(pageAction(_:)), keyEquivalent: k)
            it.keyEquivalentModifierMask = m
            it.target = self
            it.representedObject = action
            return it
        }
        func std(_ title: String, _ sel: Selector, _ key: String, mods: NSEvent.ModifierFlags = .command) -> NSMenuItem {
            let it = NSMenuItem(title: tr(title), action: sel, keyEquivalent: key)
            it.keyEquivalentModifierMask = mods
            return it
        }

        let login = NSMenuItem(title: tr("Abrir ao entrar no Mac"), action: #selector(toggleLoginItem(_:)), keyEquivalent: "")
        login.target = self
        login.state = SMAppService.mainApp.status == .enabled ? .on : .off
        let check = NSMenuItem(title: tr("Procurar atualizações…"), action: #selector(showUpdate), keyEquivalent: "")
        check.target = self
        sub("Atalaia", [
            std("Sobre o Atalaia", #selector(NSApplication.orderFrontStandardAboutPanel(_:)), ""),
            check,
            .separator(),
            act("Configurações…", ",", "{kind:'settings'}", id: "settings"),
            .separator(),
            login,
            .separator(),
            std("Ocultar o Atalaia", #selector(NSApplication.hide(_:)), "h"),
            std("Ocultar outros", #selector(NSApplication.hideOtherApplications(_:)), "h", mods: [.command, .option]),
            .separator(),
            std("Sair do Atalaia", #selector(NSApplication.terminate(_:)), "q"),
        ])
        sub("Sessão", [
            act("Shell novo", "t", "{kind:'shell'}", id: "shell"),
            act("Dividir lado a lado", "d", "{kind:'split',dir:'v'}", id: "split-v"),
            act("Dividir em cima e embaixo", "d", "{kind:'split',dir:'h'}", mods: [.command, .shift], id: "split-h"),
            act("Nova sessão…", "n", "{kind:'new'}", id: "new"),
            act("Sessão rápida", "n", "{kind:'quick'}", mods: [.command, .shift], id: "quick"),
            .separator(),
            act("Fechar terminal ou aba…", "w", "{kind:'closePane'}", id: "close"),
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
            act("Buscar no terminal", "f", "{kind:'find'}", id: "find"),
            act("Limpar terminal", "k", "{kind:'clear'}", mods: [.command, .shift], id: "clear"),
            .separator(),
            act("Prompts salvos…", "p", "{kind:'prompts'}", id: "prompts"),
        ])
        var goItems = [
            act("Voltar", "[", "{kind:'history',step:-1}", id: "back"),
            act("Avançar", "]", "{kind:'history',step:1}", id: "forward"),
            .separator(),
            act("Visão geral", "0", "{kind:'goto',index:0}", id: "overview"), act("Buscar sessão…", "k", "{kind:'search'}", id: "search"), .separator(),
        ]
        for i in 1...9 { goItems.append(act(trf("Sessão %d", i), "\(i)", "{kind:'goto',index:\(i)}")) }
        func arrow(_ c: Int) -> String { String(Character(UnicodeScalar(c)!)) }
        goItems += [
            .separator(),
            act("Painel à esquerda", arrow(NSLeftArrowFunctionKey), "{kind:'paneDir',dir:'left'}", mods: [.command, .control]),
            act("Painel à direita", arrow(NSRightArrowFunctionKey), "{kind:'paneDir',dir:'right'}", mods: [.command, .control]),
            act("Painel acima", arrow(NSUpArrowFunctionKey), "{kind:'paneDir',dir:'up'}", mods: [.command, .control]),
            act("Painel abaixo", arrow(NSDownArrowFunctionKey), "{kind:'paneDir',dir:'down'}", mods: [.command, .control]),
            act("Painel anterior", "[", "{kind:'pane',step:-1}", mods: [.command, .option], id: "pane-prev"),
            act("Próximo painel", "]", "{kind:'pane',step:1}", mods: [.command, .option], id: "pane-next"),
            .separator(),
            act("Aba anterior", "[", "{kind:'tab',step:-1}", mods: [.command, .shift], id: "tab-prev"),
            act("Próxima aba", "]", "{kind:'tab',step:1}", mods: [.command, .shift], id: "tab-next"),
            .separator(),
            act("Maximizar painel", "\r", "{kind:'zoom'}", id: "zoom"),
        ]
        sub("Ir", goItems)
        let reload = NSMenuItem(title: tr("Recarregar"), action: #selector(reloadPage), keyEquivalent: "r")
        reload.target = self
        sub("Ver", [
            act("Mostrar/esconder barra lateral", "\\", "{kind:'sidebar'}", id: "sidebar"),
            act("Mostrar/esconder painel do projeto", "e", "{kind:'panel'}", id: "panel"),
            act("Atalhos", "/", "{kind:'help'}", id: "help"),
            reload,
            .separator(),
            act("Aumentar zoom", "=", "{kind:'appZoom',step:1}", mods: [.command, .shift], id: "zoom-in"),
            act("Diminuir zoom", "-", "{kind:'appZoom',step:-1}", mods: [.command, .shift], id: "zoom-out"),
            act("Zoom em 100%", "0", "{kind:'appZoom',step:0}", mods: [.command, .shift], id: "zoom-reset"),
            .separator(),
            std("Tela cheia", #selector(NSWindow.toggleFullScreen(_:)), "f", mods: [.command, .control]),
        ])
        let windowMenu = [
            std("Minimizar", #selector(NSWindow.performMiniaturize(_:)), "m"),
            std("Zoom", #selector(NSWindow.performZoom(_:)), ""),
        ]
        sub("Janela", windowMenu)
        NSApp.mainMenu = main
        NSApp.windowsMenu = main.item(withTitle: tr("Janela"))?.submenu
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
            alert.messageText = tr("Não consegui mudar isso")
            alert.informativeText = trf("Adicione o Atalaia em Ajustes do Sistema › Geral › Itens de Início. (%@)", error.localizedDescription)
            alert.runModal()
        }
        sender.state = SMAppService.mainApp.status == .enabled ? .on : .off
    }
}

// --dump: print the menu once and exit (used by the tests). --link: print a login link.
// --notifications: say whether macOS lets this app show notifications.
let args = CommandLine.arguments
if args.contains("--notifications") {
    let done = DispatchSemaphore(value: 0)
    UNUserNotificationCenter.current().getNotificationSettings { s in
        let names: [UNAuthorizationStatus: String] = [.notDetermined: "não perguntado", .denied: "negado", .authorized: "permitido", .provisional: "provisório"]
        print("notificações: \(names[s.authorizationStatus] ?? "\(s.authorizationStatus.rawValue)"), alertas: \(s.alertSetting == .enabled ? "sim" : "não")")
        done.signal()
    }
    done.wait()
    exit(0)
}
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
