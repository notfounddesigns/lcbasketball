import SwiftUI
import UIKit
import Capacitor

public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        AppViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}

/// The stock bridge controller plus the app's own plugins.
class AppViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(PrintPlugin())
    }
}

/// `window.print()` does nothing in a WKWebView, so the print views call this
/// instead (see `printPage` in src/lib/native.ts). It hands the page to
/// AirPrint, which lays it out with the page's own `@media print` styles.
@objc(PrintPlugin)
class PrintPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "PrintPlugin"
    let jsName = "Print"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "printPage", returnType: CAPPluginReturnPromise)
    ]

    @objc func printPage(_ call: CAPPluginCall) {
        let jobName = call.getString("name") ?? "LC Basketball"
        DispatchQueue.main.async { [weak self] in
            guard let webView = self?.bridge?.webView else {
                call.reject("The page isn't ready to print.")
                return
            }
            let info = UIPrintInfo(dictionary: nil)
            info.outputType = .general
            info.jobName = jobName

            let controller = UIPrintInteractionController.shared
            controller.printInfo = info
            controller.printFormatter = webView.viewPrintFormatter()

            let done: UIPrintInteractionController.CompletionHandler = { _, completed, error in
                if let error = error {
                    call.reject(error.localizedDescription)
                } else {
                    call.resolve(["completed": completed])
                }
            }
            if UIDevice.current.userInterfaceIdiom == .pad {
                // An iPad shows the print options in a popover, which needs an
                // anchor: the top right corner, where the Print button is.
                let anchor = CGRect(x: webView.bounds.maxX - 60, y: webView.safeAreaInsets.top + 24, width: 1, height: 1)
                controller.present(from: anchor, in: webView, animated: true, completionHandler: done)
            } else {
                controller.present(animated: true, completionHandler: done)
            }
        }
    }
}
