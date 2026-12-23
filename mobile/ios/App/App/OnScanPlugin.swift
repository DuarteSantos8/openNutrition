import AVFoundation
import Capacitor
import UIKit

/**
 * The barcode scanner on the iPhone, under the name the server's pages already call
 * (src/lib/client/nativeScan.ts: BarcodeScanner.scan({ formats }) answers { barcodes: [{ rawValue, format }] }),
 * the partner of the Android app's OnScanPlugin.java.
 *
 * The back camera full screen with a frame to aim with and a way out; the codes are read by iOS
 * itself (AVCaptureMetadataOutput). No library of anyone else's and no network: neither the
 * pictures nor anything about the scan leave the phone. Google's ML Kit was used here before and
 * sends usage logs to Google, which an app that keeps everything with its owner does not do.
 *
 * iOS reads a UPC-A code as an EAN-13 with a leading 0; it comes back as UPC-A with its 12 digits,
 * as on Android. A closed scanner rejects with "scan canceled." (the page tells it by "cancel").
 */
@objc(OnScanPlugin)
public class OnScanPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "OnScanPlugin"
    public let jsName = "BarcodeScanner"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "scan", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "isSupported", returnType: CAPPluginReturnPromise),
    ]

    static let food = ["EAN_13", "EAN_8", "UPC_A", "UPC_E"]

    @objc func isSupported(_ call: CAPPluginCall) {
        call.resolve(["supported": AVCaptureDevice.default(for: .video) != nil])
    }

    @objc func scan(_ call: CAPPluginCall) {
        let asked = (call.getArray("formats") as? [String] ?? []).filter { Self.food.contains($0) }
        let formats = Set(asked.isEmpty ? Self.food : asked)
        // the word on the light's button, in the language of the app (an older server sends none)
        let light = call.getString("light") ?? "Light"
        let open = {
            DispatchQueue.main.async {
                guard let host = self.bridge?.viewController else {
                    call.reject("camera not available")
                    return
                }
                let screen = OnScanViewController(formats: formats, light: light) { value, format, error in
                    if let value = value {
                        call.resolve(["barcodes": [["rawValue": value, "displayValue": value, "format": format ?? "UNKNOWN"]]])
                    } else {
                        call.reject(error ?? "scan canceled.")
                    }
                }
                screen.modalPresentationStyle = .fullScreen
                host.present(screen, animated: true)
            }
        }
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized:
            open()
        case .notDetermined:
            AVCaptureDevice.requestAccess(for: .video) { granted in
                if granted { open() } else { call.reject("camera permission denied") }
            }
        default:
            call.reject("camera permission denied")
        }
    }
}

final class OnScanViewController: UIViewController, AVCaptureMetadataOutputObjectsDelegate {
    private let formats: Set<String>
    private var answer: ((String?, String?, String?) -> Void)?
    private let session = AVCaptureSession()
    private let queue = DispatchQueue(label: "openNutrition.scan")
    private var previewLayer: AVCaptureVideoPreviewLayer?
    private let aim = CAShapeLayer()
    private let shade = CAShapeLayer()
    private var failure: String?
    private let lightWord: String
    private let light = UIButton(type: .custom)
    private var camera: AVCaptureDevice?

    init(formats: Set<String>, light: String, answer: @escaping (String?, String?, String?) -> Void) {
        self.formats = formats
        self.lightWord = light
        self.answer = answer
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("not from a storyboard") }

    override var prefersStatusBarHidden: Bool { false }
    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black

