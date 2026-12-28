import XCTest

@MainActor
final class LifecycleTests: XCTestCase {
    /// Nothing listens here, so the app never reaches the production server.
    private let server = "http://127.0.0.1:9"
    private let app = XCUIApplication()

    override func setUp() async throws {
        continueAfterFailure = false
        app.launchArguments = ["-serverURL", server, "-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
    }

    func testColdLaunchShowsSignIn() {
        app.launch()
        XCTAssertTrue(app.buttons["Other sign-in options"].waitForExistence(timeout: 60))

        app.terminate()
        XCTAssertTrue(app.wait(for: .notRunning, timeout: 30))
        app.launch()
        XCTAssertTrue(app.buttons["Other sign-in options"].waitForExistence(timeout: 60))
    }

    func testReturningFromTheBackgroundKeepsTheOpenScreen() {
        app.launch()
        let settings = app.buttons["Settings"]
        XCTAssertTrue(settings.waitForExistence(timeout: 60))
        settings.tap()
        let address = app.textFields["Server URL"]
        XCTAssertTrue(address.waitForExistence(timeout: 30))
        XCTAssertEqual(address.value as? String, server)

        XCUIDevice.shared.press(.home)
        XCTAssertTrue(app.wait(for: .runningBackground, timeout: 30) || app.state == .runningBackgroundSuspended)
        app.activate()
        XCTAssertTrue(app.wait(for: .runningForeground, timeout: 30))

        XCTAssertTrue(address.waitForExistence(timeout: 30))
        app.buttons["Done"].tap()
        XCTAssertTrue(address.waitForNonExistence(timeout: 30))
        XCTAssertTrue(app.buttons["Other sign-in options"].isHittable)
    }
}
