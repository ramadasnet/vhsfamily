import Foundation
import UIKit
import BackgroundTasks

final class UploadDelegate: NSObject, URLSessionDataDelegate, URLSessionTaskDelegate, @unchecked Sendable {
    // URLSession calls these delegates on a serial operation queue.
    private var responses: [String: Data] = [:]
    private func key(_ session: URLSession, _ task: URLSessionTask) -> String {
        "\(session.configuration.identifier ?? "")/\(task.taskIdentifier)"
    }
    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        responses[key(session, dataTask), default: Data()].append(data)
    }
    func urlSession(_ session: URLSession, task: URLSessionTask, didSendBodyData bytesSent: Int64, totalBytesSent: Int64, totalBytesExpectedToSend: Int64) {
        guard let description = task.taskDescription else { return }
        DispatchQueue.main.async { UploadQueue.shared.sent(description, bytes: totalBytesSent, total: totalBytesExpectedToSend) }
    }
    func urlSession(_ session: URLSession, taskIsWaitingForConnectivity task: URLSessionTask) {
        guard let description = task.taskDescription else { return }
        let cellular = session.configuration.allowsCellularAccess
        DispatchQueue.main.async { UploadQueue.shared.waiting(description, cellular: cellular) }
    }
    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        let data = responses.removeValue(forKey: key(session, task)) ?? Data()
        guard let description = task.taskDescription else { return }
        let status = (task.response as? HTTPURLResponse)?.statusCode ?? 0
        DispatchQueue.main.async { UploadQueue.shared.finished(description, status: status, data: data, error: error) }
    }
    func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        guard let identifier = session.configuration.identifier else { return }
        DispatchQueue.main.async { UploadQueue.shared.finishEvents(identifier) }
    }
}

@MainActor
final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UploadQueue.shared.connect()
        HolidayDetector.shared.registerBackgroundTasks()
        Task {
            await Session.shared.restore()
            await UploadQueue.shared.recover()
        }
        return true
    }
    func application(_ application: UIApplication, handleEventsForBackgroundURLSession identifier: String, completionHandler: @escaping () -> Void) {
        UploadQueue.shared.eventHandlers[identifier] = completionHandler
        UploadQueue.shared.connect()
    }
}