        guard let camera = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back) ?? AVCaptureDevice.default(for: .video),
              let input = try? AVCaptureDeviceInput(device: camera), session.canAddInput(input)
        else {
            failure = "camera not available"
            return
        }
        self.camera = camera
        session.beginConfiguration()
        session.sessionPreset = .hd1280x720
        session.addInput(input)
        let output = AVCaptureMetadataOutput()
        guard session.canAddOutput(output) else {
            session.commitConfiguration()
            failure = "camera not available"
            return
        }
        session.addOutput(output)
        output.setMetadataObjectsDelegate(self, queue: .main)
        var types: [AVMetadataObject.ObjectType] = []
        // UPC-A arrives as EAN-13 with a leading 0
        if formats.contains("EAN_13") || formats.contains("UPC_A") { types.append(.ean13) }
        if formats.contains("EAN_8") { types.append(.ean8) }
        if formats.contains("UPC_E") { types.append(.upce) }
        output.metadataObjectTypes = types.filter { output.availableMetadataObjectTypes.contains($0) }
        session.commitConfiguration()
        // close codes on a package: focus near
        if (try? camera.lockForConfiguration()) != nil {
            if camera.isAutoFocusRangeRestrictionSupported { camera.autoFocusRangeRestriction = .near }
            camera.unlockForConfiguration()
        }

        let layer = AVCaptureVideoPreviewLayer(session: session)
        layer.videoGravity = .resizeAspectFill
        view.layer.addSublayer(layer)
        previewLayer = layer

        shade.fillRule = .evenOdd
        shade.fillColor = UIColor.black.withAlphaComponent(0.6).cgColor
        view.layer.addSublayer(shade)
        aim.fillColor = UIColor.clear.cgColor
        aim.strokeColor = UIColor(red: 0xA3 / 255, green: 0xE6 / 255, blue: 0x35 / 255, alpha: 1).cgColor
        aim.lineWidth = 3
        view.layer.addSublayer(aim)

        let close = UIButton(type: .system)
        close.setTitle("✕", for: .normal)
        close.setTitleColor(.white, for: .normal)
        close.titleLabel?.font = .systemFont(ofSize: 24)
        close.accessibilityLabel = NSLocalizedString("Cancel", comment: "")
        close.addTarget(self, action: #selector(cancel), for: .touchUpInside)
        close.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(close)
        NSLayoutConstraint.activate([
            close.widthAnchor.constraint(equalToConstant: 48),
            close.heightAnchor.constraint(equalToConstant: 48),
            close.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 8),
            close.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 8),
        ])

        guard camera.hasTorch, camera.isTorchModeSupported(.on) else { return }
        light.setTitle(lightWord, for: .normal)
        light.titleLabel?.font = .systemFont(ofSize: 17)
        light.contentEdgeInsets = UIEdgeInsets(top: 0, left: 24, bottom: 0, right: 24)
        light.layer.cornerRadius = 24
        light.addTarget(self, action: #selector(toggleLight), for: .touchUpInside)
        light.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(light)
        NSLayoutConstraint.activate([
            light.heightAnchor.constraint(equalToConstant: 48),
            light.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            light.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -32),
        ])
        showLight(false)
        // what the lamp really does: iOS turns it off by itself when the app is left
        torch = camera.observe(\.isTorchActive, options: [.new]) { [weak self] _, change in
            DispatchQueue.main.async { self?.showLight(change.newValue ?? false) }
        }
    }

    private var torch: NSKeyValueObservation?

    @objc private func toggleLight() {
        guard let camera = camera, (try? camera.lockForConfiguration()) != nil else { return }
        camera.torchMode = camera.isTorchActive ? .off : .on
        camera.unlockForConfiguration()
    }

    /** White when the light is on, so the state is seen (and read out) at once. */
    private func showLight(_ on: Bool) {
        light.backgroundColor = on ? .white : UIColor.white.withAlphaComponent(0.35)
        light.setTitleColor(on ? .black : .white, for: .normal)
        light.isSelected = on
        light.setTitleColor(on ? .black : .white, for: .selected)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let b = view.bounds
        previewLayer?.frame = b
        // a barcode is wider than it is tall (the same frame as on Android)
        let w = min(b.width, b.height) * 0.82, h = w * 0.56
        let window = CGRect(x: (b.width - w) / 2, y: (b.height - h) / 2, width: w, height: h)
        let round = UIBezierPath(roundedRect: window, cornerRadius: 18)
        let outside = UIBezierPath(rect: b)
        outside.append(round)
        shade.frame = b
        shade.path = outside.cgPath
        aim.frame = b
        aim.path = round.cgPath
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        queue.async { [session] in if !session.isRunning { session.startRunning() } }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        // no camera: on screen for a moment, then back with the error
        if let failure = failure { done(nil, nil, failure) }
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        queue.async { [session] in if session.isRunning { session.stopRunning() } }
    }

    func metadataOutput(_ output: AVCaptureMetadataOutput, didOutput objects: [AVMetadataObject], from connection: AVCaptureConnection) {
        for case let code as AVMetadataMachineReadableCodeObject in objects {
            guard var value = code.stringValue, !value.isEmpty else { continue }
            var format: String
            switch code.type {
            case .ean8: format = "EAN_8"
            case .upce: format = "UPC_E"
            default:
                format = "EAN_13"
                if value.count == 13, value.hasPrefix("0"), formats.contains("UPC_A") {
                    value.removeFirst()
                    format = "UPC_A"
                } else if !formats.contains("EAN_13") {
                    continue
                }
            }
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            done(value, format, nil)
            return
        }
    }

    @objc private func cancel() {
        done(nil, nil, nil)
    }

    private func done(_ value: String?, _ format: String?, _ error: String?) {
        guard let answer = answer else { return }
        self.answer = nil
        queue.async { [session] in if session.isRunning { session.stopRunning() } }
        dismiss(animated: true) { answer(value, format, error) }
    }
}
